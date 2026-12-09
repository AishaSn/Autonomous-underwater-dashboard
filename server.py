"""
FastAPI Edge Web Streaming Server.
Provides real-time multipart MJPEG video streaming, REST telemetry endpoints,
dynamic video source switching, video file upload, and model calibration synchronization.
"""
import uuid
import math

from pathlib import Path

from fastapi.responses import FileResponse

from core.database import (
    BASE_DIR,
    STORAGE_DIR,
    IMAGE_DIR,
    VIDEO_DIR,
    initialize_database,
    insert_record,
    get_records,
    get_record,
    delete_record
)
initialize_database()
import json

from core.quality_metrics import calculate_quality_metrics
import os
import shutil
import time
import logging
from fastapi import FastAPI, Request, UploadFile, File
from fastapi.responses import HTMLResponse, StreamingResponse, JSONResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel

from core.pipeline import EdgePipelineManager
from core.enhancer import UnderwaterEnhancer
from fastapi import Form, HTTPException
from fastapi.responses import Response

import cv2
import numpy as np

from fastapi import UploadFile, File, Form, HTTPException

logger = logging.getLogger("server")
# ===== Video upload security settings =====

VIDEO_DIRECTORY = (
    Path(__file__).resolve().parent / "videos"
).resolve()

ALLOWED_VIDEO_EXTENSIONS = {
    ".mp4",
    ".avi",
    ".mov",
    ".mkv"
}

MAX_VIDEO_UPLOAD_SIZE = 500 * 1024 * 1024

UPLOAD_CHUNK_SIZE = 1024 * 1024

app = FastAPI(title="Edge Underwater AI Pipeline", version="2.2.0")

pipeline: EdgePipelineManager = None

templates = Jinja2Templates(directory="templates")
app.mount("/web", StaticFiles(directory="web"), name="web")


class ConfigUpdate(BaseModel):
    """Schema for runtime calibration updates from the web dashboard."""
    apply_enhancement: bool | None = None
    side_by_side: bool | None = None
    split_orientation: str | None = None
    conf_thresh: float | None = None
    red_gain: float | None = None
    clip_limit: float | None = None
    model_choice: str | None = None


class SourceChangeRequest(BaseModel):
    """Schema for video source switching."""
    source: str | int


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    """Serves project branding icon for browser tabs."""
    return FileResponse("web/img/logo.png")


@app.get("/", response_class=HTMLResponse)
def index_page(request: Request):
    """Renders the primary monitoring dashboard."""
    telemetry = pipeline.get_telemetry() if pipeline else {}
    return templates.TemplateResponse(
        request=request,
        name="index.html",
        context={"initial_data": telemetry}
    )


def generate_frames():
    """Yields continuous multipart MJPEG frames to browser clients."""
    while True:
        if pipeline:
            frame_bytes = pipeline.get_jpeg_frame()
            if frame_bytes is not None:
                yield (b"--frame\r\n"
                       b"Content-Type: image/jpeg\r\n\r\n" + frame_bytes + b"\r\n")
        time.sleep(0.033)


@app.get("/video_feed")
def video_feed():
    """Multipart video feed endpoint."""
    return StreamingResponse(
        generate_frames(),
        media_type="multipart/x-mixed-replace; boundary=frame"
    )


@app.get("/api/stats")
def get_stats():
    """Returns instantaneous throughput, latency breakdown, and object counts."""
    if not pipeline:
        return JSONResponse({"status": "error", "message": "Pipeline uninitialized"}, status_code=500)
    return JSONResponse(pipeline.get_telemetry())


@app.post("/api/config")
def update_config(config: ConfigUpdate):
    """Synchronizes live filter parameters and confidence thresholds from the UI."""
    if not pipeline:
        return JSONResponse({"status": "error", "message": "Pipeline uninitialized"}, status_code=500)

    pipeline.update_config(
        apply_enh=config.apply_enhancement,
        side_by_side=config.side_by_side,
        split_orientation=config.split_orientation,
        conf=config.conf_thresh,
        red_gain=config.red_gain,
        clip_limit=config.clip_limit,
        model_choice=config.model_choice
    )
    return JSONResponse({"status": "success", "updated": pipeline.get_telemetry()})


