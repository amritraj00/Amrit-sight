const VISION_MODULE_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/+esm';
const VISION_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm';
const MODEL_URL = new URL('./face_landmarker.task', import.meta.url).href;
const SAMPLE_INTERVAL_MS = 150;
const SEND_INTERVAL_MS = 1000;
const PERCLOS_WINDOW_MS = 60000;
const CLOSED_EAR_THRESHOLD = 0.18;
const FACE_MISSING_WARNING_MS = 2000;

export async function startStudentAttentionTracking({
  cameraTrack,
  studentName,
  meetingId,
  supabaseClient,
  onStatus,
  onFaceVisibility
}) {
  if (!cameraTrack || !studentName || !meetingId || !supabaseClient) {
    throw new Error('Student camera, account, meeting, and Supabase details are required for attention tracking.');
  }

  const metrics = window.ClassSightAttentionMetrics;
  if (!metrics) throw new Error('Attention metric calculations failed to load.');

  const status = message => {
    if (typeof onStatus === 'function') onStatus(message);
  };

  status('Starting on-device attention analysis…');
  const video = document.createElement('video');
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('aria-hidden', 'true');
  video.style.cssText = 'position:fixed;left:-10000px;top:0;width:2px;height:2px;opacity:0;pointer-events:none;';
  document.body.appendChild(video);

  let landmarker = null;
  let frameRequest = null;
  let stopped = false;
  let lastVideoTime = -1;
  let lastSampleAt = -Infinity;
  let lastSendAt = performance.now();
  let closedSince = null;
  let closedHistory = [];
  let samples = [];
  let faceMissingSince = null;
  let faceWarningActive = false;
  let uploadInFlight = false;
  let retryAfter = 0;
  let retryDelay = 1000;
  let resolveFirstFrame;
  let rejectFirstFrame;
  let firstFrameTimer;

  const firstFrame = new Promise((resolve, reject) => {
    resolveFirstFrame = resolve;
    rejectFirstFrame = reject;
  });

  function cleanup() {
    if (stopped) return;
    stopped = true;
    if (faceWarningActive && typeof onFaceVisibility === 'function') {
      faceWarningActive = false;
      onFaceVisibility(true);
    }
    if (frameRequest !== null) cancelAnimationFrame(frameRequest);
    if (firstFrameTimer !== undefined) window.clearTimeout(firstFrameTimer);
    if (landmarker) landmarker.close();
    cameraTrack.detach(video);
    video.pause();
    video.srcObject = null;
    video.remove();
    samples = [];
    closedHistory = [];
  }

  function updateFaceVisibility(faceFound, timestamp, missingSince) {
    if (faceFound) {
      faceMissingSince = null;
      if (faceWarningActive) {
        faceWarningActive = false;
        if (typeof onFaceVisibility === 'function') onFaceVisibility(true);
      }
      return;
    }

    if (faceMissingSince === null) {
      faceMissingSince = missingSince === undefined ? timestamp : missingSince;
    }
    if (!faceWarningActive && timestamp - faceMissingSince >= FACE_MISSING_WARNING_MS) {
      faceWarningActive = true;
      if (typeof onFaceVisibility === 'function') onFaceVisibility(false);
    }
  }

  function commonDirection(key) {
    const counts = new Map();
    for (const sample of samples) {
      const direction = sample[key];
      if (direction) counts.set(direction, (counts.get(direction) || 0) + 1);
    }
    let best = null;
    let count = 0;
    for (const [direction, directionCount] of counts) {
      if (directionCount > count) {
        best = direction;
        count = directionCount;
      }
    }
    return best;
  }

  async function sendTelemetry(record) {
    if (uploadInFlight || Date.now() < retryAfter) return;
    uploadInFlight = true;
    try {
      const { error } = await supabaseClient.from('attention_telemetry').insert(record);
      if (error) throw error;
      retryDelay = 1000;
      retryAfter = 0;
      if (!stopped) {
        status('Attention analysis is active. Only engagement metrics are sent to the teacher dashboard.');
      }
    } catch (error) {
      console.error('Could not send student attention metrics:', error);
      if (!stopped) {
        status(`Attention analysis is active locally, but dashboard upload failed: ${error.message || 'unknown error'}`);
      }
      retryAfter = Date.now() + retryDelay;
      retryDelay = Math.min(30000, retryDelay * 2);
    } finally {
      uploadInFlight = false;
    }
  }

  function flushSamples(timestamp) {
    if (!samples.length) return;
    const found = samples.filter(sample => sample.faceFound);
    const ears = found.map(sample => sample.ear).filter(Number.isFinite);
    const onScreenFraction = samples.filter(sample => sample.onScreen).length / samples.length;
    const perclos = closedHistory.length
      ? closedHistory.filter(sample => sample.closed).length / closedHistory.length
      : 0;
    const closedSeconds = closedSince === null ? 0 : (timestamp - closedSince) / 1000;
    const record = {
      meeting_id: meetingId,
      student_name: studentName,
      ear: ears.length ? ears.reduce((sum, ear) => sum + ear, 0) / ears.length : null,
      perclos,
      blinks: samples.filter(sample => sample.blink).length,
      head_dir: commonDirection('headDirection'),
      eye_dir: commonDirection('eyeDirection'),
      attention_score: metrics.baselineScore(onScreenFraction, perclos, closedSeconds)
    };
    samples = [];
    void sendTelemetry(record);
  }

  function sampleFrame(timestamp) {
    const result = landmarker.detectForVideo(video, timestamp);
    const faces = result.faceLandmarks || [];
    const landmarks = faces[0];
    let sample = {
      faceFound: false,
      faceCount: faces.length,
      ear: null,
      headDirection: null,
      eyeDirection: null,
      onScreen: false,
      blink: false
    };

    if (landmarks) {
      const ear = metrics.averageEyeAspectRatio(landmarks);
      const gaze = metrics.gazeRatio(landmarks);
      const headDirection = metrics.headDirection(landmarks);
      if (ear !== null) {
        const closed = ear < CLOSED_EAR_THRESHOLD;
        if (closed && closedSince === null) {
          closedSince = timestamp;
        } else if (!closed && closedSince !== null) {
          const duration = timestamp - closedSince;
          if (duration >= 40 && duration <= 500) {
            sample.blink = true;
          }
          closedSince = null;
        }

        closedHistory.push({ timestamp, closed });
        closedHistory = closedHistory.filter(item => timestamp - item.timestamp <= PERCLOS_WINDOW_MS);
        sample = {
          ...sample,
          faceFound: true,
          ear,
          headDirection,
          eyeDirection: gaze ? metrics.eyeDirection(gaze.x, gaze.y) : null,
          onScreen: headDirection === 'center' && gaze !== null &&
            metrics.eyeDirection(gaze.x, gaze.y) === 'center'
        };
      }
    } else {
      closedSince = null;
    }

    samples.push(sample);
    updateFaceVisibility(sample.faceFound, timestamp);
    if (timestamp - lastSendAt >= SEND_INTERVAL_MS) {
      flushSamples(timestamp);
      lastSendAt = timestamp;
    }
  }

  function renderLoop(timestamp) {
    if (stopped) return;
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.currentTime !== lastVideoTime &&
        timestamp - lastSampleAt >= SAMPLE_INTERVAL_MS) {
      lastVideoTime = video.currentTime;
      lastSampleAt = timestamp;
      try {
        sampleFrame(timestamp);
        if (resolveFirstFrame) {
          window.clearTimeout(firstFrameTimer);
          firstFrameTimer = undefined;
          resolveFirstFrame();
          resolveFirstFrame = null;
          rejectFirstFrame = null;
        }
      } catch (error) {
        if (rejectFirstFrame) {
          rejectFirstFrame(new Error(`Attention analysis failed: ${error.message || 'unknown error'}`));
          rejectFirstFrame = null;
          resolveFirstFrame = null;
        } else {
          console.error('Attention analysis frame failed:', error);
          status(`Attention analysis paused after a frame error: ${error.message || 'unknown error'}`);
          cleanup();
        }
      }
    }
    if (lastVideoTime !== -1 && timestamp - lastSampleAt >= FACE_MISSING_WARNING_MS) {
      updateFaceVisibility(false, timestamp, lastSampleAt);
    }
    frameRequest = requestAnimationFrame(renderLoop);
  }

  try {
    const { FilesetResolver, FaceLandmarker } = await import(VISION_MODULE_URL);
    const visionFiles = await FilesetResolver.forVisionTasks(VISION_WASM_URL);
    const options = {
      baseOptions: { modelAssetPath: MODEL_URL },
      runningMode: 'VIDEO',
      numFaces: 2,
      outputFaceBlendshapes: false
    };
    try {
      landmarker = await FaceLandmarker.createFromOptions(visionFiles, {
        ...options,
        baseOptions: { ...options.baseOptions, delegate: 'GPU' }
      });
    } catch (gpuError) {
      console.warn('GPU attention inference is unavailable; retrying with CPU:', gpuError);
      landmarker = await FaceLandmarker.createFromOptions(visionFiles, {
        ...options,
        baseOptions: { ...options.baseOptions, delegate: 'CPU' }
      });
    }
    cameraTrack.attach(video);
    await video.play();
    firstFrameTimer = window.setTimeout(
      () => rejectFirstFrame(new Error('No camera frames reached the on-device attention tracker.')),
      12000
    );
    frameRequest = requestAnimationFrame(renderLoop);
    await firstFrame;
    status('Attention analysis is active. Only engagement metrics are sent to the teacher dashboard.');
    return cleanup;
  } catch (error) {
    cleanup();
    throw error;
  }
}
