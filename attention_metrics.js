(function(root) {
  const RIGHT_EYE = [33, 160, 158, 133, 153, 144];
  const LEFT_EYE = [362, 385, 387, 263, 373, 380];

  function point(landmarks, index) {
    const value = landmarks[index];
    return value && Number.isFinite(value.x) && Number.isFinite(value.y) ? value : null;
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function eyeAspectRatio(landmarks, indices) {
    const values = indices.map(index => point(landmarks, index));
    if (values.some(value => !value)) return null;
    const width = distance(values[0], values[3]);
    if (width <= 1e-8) return null;
    return (distance(values[1], values[5]) + distance(values[2], values[4])) / (2 * width);
  }

  function averageEyeAspectRatio(landmarks) {
    const right = eyeAspectRatio(landmarks, RIGHT_EYE);
    const left = eyeAspectRatio(landmarks, LEFT_EYE);
    return right === null || left === null ? null : (right + left) / 2;
  }

  function lineRatio(value, start, end) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared <= 1e-8) return null;
    return ((value.x - start.x) * dx + (value.y - start.y) * dy) / lengthSquared;
  }

  function gazeRatio(landmarks) {
    const rightIris = point(landmarks, 468);
    const leftIris = point(landmarks, 473);
    const rightX = [point(landmarks, 33), point(landmarks, 133)];
    const leftX = [point(landmarks, 362), point(landmarks, 263)];
    const rightY = [point(landmarks, 159), point(landmarks, 145)];
    const leftY = [point(landmarks, 386), point(landmarks, 374)];
    if (!rightIris || !leftIris || [...rightX, ...leftX, ...rightY, ...leftY].some(value => !value)) {
      return null;
    }

    const ratios = [
      lineRatio(rightIris, rightX[0], rightX[1]),
      lineRatio(leftIris, leftX[0], leftX[1]),
      lineRatio(rightIris, rightY[0], rightY[1]),
      lineRatio(leftIris, leftY[0], leftY[1])
    ];
    if (ratios.some(value => value === null)) return null;
    return { x: (ratios[0] + ratios[1]) / 2, y: (ratios[2] + ratios[3]) / 2 };
  }

  function eyeDirection(gazeX, gazeY) {
    const dx = gazeX - 0.5;
    const dy = gazeY - 0.5;
    const horizontal = Math.abs(dx) / 0.1;
    const vertical = Math.abs(dy) / 0.125;
    if (Math.max(horizontal, vertical) < 1) return 'center';
    if (horizontal >= vertical) return dx > 0 ? 'left' : 'right';
    return dy > 0 ? 'down' : 'up';
  }

  function headDirection(landmarks) {
    const nose = point(landmarks, 1);
    const leftEye = point(landmarks, 33);
    const rightEye = point(landmarks, 263);
    const leftMouth = point(landmarks, 61);
    const rightMouth = point(landmarks, 291);
    if (!nose || !leftEye || !rightEye || !leftMouth || !rightMouth) return null;

    const eyeCenterX = (leftEye.x + rightEye.x) / 2;
    const eyeCenterY = (leftEye.y + rightEye.y) / 2;
    const eyeWidth = Math.abs(leftEye.x - rightEye.x);
    const mouthCenterY = (leftMouth.y + rightMouth.y) / 2;
    const faceHeight = mouthCenterY - eyeCenterY;
    if (eyeWidth <= 1e-8 || Math.abs(faceHeight) <= 1e-8) return null;

    const yaw = (nose.x - eyeCenterX) / eyeWidth;
    const pitch = (nose.y - eyeCenterY) / faceHeight;
    const horizontal = Math.abs(yaw) / 0.12;
    const vertical = Math.abs(pitch - 0.52) / 0.14;
    if (Math.max(horizontal, vertical) < 1) return 'center';
    if (horizontal >= vertical) return yaw > 0 ? 'right' : 'left';
    return pitch < 0.52 ? 'up' : 'down';
  }

  function baselineScore(onScreenFraction, perclos, closedSeconds) {
    let score = onScreenFraction * (1 - Math.min(0.5, 2.5 * (perclos || 0)));
    if ((closedSeconds || 0) >= 1) score *= 0.3;
    return Math.round(100 * Math.max(0, Math.min(1, score)));
  }

  root.ClassSightAttentionMetrics = Object.freeze({
    averageEyeAspectRatio,
    baselineScore,
    eyeDirection,
    gazeRatio,
    headDirection
  });
})(typeof window === 'undefined' ? globalThis : window);