@app.get("/api/videos")
def list_videos():
    """Returns a list of local sample video files and current video source."""
    video_dir = "videos"
    if not os.path.exists(video_dir):
        return JSONResponse({"videos": [], "current": ""})

    valid_exts = (".mp4", ".avi", ".mov", ".mkv")
    files = sorted([f for f in os.listdir(video_dir) if f.lower().endswith(valid_exts)])
    current_source = str(pipeline.video_source) if pipeline else ""
    return JSONResponse({
        "videos": files,
        "current": os.path.basename(current_source)
    })

def validate_video_source(source: str) -> Path:
    """Restrict file sources to the video directory."""

    normalized_source = source.replace("\\", "/")

    requested_path = Path(normalized_source)

    if requested_path.is_absolute():

        raise HTTPException(
            status_code=400,
            detail="Absolute paths are not allowed"
        )

    if ".." in requested_path.parts:

        raise HTTPException(
            status_code=400,
            detail="Invalid video source path"
        )

    if (
        len(requested_path.parts) == 2
        and requested_path.parts[0] == "videos"
    ):

        requested_path = Path(requested_path.name)

    elif len(requested_path.parts) != 1:

        raise HTTPException(
            status_code=400,
            detail="Invalid video source path"
        )

    resolved_path = (
        VIDEO_DIRECTORY / requested_path
    ).resolve()

    # Reject paths outside the video directory

    if resolved_path.parent != VIDEO_DIRECTORY:

        raise HTTPException(
            status_code=400,
            detail="Video source is outside storage"
        )

    if (
        resolved_path.suffix.lower()
        not in ALLOWED_VIDEO_EXTENSIONS
    ):

        raise HTTPException(
            status_code=400,
            detail="Unsupported video format"
        )

    if not resolved_path.is_file():

        raise HTTPException(
            status_code=404,
            detail="Video source not found"
        )

    return resolved_path

@app.post("/api/change_source")
def change_source(req: SourceChangeRequest):
    """Switch to a validated local video source."""

    try:

        if not pipeline:

            raise HTTPException(
                status_code=503,
                detail="Pipeline unavailable"
            )

        if not isinstance(req.source, str):

            raise HTTPException(
                status_code=400,
                detail="Select a local video file"
            )

        validated_path = validate_video_source(
            req.source
        )

        if not pipeline.change_source(
            str(validated_path)
        ):

            raise HTTPException(
                status_code=500,
                detail="Unable to switch video source"
            )

        return JSONResponse({

            "status": "success",

            "source": (
                f"videos/{validated_path.name}"
            ),

            "message": (
                f"Switching video source to: "
                f"{validated_path.name}"
            )
        })

    except HTTPException as error:

        return JSONResponse(

            {
                "status": "error",
                "message": error.detail
            },

            status_code=error.status_code
        )

    except Exception:

        logger.exception("Source switching failed")

        return JSONResponse(

            {
                "status": "error",
                "message": "Unable to switch video source"
            },

            status_code=500
        )

def validate_video_file(video_path: Path) -> bool:
    """Check whether OpenCV can decode a video."""

    capture = cv2.VideoCapture(str(video_path))

    try:

        if not capture.isOpened():
            return False

        success, frame = capture.read()

        if not success or frame is None:
            return False

        return frame.size > 0

    finally:

        capture.release()

