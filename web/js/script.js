'use strict';

const CONFIG = {
    streamUrl: '/video_feed',

    api: {
        stats: '/api/stats',
        config: '/api/config',
        videos: '/api/videos',
        changeSource: '/api/change_source',
        uploadVideo: '/api/upload_video',
        enhance: '/api/enhance_image',
        records: '/api/records',
        detect: ''
    }
};

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const state = {file: null, recording: false, page: 1, pageSize: 5};

/* ===== Helpers ===== */
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}
const checked = name => $(`input[name="${name}"]:checked`).value;
const fmtSize = b => b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e3) + ' KB';
const setPills = (el, items) => {

    el.replaceChildren();

    items.forEach(item => {

        const span = document.createElement('span');

        span.className = 'pill';
        span.textContent = item;

        el.appendChild(span);
    });
};
const now = () => new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', ',');

/* ===== Alert ===== */

let dismissedAlert = null;

$('#alertDismiss').addEventListener('click', () => {

    dismissedAlert = $('#alertMessage').textContent;

    $('#alert').hidden = true;
});


$('#alertView').addEventListener('click', () => {

    $('#detect').scrollIntoView({
        behavior: 'smooth',
        block: 'center'
    });
});


function updateDetectionAlert(counts) {

    const detected = Object.entries(counts)
        .filter(([name, count]) => Number(count) > 0)
        .map(([name, count]) => {

            const category = name.replaceAll('_', ' ');

            return `${category}: ${count}`;
        });

    if (detected.length === 0) {

        $('#alert').hidden = true;

        dismissedAlert = null;

        return;
    }

    const message =
        `Objects detected in current frame — ${detected.join(', ')}`;

    $('#alertMessage').textContent = message;

    $('#alert').hidden = message === dismissedAlert;
}

/* ===== Offline photo ===== */

let photoObjectUrl = null;

$('#photoInput').addEventListener('change', e => {

    const f = e.target.files[0];

    if (!f) return;

    // Release the previous uploaded photo

    if (photoObjectUrl) {

        URL.revokeObjectURL(photoObjectUrl);

        photoObjectUrl = null;
    }

    state.file = f;

    // Create the new preview URL

    photoObjectUrl = URL.createObjectURL(f);

    const currentUrl = photoObjectUrl;

    ['#photoImg', '#beforeImg', '#afterImg']
        .forEach(selector => {

            const image = $(selector);

            image.src = currentUrl;

            image.style.filter = '';
        });

    // Read actual image dimensions

    const img = new Image();

    img.onload = () => {

        // Ignore metadata from an outdated photo

        if (photoObjectUrl !== currentUrl) return;

        setPills($('#photoInfo'), [

            f.name,

            fmtSize(f.size),

            `${img.width}×${img.height}`
        ]);
        $('#photoCaption').textContent = 'Uploaded photo';
    };

    img.onerror = () => {

        if (photoObjectUrl !== currentUrl) return;

        toast('Unable to load image');
    };

    img.src = currentUrl;

    toast('Photo loaded');
});

/* ===== Offline video ===== */

const video = $('#videoEl');
const playBtn = $('#videoPlay');
const videoInput = $('#videoInput');

let videoObjectUrl = null;

videoInput.addEventListener('change', async e => {

    const f = e.target.files[0];

    if (!f) return;
    // Validate upload size before contacting backend

    const MAX_VIDEO_UPLOAD_SIZE =
        500 * 1024 * 1024;

    if (f.size === 0) {

        toast('Selected video is empty');

        videoInput.value = '';

        return;
    }

    if (f.size > MAX_VIDEO_UPLOAD_SIZE) {

        toast('Video exceeds the 500 MiB limit');

        videoInput.value = '';

        return;
    }

    // Validate supported file formats
    const allowedExtensions = ['mp4', 'avi', 'mov', 'mkv'];

    const extension = f.name.split('.').pop().toLowerCase();

    if (!allowedExtensions.includes(extension)) {
        toast('Unsupported video format');
        videoInput.value = '';
        return;
    }

    // Prevent simultaneous uploads
    videoInput.disabled = true;

    try {

        toast('Uploading video to backend...');

        // Create multipart form data
        const formData = new FormData();

        formData.append('file', f);

        // Send video to FastAPI
        const response = await fetch(CONFIG.api.uploadVideo, {
            method: 'POST',
            body: formData
        });

        const result = await response.json();

        // Check backend response
        if (!response.ok || result.status !== 'success') {
            throw new Error(
                result.message || 'Video upload failed'
            );
        }

        // Release the previous local video URL
        if (videoObjectUrl) {
            URL.revokeObjectURL(videoObjectUrl);
        }

        // Create local preview of original video
        videoObjectUrl = URL.createObjectURL(f);

        video.onloadedmetadata = () => {

            let duration = 'Duration unavailable';

            if (Number.isFinite(video.duration)) {

                const totalSeconds =
                    Math.floor(video.duration);

                const hours =
                    Math.floor(totalSeconds / 3600);

                const minutes =
                    Math.floor((totalSeconds % 3600) / 60);

                const seconds =
                    totalSeconds % 60;

                duration = [

                    ...(hours > 0 ? [hours] : []),

                    String(minutes).padStart(2, '0'),

                    String(seconds).padStart(2, '0')

                ].join(':');
            }

            const resolution =
                video.videoWidth && video.videoHeight
                    ? `${video.videoWidth}×${video.videoHeight}`
                    : 'Resolution unavailable';

            setPills($('#videoInfo'), [

                f.name,

                fmtSize(f.size),

                duration,

                resolution
            ]);

            $('#videoCaption').textContent =
                'Uploaded video';
        };

        video.src = videoObjectUrl;
        video.controls = true;
        playBtn.hidden = true;

        // Display safe file metadata
        const info = $('#videoInfo');
        info.replaceChildren();

        [f.name, fmtSize(f.size)].forEach(value => {
            const pill = document.createElement('span');
            pill.className = 'pill';
            pill.textContent = value;
            info.appendChild(pill);
        });

        // Refresh processed video stream
        $('#liveImg').src =
            CONFIG.streamUrl + '?t=' + Date.now();

        // Refresh backend statistics
        await updateStats();

        // Include the newly uploaded video in the dropdown
        await loadVideoSources();

        toast('Video uploaded successfully');

        console.log('Upload response:', result);

    } catch (error) {

        console.error('Upload error:', error);

        toast(error.message || 'Unable to upload video');

    } finally {

        videoInput.disabled = false;

        // Allow the same file to be selected again
        videoInput.value = '';
    }
});

