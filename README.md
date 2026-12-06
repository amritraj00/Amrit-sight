# Attention Engine (CV) - Semester I
Owner: Amrit Raj

Reads the webcam, finds the face, and outputs a few numbers per frame.
Student video stays on the device unless the student explicitly opts in to share it
in a live class. Only attention metrics are sent automatically. In a live class,
teacher audio/video is streamed through LiveKit; opted-in student media is restricted
to the teacher.

## Setup
Use Python 3.10 to 3.12 (MediaPipe does not support newer versions yet).

    pip install -r requirements.txt
    python test_engine.py     # checks the maths, no camera needed
    python demo.py            # live webcam demo

## Live Class Web App
The teacher-to-student audio/video room and two-way class chat use LiveKit. Run the
Node server (instead of `python -m http.server`) so it can issue authenticated room
tokens without exposing the LiveKit API secret in browser code.

    npm install
    Copy-Item .env.example .env

Edit `.env` and set `SUPABASE_URL` and `SUPABASE_ANON_KEY` from `supabase_client.js`,
plus the `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` from your LiveKit
project. Add an `OPENROUTER_API_KEY` to enable the student Concept Diagnostic Assistant.
The default model is `openai/gpt-4o-mini`; change `OPENROUTER_MODEL` if needed.
The student dashboard links to a dedicated Practice MCQs page, which uses this key to
generate 5, 10, or 15 AI-written questions for a selected class topic. Scheduled and
attended class titles are suggested as topics, and students can enter a more specific
lesson topic themselves. Each completed set shows a report card with the score, accuracy,
correct and incorrect totals, completion time, and answer explanations. The Concept
Diagnostic Assistant is available from a floating chat button on the student dashboard
and Practice MCQs page.
Student dashboards enable Join Live for scheduled meetings only after the scheduled
start time and when the instructor is connected to its LiveKit room. Old database rows
marked active after a room has ended are ignored; they are not automatically deleted.
Keep `.env` private and do not commit it. Then start the web app:

    npm start

Open `http://localhost:8080/login.html`. The teacher starts a meeting and explicitly
turns on camera/microphone; students can join the live meeting, opt in to share their
camera and microphone independently (shared only with the teacher), and use class chat
and the OpenRouter-powered Concept Diagnostic Assistant. Tutor questions are sent to OpenRouter
through the authenticated Node server; the API key is never sent to the browser. Students
should not include sensitive personal information in tutor prompts.
Camera-based Face Landmarker analysis starts only when the student turns on their camera;
it runs locally in the browser and sends one-second attention metrics to Supabase, not
video frames. If no face is detected continuously for two seconds while camera tracking
is active, the student sees a red, neutral reminder to move into camera view; the reminder
clears when face detection resumes or tracking stops. The student overview uses recorded
telemetry and shared scheduled classes rather than sample engagement or attendance values.
Its focus summaries, recent-class list, and weekly activity are derived from recorded
attention samples; “classes with data” is not a full-attendance count. Students can export
their loaded attention records as CSV.
In the admin dashboard, instructors can select a student to view a per-class graph of
estimated face-visible time and average attention, or download recorded samples as CSV,
including face visibility, timestamps, meeting, score, gaze and head direction, blink
count, EAR, and PERCLOS.
The Analytics page summarizes recorded attention telemetry and completed meetings from
the last 90 days. Attendance estimates use opt-in telemetry and may undercount students
who attended without sharing their camera; camera-off time and sessions without telemetry
cannot be measured. The per-student graph shows observed camera time, not proof of full
class attendance, and the dashboard does not fill missing records with sample values.
Scheduling a meeting from the admin dashboard or schedule page saves it to
`meeting_schedules.json` on the Node server. The student Upcoming Meetings list reads
from the same server and refreshes every 15 seconds, so schedules are shared across
browsers and devices that can access this app. This schedule flow does not require
Supabase scheduling columns or realtime subscriptions; the server must remain running
as a single instance with write access to its project directory.
The instructor Live Session selector lists upcoming schedules in a separate
`Scheduled meetings` group alongside the ad-hoc option. It does not treat persisted
active-status rows as proof that a class is currently live.
The Analytics page highlights the nearest upcoming class with its local day and start
time plus a direct start link; it refreshes every 15 seconds.
The administrator and student sidebars provide an icon-only light/dark mode switch,
with the appearance preference saved across dashboard pages.
The local JSON schedule API is an unauthenticated prototype; add server-side
authorization before exposing schedule creation or cancellation to untrusted users.
Meeting duration can be set to any whole number of minutes from 1 to 1440.
Gaze and engagement values are approximate estimates, not a diagnostic or exact measure.
The browser asks for camera/microphone or
screen-share permission when each user chooses to share. For remote students, forward
port 8080 over HTTPS. `migration_live_scheduling.sql` is available for projects that
still use Supabase to store schedule records; it is not required for the server-backed
schedule flow described above.