@app.post("/api/upload_video")
def upload_video(file: UploadFile = File(...)):
    """Validate, store and activate an uploaded video."""

    temporary_path = None
    destination_path = None
    saved_successfully = False

    try:

        if not pipeline:
            raise HTTPException(
                status_code=503,
                detail="Pipeline unavailable"
            )

        # Validate filename

        filename = (file.filename or "").strip()

        if (
            not filename
            or "/" in filename
            or "\\" in filename
            or ":" in filename
            or len(filename) > 180
            or any(ord(char) < 32 for char in filename)
        ):
            raise HTTPException(
                status_code=400,
                detail="Invalid video filename"
            )

        # Validate file extension

        extension = Path(filename).suffix.lower()

        if extension not in ALLOWED_VIDEO_EXTENSIONS:

            raise HTTPException(
                status_code=400,
                detail=(
                    "Unsupported video format. "
                    "Supported: MP4, AVI, MOV, MKV"
                )
            )

        # Create storage directory

        VIDEO_DIRECTORY.mkdir(
            parents=True,
            exist_ok=True
        )

        # Generate a unique server-side filename

        unique_id = uuid.uuid4().hex

        safe_stem = "".join(
            char if char.isalnum() or char in "-_"
            else "_"
            for char in Path(filename).stem
        )[:80] or "video"

        stored_filename = (
            f"{safe_stem}_{unique_id}{extension}"
        )

        destination_path = (
            VIDEO_DIRECTORY / stored_filename
        )

        temporary_path = (
            VIDEO_DIRECTORY /
            f".upload_{unique_id}{extension}"
        )

        # Read uploaded data in chunks

        total_bytes = 0

        with temporary_path.open("xb") as output:

            while True:

                chunk = file.file.read(
                    UPLOAD_CHUNK_SIZE
                )

                if not chunk:
                    break

                total_bytes += len(chunk)

                if total_bytes > MAX_VIDEO_UPLOAD_SIZE:

                    raise HTTPException(
                        status_code=413,
                        detail=(
                            "Video exceeds the "
                            "500 MiB upload limit"
                        )
                    )

                output.write(chunk)

        # Reject empty files

        if total_bytes == 0:

            raise HTTPException(
                status_code=400,
                detail="Uploaded video is empty"
            )

        # Validate actual video content

        if not validate_video_file(temporary_path):

            raise HTTPException(
                status_code=400,
                detail=(
                    "Invalid, corrupted or "
                    "unsupported video"
                )
            )

        # Move validated video into final storage

        temporary_path.rename(destination_path)

        # Request video source change

        if not pipeline.change_source(
            str(destination_path)
        ):

            raise HTTPException(
                status_code=500,
                detail="Unable to switch video source"
            )

        saved_successfully = True

        logger.info(
            "Uploaded video: %s (%s bytes)",
            stored_filename,
            total_bytes
        )

        return JSONResponse({

            "status": "success",

            "filename": stored_filename,

            "original_filename": filename,

            "path": f"videos/{stored_filename}",

            "size_bytes": total_bytes,

            "message": (
                "Video uploaded successfully. "
                "Switching feed now."
            )
        })

    except HTTPException as error:

        return JSONResponse(

            {
                "status": "error",
                "message": error.detail
            },

            status_code=error.status_code
        )

    except Exception:

        logger.exception("Video upload failed")

        return JSONResponse(

            {
                "status": "error",
                "message": "Unable to process video upload"
            },

            status_code=500
        )

    finally:

        file.file.close()

        if temporary_path is not None:

            temporary_path.unlink(missing_ok=True)

        if (
            not saved_successfully
            and destination_path is not None
        ):

            destination_path.unlink(missing_ok=True)