playBtn.addEventListener('click', () => {

    if (!video.src) {
        return videoInput.click();
    }

    video.play().catch(error => {
        console.error(error);
        toast('Unable to play local preview');
    });

    playBtn.hidden = true;
});

/* ===== Live stream ===== */
const liveImg = $('#liveImg');

/* ===== Real-time backend statistics ===== */

async function updateStats() {
    try {
        const response = await fetch(CONFIG.api.stats);

        if (!response.ok) {
            throw new Error('Failed to fetch statistics');
        }

        const data = await response.json();
        $('#processingDevice').textContent = `Device: ${data.device || 'Unknown'}`;
        // Display the actual active video source
        const sourceName = String(data.video_source || 'Unknown')
            .split(/[\\/]/).pop();

        $('#activeSource').textContent =
            `Active source: ${sourceName}`;
        // Real-time FPS
        $('#statFps').textContent = `${data.fps} FPS`;
        $('#pillFps').textContent = `${data.fps} FPS`;

        // YOLO processing time
        $('#statLatency').textContent =
            `${data.yolo_ms} ms detection`;

        $('#pillLatency').textContent =
            `${data.yolo_ms} ms`;

        // Total objects in the current frame
        const totalObjects = Object.values(data.counts)
            .reduce((sum, count) => sum + count, 0);

        $('#statObjects').textContent = totalObjects;

        // Enhancement processing time
        $('#statEnhanced').textContent =
            `${data.enhancement_ms} ms`;

        // Combined enhancement and detection time
        $('#statProcessing').textContent =
            `${(data.enhancement_ms + data.yolo_ms).toFixed(1)} ms`;

        // Backend connection status
        $('#backendStatus').textContent = 'Backend connected';

        // Reuse the same response for object detection
        await loadDetectionStats(data);

    } catch (error) {

        console.error('Statistics error:', error);

        $('#backendStatus').textContent =
            'Backend disconnected';

        $('#statObjects').textContent = '--';
        $('#statFps').textContent = '-- FPS';
        $('#statEnhanced').textContent = '--';
        $('#statProcessing').textContent = '--';
        $('#statLatency').textContent = 'Unavailable';

        $('#pillFps').textContent = '-- FPS';
        $('#pillLatency').textContent = '-- ms';

        $('#trashCount').textContent = '--';
        $('#bioCount').textContent = '--';
        $('#gearCount').textContent = '--';

        $('#detectionLatency').textContent = '--';
        $('#alert').hidden = true;

        $('#detectBody').innerHTML =
            '<tr><td colspan="3">Detection data unavailable</td></tr>';
    }
}

// Centralized statistics polling
const STATS_POLL_INTERVAL = 1000;

async function pollStats() {

    await updateStats();

    setTimeout(
        pollStats,
        STATS_POLL_INTERVAL
    );
}
/* ===== Video source selection ===== */

const sourceSelect = $('#sourceSelect');
const switchSourceBtn = $('#switchSourceBtn');
const refreshSourcesBtn = $('#refreshSourcesBtn');
const activeSource = $('#activeSource');


// Fetch available video sources
async function loadVideoSources() {

    refreshSourcesBtn.disabled = true;
    switchSourceBtn.disabled = true;

    try {

        const response = await fetch(CONFIG.api.videos);

        if (!response.ok) {
            throw new Error('Unable to load video sources');
        }

        const data = await response.json();

        // Remove existing dropdown options
        sourceSelect.replaceChildren();

        // Populate dropdown dynamically
        data.videos.forEach(filename => {

            const option = document.createElement('option');

            option.value = `videos/${filename}`;
            option.textContent = filename;

            sourceSelect.appendChild(option);
        });

        // Select the currently active video
        const current = String(data.current || '')
            .split(/[\\/]/).pop();

        const currentValue = `videos/${current}`;

        if (Array.from(sourceSelect.options)
            .some(option => option.value === currentValue)) {

            sourceSelect.value = currentValue;
        }

        activeSource.textContent =
            `Active source: ${current || 'Unknown'}`;

        // Handle empty video folder
        if (data.videos.length === 0) {

            const option = document.createElement('option');

            option.value = '';
            option.textContent = 'No videos available';

            sourceSelect.appendChild(option);
        }

    } catch (error) {

        console.error('Source loading error:', error);

        activeSource.textContent = 'Unable to load sources';

        toast('Failed to load video sources');

    } finally {

        refreshSourcesBtn.disabled = false;
        switchSourceBtn.disabled = !sourceSelect.value;
    }
}