In the demo press `c` to calibrate (10 sec, follow the on-screen text), `p` to pause or resume, `q` to quit.
If the camera does not open, try `python demo.py --camera 1`.

## Files
- engine.py       all the logic (landmarks, EAR, blink, PERCLOS, head pose, gaze, calibration)
- demo.py         webcam demo, writes the CSV and 1-per-second JSONL
- test_engine.py  tests using fake landmarks
- calibration.json  created after you calibrate, loaded automatically next time

## How each part works
- Landmarks: MediaPipe Face Mesh, refine_landmarks=True (adds iris points).
- EAR: eye height / eye width from 6 points per eye, both eyes averaged.
- Blink: eyes closed for 0.04 to 0.5 sec. Longer than that is a long closure, not a blink.
- PERCLOS: share of the last 60 sec (time weighted) with eyes closed.
  Eye is "closed" when EAR < 0.6 x your open-eye EAR (closed_ratio, tune it).
  The strict P80 definition would be 0.2, so say in the report which one you used.
- Head pose: 6 landmarks + OpenCV solvePnP gives yaw, pitch, roll in degrees.
- Gaze: iris position between the eye corners. gaze_x 0 to 1 (0.5 = centre), gaze_y same.
  Rough on/off-screen signal only, not exact pixels.
- Calibration: look at centre, left, right, top, bottom. Saves your open-eye EAR,
  neutral head pose and the gaze and head ranges. on_screen uses these ranges plus a small margin.

## Direction words
The demo shows plain words instead of angles: Head = LEFT / RIGHT / UP / DOWN / CENTER,
Eyes = LEFT / RIGHT / UP / DOWN / CENTER / CLOSED. Left and right are the person's own left and right.
The demo window is mirrored like a selfie. The numbers (yaw, pitch, gaze) are still saved in the CSV for the model.
If left/right or up/down ever come out reversed, flip YAW_RIGHT_SIGN or PITCH_UP_SIGN at the top of engine.py.

## Two faces
The engine looks for up to 2 faces and follows the biggest (closest) one. face_count in the CSV shows when a second person was in the frame.

## Output (give this to Avanish and Akash)
Per frame (CSV): ts, face_found, face_count, ear, eyes_closed, closed_s, blink, blink_rate, perclos,
head_dir, eye_dir, yaw, pitch, roll, gaze_x, gaze_y, on_screen, calibrated

Per second (JSONL, this goes to the backend):
ts, face_found_frac, max_faces, head_dir, eye_dir, ear_mean, ear_min, perclos, blinks, blink_rate, closed_s,
yaw, pitch, gaze_x, gaze_y, on_screen_frac, calibrated

Missing values are null when no face is found.

## Known limits (good to write in the report)
- Spectacles, low light and cheap webcams reduce accuracy. That is Sem II robustness work.
- gaze_y is noisier than gaze_x because eyelids move the eye shape.
- Yaw sign (left or right) depends on camera convention. Only the size matters for on_screen.
- Thresholds are per person, so always calibrate first.

## Before you show mam
1. Run test_engine.py (should print "ok" 6 times).
2. Run demo.py, calibrate, then show: blink, close eyes 2 sec, turn head, look away.
3. Show the CSV and JSONL in the output folder.