@app.post("/api/enhance_image")
def enhance_image(
    image: UploadFile = File(...),
    model: str = Form("CLAHE"),
    red_gain: float = Form(1.25, ge=0.8, le=2.5),
    clip_limit: float = Form(2.0, ge=1.0, le=4.0)
):
    """Enhances an offline image independently of the live stream."""

    if model != "CLAHE":
        raise HTTPException(
            status_code=400,
            detail="Only CLAHE enhancement is currently supported"
        )

    try:
        # Read uploaded image
        max_size = 10 * 1024 * 1024
        image_bytes = image.file.read(max_size + 1)

        if len(image_bytes) > max_size:
            raise HTTPException(
                status_code=413,
                detail="Image exceeds the 10 MB limit"
            )

        # Convert uploaded bytes into an OpenCV image
        image_array = np.frombuffer(
            image_bytes,
            dtype=np.uint8
        )

        frame = cv2.imdecode(
            image_array,
            cv2.IMREAD_COLOR
        )

        if frame is None:
            raise HTTPException(
                status_code=400,
                detail="Invalid or unsupported image"
            )

        if frame.shape[0] * frame.shape[1] > 20000000:
            raise HTTPException(
                status_code=400,
                detail="Image resolution is too large"
            )

        # Create an independent enhancement engine
        enhancer = UnderwaterEnhancer(
            red_gain=red_gain,
            clip_limit=clip_limit
        )

        # Apply actual underwater enhancement
        enhanced = enhancer.enhance(frame)
        metrics = calculate_quality_metrics(frame, enhanced)

        # Encode enhanced image as PNG
        success, encoded = cv2.imencode(
            ".png",
            enhanced
        )

        if not success:
            raise HTTPException(
                status_code=500,
                detail="Unable to encode enhanced image"
            )

        return Response(
            content=encoded.tobytes(),
            media_type="image/png",
            headers={
                "X-Quality-Metrics": json.dumps(
                    metrics,
                    allow_nan=False
                )
            }
        )

    except HTTPException:
        raise

    except Exception:
        logger.exception("Offline enhancement failed")

        raise HTTPException(
            status_code=500,
            detail="Image enhancement failed"
        )
# ==========================================
# Saved Records API
# ==========================================

@app.post("/api/records")
def save_media_record(
    file: UploadFile = File(...),
    source: str = Form(...),
    enhancement_model: str = Form(""),
    detection_model: str = Form(""),
    detected_objects: str = Form("{}"),
    quality_metrics: str = Form("{}")
):

    allowed_sources = {
        "Offline photo",
        "Live capture",
        "Live recording"
    }

    if source not in allowed_sources:
        raise HTTPException(
            status_code=400,
            detail="Invalid media source"
        )

    original_name = Path(
        file.filename or "media"
    ).name

    extension = Path(
        original_name
    ).suffix.lower()

    image_extensions = {
        ".png", ".jpg", ".jpeg"
    }

    video_extensions = {
        ".webm", ".mp4"
    }

    if extension in image_extensions:

        media_type = "image"
        directory = IMAGE_DIR
        max_size = 20 * 1024 * 1024

    elif extension in video_extensions:

        media_type = "video"
        directory = VIDEO_DIR
        max_size = 200 * 1024 * 1024

    else:

        raise HTTPException(
            status_code=400,
            detail="Unsupported file format"
        )

    if (
        source == "Live recording"
        and media_type != "video"
    ) or (
        source != "Live recording"
        and media_type != "image"
    ):

        raise HTTPException(
            status_code=400,
            detail="Media type does not match source"
        )

    # Validate metadata
    try:

        objects = json.loads(detected_objects)

        metrics = json.loads(quality_metrics)

        if not isinstance(objects, dict):
            raise ValueError()

        if not isinstance(metrics, dict):
            raise ValueError()

        allowed_categories = {
            "Trash",
            "Bio",
            "Submersible_Gear"
        }

        for name, count in objects.items():

            if name not in allowed_categories:
                raise ValueError()

            if type(count) is not int or count < 0:
                raise ValueError()

        for key in ["uiqm", "uciqe", "psnr", "ssim"]:

            value = metrics.get(key)

            if value is not None:

                if type(value) not in (int, float):
                    raise ValueError()

                if not math.isfinite(value):
                    raise ValueError()

    except (ValueError, TypeError, OverflowError):

        raise HTTPException(
            status_code=400,
            detail="Invalid metadata"
        )

    # Offline enhancement has no detection results
    if source == "Offline photo":

        detection_model = ""
        objects = {}

    # Live recordings do not have per-image metrics
    if source != "Offline photo":

        metrics = {}

    # A recording has no single reliable frame count
    if source == "Live recording":

        objects = {}

    # Generate a unique filename
    filename = f"{uuid.uuid4().hex}{extension}"

    destination = directory / filename

    total_size = 0

    try:

        # Save the file in chunks
        with destination.open("wb") as output:

            while True:

                chunk = file.file.read(
                    1024 * 1024
                )

                if not chunk:
                    break

                total_size += len(chunk)

                if total_size > max_size:

                    raise HTTPException(
                        status_code=413,
                        detail="File exceeds storage limit"
                    )

                output.write(chunk)

        if total_size == 0:

            raise HTTPException(
                status_code=400,
                detail="Empty file"
            )

        # Validate uploaded image
        if media_type == "image":

            image = cv2.imread(
                str(destination)
            )

            if image is None:

                raise HTTPException(
                    status_code=400,
                    detail="Invalid image"
                )

        # Basic video validation
        if media_type == "video":

            capture = cv2.VideoCapture(
                str(destination)
            )

            try:

                success, frame = capture.read()

            finally:

                capture.release()

            if not success:

                raise HTTPException(
                    status_code=400,
                    detail="Unreadable video"
                )

        # Store metadata in SQLite
        record_id = insert_record({

            "filename": filename,

            "original_name": original_name,

            "media_type": media_type,

            "source": source,

            "file_path": str(
                destination.relative_to(BASE_DIR)
            ),

            "enhancement_model":
                enhancement_model or None,

            "detection_model":
                detection_model or None,

            "detected_objects":
                json.dumps(objects),

            "uiqm": metrics.get("uiqm"),

            "uciqe": metrics.get("uciqe"),

            "psnr": metrics.get("psnr"),

            "ssim": metrics.get("ssim"),

            "file_size": total_size
        })

    except HTTPException:

        destination.unlink(missing_ok=True)

        raise

    except Exception:

        destination.unlink(missing_ok=True)

        logger.exception("Unable to save media")

        raise HTTPException(
            status_code=500,
            detail="Unable to save media"
        )

    return {
        "status": "success",
        "message": "Media saved successfully",
        "record": get_record(record_id)
    }
