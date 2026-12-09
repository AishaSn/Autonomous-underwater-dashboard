import sqlite3
from pathlib import Path


# Project root directory
BASE_DIR = Path(__file__).resolve().parent.parent

# Storage paths
STORAGE_DIR = BASE_DIR / "storage"

IMAGE_DIR = STORAGE_DIR / "images"

VIDEO_DIR = STORAGE_DIR / "videos"

DB_PATH = STORAGE_DIR / "records.db"


def get_connection():

    STORAGE_DIR.mkdir(
        parents=True,
        exist_ok=True
    )

    connection = sqlite3.connect(
        str(DB_PATH),
        timeout=10
    )

    connection.row_factory = sqlite3.Row

    return connection


def initialize_database():

    IMAGE_DIR.mkdir(
        parents=True,
        exist_ok=True
    )

    VIDEO_DIR.mkdir(
        parents=True,
        exist_ok=True
    )

    connection = get_connection()

    try:

        connection.execute("""
            CREATE TABLE IF NOT EXISTS records (

                id INTEGER PRIMARY KEY AUTOINCREMENT,

                filename TEXT NOT NULL UNIQUE,

                original_name TEXT,

                media_type TEXT NOT NULL
                    CHECK(media_type IN ('image', 'video')),

                source TEXT NOT NULL,

                file_path TEXT NOT NULL,

                enhancement_model TEXT,

                detection_model TEXT,

                detected_objects TEXT,

                uiqm REAL,

                uciqe REAL,

                psnr REAL,

                ssim REAL,

                file_size INTEGER NOT NULL,

                created_at TEXT NOT NULL
                    DEFAULT CURRENT_TIMESTAMP
            )
        """)

        connection.commit()

    finally:

        connection.close()


def get_records():

    connection = get_connection()

    try:

        rows = connection.execute("""
            SELECT *
            FROM records
            ORDER BY id DESC
        """).fetchall()

        return [dict(row) for row in rows]

    finally:

        connection.close()


def get_record(record_id):

    connection = get_connection()

    try:

        row = connection.execute("""
            SELECT *
            FROM records
            WHERE id = ?
        """, (record_id,)).fetchone()

        return dict(row) if row else None

    finally:

        connection.close()

def insert_record(data):

    connection = get_connection()

    try:

        cursor = connection.execute("""
            INSERT INTO records (
                filename,
                original_name,
                media_type,
                source,
                file_path,
                enhancement_model,
                detection_model,
                detected_objects,
                uiqm,
                uciqe,
                psnr,
                ssim,
                file_size
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            data["filename"],
            data["original_name"],
            data["media_type"],
            data["source"],
            data["file_path"],
            data.get("enhancement_model"),
            data.get("detection_model"),
            data.get("detected_objects"),
            data.get("uiqm"),
            data.get("uciqe"),
            data.get("psnr"),
            data.get("ssim"),
            data["file_size"]
        ))

        connection.commit()

        return cursor.lastrowid

    finally:

        connection.close()


def delete_record(record_id):

    connection = get_connection()

    try:

        cursor = connection.execute("""
            DELETE FROM records
            WHERE id = ?
        """, (record_id,))

        connection.commit()

        return cursor.rowcount > 0

    finally:

        connection.close()