// Switch the active video source
async function switchVideoSource() {

    const selectedSource = sourceSelect.value;

    if (!selectedSource) {

        toast('Please select a video source');

        return;
    }

    switchSourceBtn.disabled = true;
    refreshSourcesBtn.disabled = true;
    sourceSelect.disabled = true;

    try {

        toast('Switching video source...');

        const response = await fetch(CONFIG.api.changeSource, {

            method: 'POST',

            headers: {
                'Content-Type': 'application/json'
            },

            body: JSON.stringify({
                source: selectedSource
            })
        });

        const result = await response.json();

        if (!response.ok || result.status !== 'success') {

            throw new Error(
                result.message || 'Unable to switch source'
            );
        }

        // Refresh the processed video stream
        $('#liveImg').src =
            CONFIG.streamUrl + '?t=' + Date.now();

        // Refresh available sources
        await loadVideoSources();

        toast('Video source switch requested');

        console.log('Source response:', result);

    } catch (error) {

        console.error('Source switching error:', error);

        toast(error.message || 'Source switching failed');

    } finally {

        switchSourceBtn.disabled = !sourceSelect.value;
        refreshSourcesBtn.disabled = false;
        sourceSelect.disabled = false;
    }
}


// Connect buttons to functions
switchSourceBtn.addEventListener(
    'click',
    switchVideoSource
);

refreshSourcesBtn.addEventListener(
    'click',
    loadVideoSources
);


// Load available videos when dashboard opens
loadVideoSources();
/* ===== Backend configuration ===== */

async function updateBackendConfig(settings) {

    const response = await fetch(CONFIG.api.config, {

        method: 'POST',

        headers: {
            'Content-Type': 'application/json'
        },

        body: JSON.stringify(settings)
    });

    const result = await response.json();

    if (!response.ok || result?.status === 'error') {
        throw new Error(
            result?.message || 'Configuration update failed'
        );
    }

    console.log('Configuration response:', result);

    return result;
}
/* ===== Enhancement controls ===== */

const enhancementToggle = $('#enhancementToggle');
const redGain = $('#redGain');
const clipLimit = $('#clipLimit');

const comparisonToggle = $('#comparisonToggle');
const splitOrientation = $('#splitOrientation');

const resetEnhancementBtn = $('#resetEnhancementBtn');


// Synchronize frontend with actual backend settings
async function loadEnhancementSettings() {

    const response = await fetch(CONFIG.api.stats);

    if (!response.ok) {
        throw new Error('Unable to load settings');
    }

    const data = await response.json();

    enhancementToggle.checked = data.apply_enhancement;

    redGain.value = data.red_gain;
    clipLimit.value = data.clip_limit;

    comparisonToggle.checked = data.side_by_side;

    splitOrientation.value = data.split_orientation;

    refreshEnhancementControls();
}


// Update slider labels and disabled states
function refreshEnhancementControls() {

    $('#redGainValue').textContent =
        Number(redGain.value).toFixed(2);

    $('#clipLimitValue').textContent =
        Number(clipLimit.value).toFixed(1);

    redGain.disabled = !enhancementToggle.checked;

    clipLimit.disabled = !enhancementToggle.checked;

    splitOrientation.disabled = !comparisonToggle.checked;
}


// Prevent overlapping configuration changes
let configQueue = Promise.resolve();

function applyEnhancementSettings(settings) {

    configQueue = configQueue.then(async () => {

        try {

            await updateBackendConfig(settings);

            await loadEnhancementSettings();

            toast('Settings updated');

        } catch (error) {

            console.error('Configuration error:', error);

            toast('Unable to update settings');

            try {
                await loadEnhancementSettings();
            } catch (syncError) {
                console.error(syncError);
            }
        }
    });

    return configQueue;
}


// Enable or disable enhancement
enhancementToggle.addEventListener('change', () => {

    refreshEnhancementControls();

    applyEnhancementSettings({
        apply_enhancement: enhancementToggle.checked
    });
});


// Red gain slider
redGain.addEventListener('input', () => {

    $('#redGainValue').textContent =
        Number(redGain.value).toFixed(2);
});

redGain.addEventListener('change', () => {

    applyEnhancementSettings({
        red_gain: Number(redGain.value)
    });
});


// CLAHE clip limit slider
clipLimit.addEventListener('input', () => {

    $('#clipLimitValue').textContent =
        Number(clipLimit.value).toFixed(1);
});

clipLimit.addEventListener('change', () => {

    applyEnhancementSettings({
        clip_limit: Number(clipLimit.value)
    });
});


// Original vs. enhanced comparison
comparisonToggle.addEventListener('change', () => {

    refreshEnhancementControls();

    applyEnhancementSettings({
        side_by_side: comparisonToggle.checked
    });
});


// Horizontal or vertical comparison
splitOrientation.addEventListener('change', () => {

    applyEnhancementSettings({
        split_orientation: splitOrientation.value
    });
});


// Reset enhancement settings
resetEnhancementBtn.addEventListener('click', () => {

    applyEnhancementSettings({

        apply_enhancement: true,

        red_gain: 1.25,

        clip_limit: 2.0,

        side_by_side: true,

        split_orientation: 'horizontal'
    });
});


// Initialize settings when dashboard opens
loadEnhancementSettings().catch(error => {

    console.error(error);

    toast('Unable to load enhancement settings');
});

/* ===== Capture and recording ===== */