# Retrieve all records
@app.get("/api/records")
def list_saved_records():

    records = get_records()

    return {
        "total": len(records),
        "records": records
    }


# Retrieve a single record
@app.get("/api/records/{record_id}")
def retrieve_saved_record(record_id: int):

    record = get_record(record_id)

    if record is None:

        raise HTTPException(
            status_code=404,
            detail="Record not found"
        )

    return record
# Resolve and validate stored media path
def resolve_record_path(record):

    path = (
        BASE_DIR / record["file_path"]
    ).resolve()

    if not path.is_relative_to(
        STORAGE_DIR.resolve()
    ):

        raise HTTPException(
            status_code=400,
            detail="Invalid storage path"
        )

    return path


# Download saved media
@app.get("/api/records/{record_id}/download")
def download_saved_record(record_id: int):

    record = get_record(record_id)

    if record is None:

        raise HTTPException(
            status_code=404,
            detail="Record not found"
        )

    path = resolve_record_path(record)

    if not path.is_file():

        raise HTTPException(
            status_code=404,
            detail="Media file not found"
        )

    return FileResponse(
        path=str(path),
        filename=record["original_name"],
        media_type="application/octet-stream"
    )
# Delete saved media and its record
@app.delete("/api/records/{record_id}")
def remove_saved_record(record_id: int):

    record = get_record(record_id)

    if record is None:

        raise HTTPException(
            status_code=404,
            detail="Record not found"
        )

    path = resolve_record_path(record)

    try:

        path.unlink(missing_ok=True)

        deleted = delete_record(record_id)

        if not deleted:

            raise HTTPException(
                status_code=404,
                detail="Record not found"
            )

    except HTTPException:

        raise

    except Exception:

        logger.exception("Record deletion failed")

        raise HTTPException(
            status_code=500,
            detail="Unable to delete record"
        )

    return {
        "status": "success",
        "message": "Record deleted successfully",
        "id": record_id
    }