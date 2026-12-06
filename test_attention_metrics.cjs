const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('attention_metrics.js', 'utf8');
const context = { window: {} };
vm.runInNewContext(source, context);
const metrics = context.window.ClassSightAttentionMetrics;
const landmarks = Array.from({ length: 474 }, () => ({ x: 0, y: 0 }));
const set = (index, x, y) => { landmarks[index] = { x, y }; };

set(33, 0.25, 0.4);
set(160, 0.3, 0.35);
set(158, 0.4, 0.35);
set(159, 0.35, 0.35);
set(133, 0.45, 0.4);
set(153, 0.4, 0.45);
set(144, 0.3, 0.45);
set(145, 0.35, 0.45);
set(362, 0.55, 0.4);
set(386, 0.65, 0.35);
set(385, 0.6, 0.35);
set(387, 0.7, 0.35);
set(263, 0.75, 0.4);
set(373, 0.7, 0.45);
set(374, 0.65, 0.45);
set(380, 0.6, 0.45);
set(468, 0.35, 0.4);
set(473, 0.65, 0.4);
set(1, 0.5, 0.55);
set(61, 0.3, 0.7);
set(291, 0.7, 0.7);

assert.ok(Math.abs(metrics.averageEyeAspectRatio(landmarks) - 0.5) < 1e-9);
const gaze = metrics.gazeRatio(landmarks);
assert.ok(Math.abs(gaze.x - 0.5) < 1e-9);
assert.ok(Math.abs(gaze.y - 0.5) < 1e-9);
assert.equal(metrics.eyeDirection(0.5, 0.5), 'center');
assert.equal(metrics.eyeDirection(0.9, 0.5), 'left');
assert.equal(metrics.headDirection(landmarks), 'center');

set(1, 0.7, 0.55);
assert.equal(metrics.headDirection(landmarks), 'right');
set(1, 0.5, 0.61);
assert.equal(metrics.headDirection(landmarks), 'down');

assert.equal(metrics.baselineScore(1, 0, 0), 100);
assert.equal(metrics.baselineScore(1, 0.2, 0), 50);
assert.equal(metrics.baselineScore(1, 0, 1), 30);

console.log('ok browser attention metrics');
