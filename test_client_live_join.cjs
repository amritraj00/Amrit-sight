const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('client_dashboard.html', 'utf8');
const inlineScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0]?.[1];
assert.ok(inlineScript, 'client dashboard inline script should exist');

const match = inlineScript.match(/function canJoinMeeting\(meeting\) \{[\s\S]*?\n    \}/);
assert.ok(match, 'canJoinMeeting should exist');

const context = vm.createContext({});
vm.runInContext(`${match[0]}\nthis.canJoinMeeting = canJoinMeeting;`, context);

assert.equal(context.canJoinMeeting({
  status: 'active',
  scheduled_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
}), true, 'an active meeting should be joinable before its scheduled start');
assert.equal(context.canJoinMeeting({
  status: 'scheduled',
  scheduled_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
}), false, 'a future scheduled meeting should not be joinable before it is live');
assert.equal(context.canJoinMeeting({ status: 'ended' }), false);

const elapsedAgeMatch = inlineScript.match(/function formatElapsedAge\(seconds\) \{[\s\S]*?\n    \}/);
assert.ok(elapsedAgeMatch, 'formatElapsedAge should exist');
vm.runInContext(`${elapsedAgeMatch[0]}\nthis.formatElapsedAge = formatElapsedAge;`, context);
assert.equal(context.formatElapsedAge(59), '59 seconds ago');
assert.equal(context.formatElapsedAge(60), '1 minute ago');
assert.equal(context.formatElapsedAge(3000), '50 minutes ago');
assert.equal(context.formatElapsedAge(3599), '59 minutes ago');
assert.equal(context.formatElapsedAge(3600), '1 hour ago');
assert.equal(context.formatElapsedAge(7200), '2 hours ago');

assert.match(html, /class="class-room-layout"/, 'joined live class should retain its original video-and-chat layout');
assert.match(html, /Waiting for the teacher to turn on video\./, 'joined live class should retain its original waiting placeholder');
assert.match(html, /\.class-room-video \{[^}]*aspect-ratio:\s*16\s*\/\s*9/, 'client live video box should keep a 16:9 aspect ratio');
assert.match(html, /\.class-room-video #teacherVideo \{ position: absolute; inset: 0; \}/, 'teacher video should fill the fixed-ratio box');
assert.match(html, /<div class="user-controls">\s*<button class="theme-toggle"[^>]*data-theme-toggle[\s\S]*?<\/button>\s*<button class="btn btn-outline" onclick="logout\(\)">Sign out/, 'dark mode should appear before sign out');
assert.doesNotMatch(html, /theme-toggle-track|theme-toggle-thumb/, 'dark mode should not use a slider track');
assert.match(html, /id="classChatForm"/, 'joined live class should keep class chat available');
for (const controlId of ['studentCameraBtn', 'studentMicBtn', 'studentScreenShareBtn', 'studentHandBtn']) {
  const controlPosition = html.indexOf(`id="${controlId}"`);
  assert.ok(controlPosition > html.indexOf('class="live-control-footer"'), `${controlId} should be in the live-feed footer`);
  assert.ok(controlPosition < html.indexOf('<div class="card-title">Class Chat</div>'), `${controlId} should be grouped with the video feed`);
}
assert.match(inlineScript, /async function toggleStudentHand\(\)/, 'the hand button should notify the class');
assert.match(inlineScript, /Last sample \$\{formatElapsedAge\(ageSeconds\)\}/, 'tracking age should use readable time units');

console.log('ok client live-join eligibility, readable age labels, and live-feed controls');