function downloadMedia(blob, filename) {
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function saveMediaRecord({

    blob,
    filename,
    source,
    enhancementModel = '',
    detectionModel = '',
    detectedObjects = {},
    qualityMetrics = {}

}) {

    const formData = new FormData();

    formData.append(
        'file',
        blob,
        filename
    );

    formData.append(
        'source',
        source
    );

    formData.append(
        'enhancement_model',
        enhancementModel
    );

    formData.append(
        'detection_model',
        detectionModel
    );

    formData.append(
        'detected_objects',
        JSON.stringify(detectedObjects)
    );

    formData.append(
        'quality_metrics',
        JSON.stringify(qualityMetrics)
    );


    const response = await fetch(
        CONFIG.api.records,
        {
            method: 'POST',
            body: formData
        }
    );


    const data = await response.json();


    if (!response.ok) {

        throw new Error(
            typeof data.detail === 'string'
                ? data.detail
                : 'Unable to save media'
        );
    }


    return data.record;
}


// Create canvas from current stream frame

function createStreamCanvas() {

    const img = $('#liveImg');

    if (!img.naturalWidth || !img.naturalHeight) {
        throw new Error('Video stream is not ready');
    }

    const canvas = document.createElement('canvas');

    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;

    const ctx = canvas.getContext('2d');

    ctx.drawImage(img, 0, 0);

    return canvas;
}


// Capture image and download

$('#captureBtn').addEventListener('click', async () => {

    const button = $('#captureBtn');

    const originalText = button.textContent;


    button.disabled = true;

    button.textContent = 'Saving...';


    try {

        const canvas = createStreamCanvas();


        const blob = await new Promise(
            (resolve, reject) => {

                canvas.toBlob(result => {

                    if (result) {

                        resolve(result);

                    } else {

                        reject(
                            new Error('Image capture failed')
                        );
                    }

                }, 'image/png');
            }
        );


        const filename =
            `capture_${Date.now()}.png`;


        const response = await fetch(
            CONFIG.api.stats
        );


        if (!response.ok) {

            throw new Error(
                'Unable to retrieve live statistics'
            );
        }


        const stats = await response.json();


        await saveMediaRecord({

            blob: blob,

            filename: filename,

            source: 'Live capture',

            enhancementModel:
                stats.apply_enhancement
                    ? 'CLAHE'
                    : '',

            detectionModel:
                stats.active_model === 'yolo8n'
                    ? 'YOLOv8n'
                    : stats.model_name || '',

            detectedObjects: stats.counts || {},

            qualityMetrics: {}
        });


        downloadMedia(blob, filename);

        toast('Captured image saved successfully');


        await loadSavedRecords();


    } catch (error) {

        console.error(error);

        toast(error.message);


    } finally {

        button.disabled = false;

        button.textContent = originalText;
    }
});

/* ===== Live video recording ===== */

const recBtn = $('#recordBtn');

// Recording resource limits

const MAX_RECORDING_DURATION = 5 * 60 * 1000;

const MAX_RECORDING_BYTES = 180 * 1024 * 1024;

const RECORDING_BITRATE = 2500000;


let mediaRecorder = null;

let recordingTimer = null;

let recordingStream = null;

let recordedChunks = [];

let recordedBytes = 0;

let recordingStartedAt = 0;

let recordingLimitTimer = null;

function stopActiveRecording(message = null) {

    if (mediaRecorder?.state !== 'recording') {

        return;
    }

    clearInterval(recordingTimer);

    clearTimeout(recordingLimitTimer);

    recordingTimer = null;

    recordingLimitTimer = null;

    recBtn.disabled = true;

    recBtn.textContent = 'Saving...';

    if (message) {

        toast(message);
    }

    mediaRecorder.stop();
}


function resetRecording() {

    clearInterval(recordingTimer);

    clearTimeout(recordingLimitTimer);

    recordingTimer = null;

    recordingLimitTimer = null;

    recordingStream?.getTracks().forEach(track => {

        track.stop();
    });

    recordingStream = null;

    mediaRecorder = null;

    recordedChunks = [];

    recordedBytes = 0;

    recordingStartedAt = 0;

    state.recording = false;

    recBtn.classList.remove('is-recording');

    recBtn.textContent = 'Record video & save';

    recBtn.disabled = false;
}

recBtn.addEventListener('click', () => {

    // Stop an active recording

    if (mediaRecorder?.state === 'recording') {

    stopActiveRecording();

    return;
}


    // Start a new recording

    try {

        if (typeof MediaRecorder === 'undefined') {
            throw new Error('Recording is not supported');
        }

        const canvas = createStreamCanvas();

        const ctx = canvas.getContext('2d');

        if (!canvas.captureStream) {
            throw new Error('Canvas recording unavailable');
        }

        recordingStream = canvas.captureStream(15);

        recordedChunks = [];

        recordedBytes = 0;

        const formats = [
            'video/webm;codecs=vp8',
            'video/webm;codecs=vp9',
            'video/webm'
        ];

        const mimeType = formats.find(type =>
            MediaRecorder.isTypeSupported(type)
        );

        if (!mimeType) {
            throw new Error('WebM recording unavailable');
        }

        mediaRecorder = new MediaRecorder(

            recordingStream,

            {
                mimeType,

                videoBitsPerSecond: RECORDING_BITRATE
            }
        );


        // Collect recorded video data

        mediaRecorder.ondataavailable = event => {

            if (event.data.size === 0) return;

            recordedChunks.push(event.data);

            recordedBytes += event.data.size;

            // Automatically stop before reaching
            // the backend upload limit

            if (recordedBytes >= MAX_RECORDING_BYTES) {

                stopActiveRecording(
                    'Recording size limit reached. Saving video...'
                );
            }
        };

        // Download video when recording stops

        mediaRecorder.onstop = async () => {

            const blob = new Blob(
                recordedChunks,
                { type: mimeType }
            );

            // Release recording resources before server upload

            clearInterval(recordingTimer);

            clearTimeout(recordingLimitTimer);

            recordingTimer = null;

            recordingLimitTimer = null;

            recordingStream?.getTracks().forEach(track => {

                track.stop();
            });

            recordingStream = null;

            recordedChunks = [];

            recordedBytes = 0;


            const filename =
                `recording_${Date.now()}.webm`;


            recBtn.disabled = true;

            recBtn.textContent = 'Saving recording...';


            try {

                if (blob.size === 0) {

                    throw new Error(
                        'No video data recorded'
                    );
                }


                await saveMediaRecord({

                    blob: blob,

                    filename: filename,

                    source: 'Live recording',

                    enhancementModel: '',

                    detectionModel: '',

                    detectedObjects: {},

                    qualityMetrics: {}
                });


                downloadMedia(blob, filename);


                toast('Recording saved successfully');


                await loadSavedRecords();


            } catch (error) {

                console.error(error);

                // Preserve the recording if server saving fails
                if (blob.size > 0) {

                    downloadMedia(blob, filename);
                }

                toast(
                    'Server save failed: ' + error.message
                );


            } finally {

                recordedChunks = [];

                resetRecording();
            }
        };


        mediaRecorder.onerror = event => {

            console.error(event.error);

            toast('Recording failed');

            resetRecording();
        };


        // Continuously draw frames onto canvas

        recordingTimer = setInterval(() => {

            const img = $('#liveImg');

            if (img.naturalWidth && img.naturalHeight) {

                ctx.drawImage(
                    img,
                    0,
                    0,
                    canvas.width,
                    canvas.height
                );
            }

        }, 1000 / 15);


        mediaRecorder.start(1000);

        recordingStartedAt = Date.now();

        recordingLimitTimer = setTimeout(() => {

            stopActiveRecording(
                'Maximum recording duration reached. Saving video...'
            );

        }, MAX_RECORDING_DURATION);

        state.recording = true;

        recBtn.classList.add('is-recording');

        recBtn.textContent = 'Stop recording & save';

        toast('Recording started');

    } catch (error) {

        console.error(error);

        resetRecording();

        toast(error.message);
    }
});

/* ===== Before / after slider ===== */
const cmp = $('#compare'), handle = $('#handle');
const setPos = p => {
  p = Math.min(100, Math.max(0, p));
  cmp.style.setProperty('--pos', p + '%'); handle.setAttribute('aria-valuenow', Math.round(p));
};
const moveTo = e => { const r = cmp.getBoundingClientRect(); setPos((e.clientX - r.left) / r.width * 100); };
cmp.addEventListener('pointerdown', e => { cmp.setPointerCapture(e.pointerId); moveTo(e); });
cmp.addEventListener('pointermove', e => { if (cmp.hasPointerCapture(e.pointerId)) moveTo(e); });
handle.addEventListener('keydown', e => {
  const v = +handle.getAttribute('aria-valuenow');
  if (e.key === 'ArrowLeft') setPos(v - 5);
  if (e.key === 'ArrowRight') setPos(v + 5);
});

/* ===== Offline image enhancement ===== */

let enhancedImageUrl = null;
let enhancedImageBlob = null;
let enhancedImageMetrics = null;

// Remove simulated quality metrics
function clearQualityMetrics() {

    $$('#metrics .value').forEach(el => {
        el.textContent = '—';
    });

    $$('#metrics .delta').forEach(el => {
        el.textContent = 'Not calculated';
    });
}
function displayQualityMetrics(metrics) {

    const values = $$('#metrics .value');

    const deltas = $$('#metrics .delta');

    const format = (value, digits) => {

        if (
            value === null ||
            value === undefined ||
            !Number.isFinite(Number(value))
        ) {
            return '—';
        }

        return Number(value).toFixed(digits);
    };


    // Format metric changes
    const formatDelta = value => {

        if (
            value === null ||
            value === undefined ||
            !Number.isFinite(Number(value))
        ) {
            return 'Not calculated';
        }

        const number = Number(value);

        const sign = number >= 0 ? '+' : '';

        return `${sign}${number.toFixed(4)} vs original`;
    };


    // Actual metric values
    const metricValues = [

        format(metrics.uiqm, 4),

        format(metrics.uciqe, 4),

        metrics.identical
            ? '∞ dB'
            : metrics.psnr != null
                ? format(metrics.psnr, 2) + ' dB'
                : '—',

        format(metrics.ssim, 4)
    ];


    // Metric descriptions
    const metricDescriptions = [

        formatDelta(metrics.uiqm_delta),

        formatDelta(metrics.uciqe_delta),

        'Compared with original',

        'Compared with original'
    ];


    // Update metric cards
    values.forEach((element, index) => {

        element.textContent =
            metricValues[index] ?? '—';
    });


    // Update metric descriptions
    deltas.forEach((element, index) => {

        element.textContent =
            metricDescriptions[index] ?? '';
    });
}

clearQualityMetrics();


// Disable unsupported enhancement models
$$('input[name="enh"]').forEach(input => {

    input.checked = input.value === 'CLAHE';
    input.disabled = input.value !== 'CLAHE';

    if (input.disabled) {
        input.closest('label').title =
            'Model not currently available';
    }
});


// Reset previous enhancement when a new photo is uploaded
$('#photoInput').addEventListener('change', event => {

    if (!event.target.files[0]) return;

    if (enhancedImageUrl) {

        URL.revokeObjectURL(enhancedImageUrl);
    }

    enhancedImageUrl = null;

    enhancedImageBlob = null;

    enhancedImageMetrics = null;

    clearQualityMetrics();
});


// Process offline image using the actual backend
async function enhance() {

    if (!state.file) {
        throw new Error('Please upload a photo first');
    }

    const selectedFile = state.file;

    const formData = new FormData();

    formData.append('image', selectedFile);
    formData.append('model', 'CLAHE');

    formData.append(
        'red_gain',
        redGain.value
    );

    formData.append(
        'clip_limit',
        clipLimit.value
    );

    const response = await fetch(
        CONFIG.api.enhance,
        {
            method: 'POST',
            body: formData
        }
    );

    if (!response.ok) {

        const error = await response.json()
            .catch(() => ({}));

        throw new Error(
            typeof error.detail === 'string'
                ? error.detail
                : 'Image enhancement failed'
        );
    }

    const blob = await response.blob();
    const metricsHeader = response.headers.get('X-Quality-Metrics');

    const metrics = metricsHeader?JSON.parse(metricsHeader): null;

    // Ignore outdated results if another photo was selected
    if (state.file !== selectedFile) {
        throw new Error('Photo changed. Enhance again.');
    }

    if (enhancedImageUrl) {
        URL.revokeObjectURL(enhancedImageUrl);
    }

    enhancedImageBlob = blob;
    enhancedImageMetrics = metrics;

    enhancedImageUrl = URL.createObjectURL(blob);

    $('#afterImg').src = enhancedImageUrl;

    $('#afterImg').style.filter = 'none';

    $('#beforeImg').style.filter = 'none';

    if (metrics) {

        displayQualityMetrics(metrics);

        console.log(
            'Calculated quality metrics:',
            metrics
        );

    } else {

        clearQualityMetrics();
    }

    return 'CLAHE';
}


// Enhance image button
$('#enhanceBtn').addEventListener('click', async () => {

    const button = $('#enhanceBtn');

    button.disabled = true;
    button.textContent = 'Enhancing...';

    try {

        await enhance();

        toast('Image enhanced successfully');

    } catch (error) {

        console.error(error);

        toast(error.message);

    } finally {

        button.disabled = false;

        button.textContent = 'Enhance image';
    }
});


// Model comparison unavailable until more models exist
$('#compareBtn').disabled = true;

$('#compareBtn').textContent = 'Compare models';

$('#compareBtn').title =
    'Additional enhancement models are required';


// Download actual enhanced image
$('#saveBtn').addEventListener('click', async () => {

    if (!enhancedImageBlob) {

        toast('Enhance an image first');

        return;
    }


    const button = $('#saveBtn');

    const originalText = button.textContent;

    const filename =
        state.file.name.replace(/\.[^.]+$/, '')
        + '_enhanced.png';

    const blob = enhancedImageBlob;

    const metrics = enhancedImageMetrics || {};


    button.disabled = true;

    button.textContent = 'Saving...';


    try {

        const record = await saveMediaRecord({

            blob: blob,

            filename: filename,

            source: 'Offline photo',

            enhancementModel: 'CLAHE',

            detectionModel: '',

            detectedObjects: {},

            qualityMetrics: metrics
        });


        downloadMedia(blob, filename);

        toast('Enhanced image saved successfully');


        await loadSavedRecords();

        console.log('Saved image record:', record);


    } catch (error) {

        console.error(error);

        toast(error.message);


    } finally {

        button.disabled = false;

        button.textContent = originalText;
    }
});

/* ===== Detection ===== */

let currentDetectionCounts = {
    Trash: 0,
    Bio: 0,
    Submersible_Gear: 0
};


// Retain compatibility with existing save functions
function visibleObjects() {

    return Object.entries(currentDetectionCounts)
        .filter(([name, count]) => count > 0)
        .map(([name, count]) => ({
            name: `${name.replaceAll('_', ' ')} ×${count}`
        }));
}


// Render actual backend detection counts
function renderDetections() {

    const categories = [
        {
            name: 'Trash',
            count: currentDetectionCounts.Trash
        },
        {
            name: 'Bio',
            count: currentDetectionCounts.Bio
        },
        {
            name: 'Submersible gear',
            count: currentDetectionCounts.Submersible_Gear
        }
    ];

    $('#detectBody').innerHTML = categories.map(item => `

        <tr>
            <td>${item.name}</td>
            <td>${item.count}</td>
            <td>${item.count > 0 ? 'Detected' : 'Not detected'}</td>
        </tr>

    `).join('');
}


// Fetch actual detection statistics
async function loadDetectionStats(data = null) {

    // Fetch statistics only when no shared data is provided
    if (data === null) {

        const response = await fetch(CONFIG.api.stats);

        if (!response.ok) {
            throw new Error('Detection statistics unavailable');
        }

        data = await response.json();
    }

    currentDetectionCounts = {
        Trash: Number(data.counts?.Trash) || 0,
        Bio: Number(data.counts?.Bio) || 0,
        Submersible_Gear:
            Number(data.counts?.Submersible_Gear) || 0
    };

    $('#trashCount').textContent = currentDetectionCounts.Trash;

    $('#bioCount').textContent = currentDetectionCounts.Bio;

    $('#gearCount').textContent = currentDetectionCounts.Submersible_Gear;

    $('#activeDetectionModel').textContent = data.model_name || 'Unknown';

    $('#detectionLatency').textContent = `${Number(data.yolo_ms).toFixed(1)} ms`;

    $('#detectionDevice').textContent =
        data.device || 'Unknown';

    renderDetections();

    updateDetectionAlert(currentDetectionCounts);

    return data;
}


// Update confidence label while dragging
$('#conf').addEventListener('input', event => {

    $('#confOut').textContent =
        Number(event.target.value).toFixed(2);
});


// Send confidence threshold to backend
$('#conf').addEventListener('change', async event => {

    const confidence = Number(event.target.value);

    try {

        await updateBackendConfig({
            conf_thresh: confidence
        });

        const data = await loadDetectionStats();

        $('#conf').value = data.conf_thresh;

        $('#confOut').textContent =
            Number(data.conf_thresh).toFixed(2);

        toast('Confidence threshold updated');

    } catch (error) {

        console.error(error);

        toast('Unable to update confidence');

        try {
            const data = await loadDetectionStats();
            $('#conf').value = data.conf_thresh;
            $('#confOut').textContent =
                Number(data.conf_thresh).toFixed(2);
        } catch (syncError) {
            console.error(syncError);
        }
    }
});


// Initialize detection settings
async function initializeDetection() {

    try {

        const data = await loadDetectionStats();

        $('#conf').value = data.conf_thresh;

        $('#confOut').textContent =
            Number(data.conf_thresh).toFixed(2);

    } catch (error) {

        console.error(error);
    }
}

/* ===== How it works ===== */

const demoVideo = $('#demoVideo');

if (demoVideo) {

    demoVideo.addEventListener('error', () => {

        toast('Unable to load demonstration video');

    });

}

/* ===== Persistent saved records ===== */

let records = [];


/* Load records from SQLite through FastAPI */

async function loadSavedRecords() {

    try {

        const response = await fetch(
            CONFIG.api.records,
            { cache: 'no-store' }
        );

        if (!response.ok) {

            throw new Error(
                'Unable to load saved records'
            );
        }

        const data = await response.json();

        records = data.records || [];

        renderDb();

    } catch (error) {

        console.error(error);

        $('#dbCount').textContent =
            'Records unavailable';

        $('#dbBody').innerHTML =
            '<tr><td colspan="7">'
            + 'Unable to connect to storage.'
            + '</td></tr>';

        $('#pager').replaceChildren();
    }
}


/* Parse stored detection counts */

function getRecordObjects(record) {

    try {

        return JSON.parse(
            record.detected_objects || '{}'
        ) || {};

    } catch {

        return {};
    }
}


/* Format detected objects */

function formatRecordObjects(record) {

    const objects = getRecordObjects(record);

    const detected = Object.entries(objects)

        .filter(([name, count]) => count > 0)

        .map(([name, count]) => {

            return name.replaceAll('_', ' ')
                + ' ×' + count;
        });


    if (Object.keys(objects).length === 0) {

        return 'Not recorded';
    }

    return detected.length
        ? detected.join(', ')
        : 'None detected';
}


/* Search and filter records */

function filteredRecords() {

    const query = $('#dbSearch')
        .value.trim().toLowerCase();

    const enhancement = $('#fEnh').value;

    const detection = $('#fDet').value;

    const object = $('#fObj').value;


    return records.filter(record => {

        const objects = getRecordObjects(record);

        const category =
            object.replaceAll(' ', '_');


        const searchable = [

            record.id,

            record.original_name,

            record.source,

            record.enhancement_model,

            record.detection_model,

            formatRecordObjects(record),

            record.created_at

        ].join(' ').toLowerCase();


        return (

            (!enhancement ||
                record.enhancement_model === enhancement)

            &&

            (!detection ||
                record.detection_model === detection)

            &&

            (!object ||
                Number(objects[category]) > 0)

            &&

            (!query ||
                searchable.includes(query))
        );
    });
}


/* Format database timestamp */

function formatRecordDate(value) {

    if (!value) return '—';

    const date = new Date(
        value.replace(' ', 'T') + 'Z'
    );

    return Number.isNaN(date.getTime())
        ? value
        : date.toLocaleString();
}


/* Create a safe table cell */

function createRecordCell(row, value) {

    const cell = document.createElement('td');

    cell.textContent = value ?? '—';

    row.appendChild(cell);

    return cell;
}


/* Render database table */

function renderDb() {

    const rows = filteredRecords();

    const pages = Math.max(
        1,
        Math.ceil(rows.length / state.pageSize)
    );

    state.page = Math.max(
        1,
        Math.min(state.page, pages)
    );


    const start =
        (state.page - 1) * state.pageSize;

    const slice = rows.slice(
        start,
        start + state.pageSize
    );


    const body = $('#dbBody');

    body.replaceChildren();


    if (!slice.length) {

        const row = document.createElement('tr');

        const cell = createRecordCell(
            row,
            'No saved records match your filters.'
        );

        cell.colSpan = 7;

        cell.className = 'empty';

        body.appendChild(row);
    }


    slice.forEach(record => {

        const row = document.createElement('tr');


        createRecordCell(
            row,
            '#' + String(record.id).padStart(4, '0')
        );


        createRecordCell(
            row,
            `${record.source} · ${record.original_name}`
        );


        createRecordCell(
            row,
            record.enhancement_model || '—'
        );


        createRecordCell(
            row,
            record.detection_model || '—'
        );


        createRecordCell(
            row,
            formatRecordObjects(record)
        );


        createRecordCell(
            row,
            formatRecordDate(record.created_at)
        );


        // Record action buttons
        const actions = document.createElement('td');

        actions.className = 'record-actions';


        const downloadButton =
            document.createElement('button');

        downloadButton.type = 'button';

        downloadButton.className = 'record-download';

        downloadButton.textContent = 'Download';

        downloadButton.addEventListener(
            'click',
            () => downloadRecord(record.id)
        );


        const deleteButton =
            document.createElement('button');

        deleteButton.type = 'button';

        deleteButton.className = 'record-delete';

        deleteButton.textContent = 'Delete';

        deleteButton.addEventListener(
            'click',
            () => removeRecord(record.id)
        );


        actions.append(
            downloadButton,
            deleteButton
        );

        row.appendChild(actions);

        body.appendChild(row);
    });


    $('#dbCount').textContent = rows.length

        ? `Showing ${start + 1}–${start + slice.length} of ${rows.length} records`

        : '0 records';


    $('#pager').innerHTML =

        `<button data-p="${state.page - 1}"
            ${state.page === 1 ? 'disabled' : ''}>
            ‹
        </button>`

        +

        Array.from(
            { length: pages },
            (_, i) =>

                `<button data-p="${i + 1}"
                    ${i + 1 === state.page
                        ? 'aria-current="page"'
                        : ''}>
                    ${i + 1}
                </button>`

        ).join('')

        +

        `<button data-p="${state.page + 1}"
            ${state.page === pages ? 'disabled' : ''}>
            ›
        </button>`;
}


/* Download saved media */

function downloadRecord(id) {

    const link = document.createElement('a');

    link.href =
        `${CONFIG.api.records}/${id}/download`;

    document.body.appendChild(link);

    link.click();

    link.remove();
}


/* Delete saved media */

async function removeRecord(id) {

    const confirmed = window.confirm(

        'Delete this record and its saved media? '
        + 'This action cannot be undone.'
    );

    if (!confirmed) return;


    try {

        const response = await fetch(

            `${CONFIG.api.records}/${id}`,

            { method: 'DELETE' }
        );


        if (!response.ok) {

            const data = await response.json();

            throw new Error(
                data.detail || 'Deletion failed'
            );
        }


        toast('Record deleted successfully');

        await loadSavedRecords();


    } catch (error) {

        console.error(error);

        toast(error.message);
    }
}


/* Pagination */

$('#pager').addEventListener('click', event => {

    const button = event.target.closest('button');

    if (button && !button.disabled) {

        state.page = Number(button.dataset.p);

        renderDb();
    }
});


/* Search and filter listeners */

[
    '#dbSearch',
    '#fEnh',
    '#fDet',
    '#fObj'

].forEach(selector => {

    $(selector).addEventListener('input', () => {

        state.page = 1;

        renderDb();
    });
});


/* Export PDF using browser print */

$('#exportPdf').addEventListener(
    'click',
    () => window.print()
);


/* Export actual records as CSV */

$('#exportCsv').addEventListener('click', () => {

    const headers = [

        'ID',

        'Filename',

        'Source',

        'Enhancement model',

        'Detection model',

        'Detected objects',

        'UIQM',

        'UCIQE',

        'PSNR',

        'SSIM',

        'File size (bytes)',

        'Saved at (UTC)'
    ];


    const rows = filteredRecords().map(record => [

        record.id,

        record.original_name,

        record.source,

        record.enhancement_model,

        record.detection_model,

        formatRecordObjects(record),

        record.uiqm,

        record.uciqe,

        record.psnr,

        record.ssim,

        record.file_size,

        record.created_at
    ]);


    function escapeCsv(value) {

        let text = String(value ?? '');

        // Prevent spreadsheet formula injection
        if (
            typeof value === 'string' &&
            /^[\s]*[=+\-@]/.test(text)
        ) {

            text = "'" + text;
        }

        return '"' +
            text.replace(/"/g, '""') +
            '"';
    }


    const csv = [headers, ...rows]

        .map(row =>
            row.map(escapeCsv).join(',')
        )

        .join('\r\n');


    const blob = new Blob(
        ['\uFEFF', csv],
        { type: 'text/csv;charset=utf-8;' }
    );


    downloadMedia(
        blob,
        `records_${Date.now()}.csv`
    );

    toast('Records exported successfully');
});

/* ===== Init ===== */

renderDetections();

loadSavedRecords();

// Initialize confidence and start shared statistics polling
initializeDetection().finally(pollStats);

/* ===== Shared video stream ===== */

const sharedStreamImage = $('#liveImg');
const detectionCanvas = $('#detectionStream');

const detectionContext = detectionCanvas.getContext('2d');

const DETECTION_PREVIEW_FPS = 15;

const DETECTION_FRAME_INTERVAL =
    1000 / DETECTION_PREVIEW_FPS;

let lastDetectionFrame = 0;
let streamFailed = false;
let detectionPreviewVisible = true;


// Handle successful stream loading

sharedStreamImage.addEventListener('load', () => {

    streamFailed = false;

    sharedStreamImage.classList.remove(
        'stream-unavailable'
    );

    $('#streamStatus').textContent = 'Connected';

    $('#streamStatusDot').style.backgroundColor =
        '#16a34a';
});


// Display thumbnails when the stream fails

sharedStreamImage.addEventListener('error', () => {

    streamFailed = true;

    sharedStreamImage.classList.add(
        'stream-unavailable'
    );

    detectionCanvas.classList.add(
        'stream-unavailable'
    );

    detectionContext.clearRect(
        0,
        0,
        detectionCanvas.width,
        detectionCanvas.height
    );

    $('#streamStatus').textContent = 'Disconnected';

    $('#streamStatusDot').style.backgroundColor =
        '#dc2626';
});


// Avoid drawing when detection preview is off-screen

const detectionObserver = new IntersectionObserver(
    entries => {

        detectionPreviewVisible =
            entries[0].isIntersecting;

    },
    {
        threshold: 0
    }
);

detectionObserver.observe(detectionCanvas);


// Copy frames from the existing MJPEG stream

function renderSharedDetectionFrame(timestamp) {

    requestAnimationFrame(
        renderSharedDetectionFrame
    );

    // Skip rendering when the tab is inactive

    if (document.hidden) return;

    // Skip rendering when preview is off-screen

    if (!detectionPreviewVisible) return;

    // Limit canvas rendering to 15 FPS

    if (
        timestamp - lastDetectionFrame <
        DETECTION_FRAME_INTERVAL
    ) {
        return;
    }

    lastDetectionFrame = timestamp;

    // Check whether a valid frame is available

    if (
        streamFailed ||
        !sharedStreamImage.naturalWidth ||
        !sharedStreamImage.naturalHeight
    ) {

        detectionCanvas.classList.add(
            'stream-unavailable'
        );

        return;
    }

    try {

        const width =
            sharedStreamImage.naturalWidth;

        const height =
            sharedStreamImage.naturalHeight;

        // Resize only when the source dimensions change

        if (
            detectionCanvas.width !== width ||
            detectionCanvas.height !== height
        ) {

            detectionCanvas.width = width;

            detectionCanvas.height = height;
        }

        // Reuse the already received video frame

        detectionContext.drawImage(
            sharedStreamImage,
            0,
            0,
            width,
            height
        );

        // Update connection status if not already connected

        if ($('#streamStatus').textContent !== 'Connected') {

            $('#streamStatus').textContent = 'Connected';

            $('#streamStatusDot').style.backgroundColor =
                '#16a34a';
        }

        sharedStreamImage.classList.remove(
            'stream-unavailable'
        );

        detectionCanvas.classList.remove(
            'stream-unavailable'
        );

    } catch (error) {

        detectionCanvas.classList.add(
            'stream-unavailable'
        );
    }
}


// Start browser-side frame rendering

requestAnimationFrame(
    renderSharedDetectionFrame
);

// Connect after all stream event listeners are ready

if (CONFIG.streamUrl) {

    sharedStreamImage.src = CONFIG.streamUrl;

}