"""
Attention engine (CV) - Semester I
Owner: Amrit Raj

Turns a webcam frame into a few numbers:
  EAR, blink, PERCLOS, head pose (yaw/pitch/roll), gaze ratio, on_screen flag.

Only these numbers leave this module. Video frames are never stored or sent.
"""
from __future__ import annotations

import json
import time
from collections import deque
from dataclasses import dataclass, asdict

import cv2
import numpy as np

# ---------------------------------------------------------------------------
# MediaPipe Face Mesh landmark ids (refine_landmarks=True gives the iris points)
# ---------------------------------------------------------------------------
R_EYE = [33, 160, 158, 133, 153, 144]    # corner, top, top, corner, bottom, bottom
L_EYE = [362, 385, 387, 263, 373, 380]
R_IRIS, L_IRIS = 468, 473                 # iris centres
R_LID = (159, 145)                        # top lid, bottom lid (middle of eye)
L_LID = (386, 374)
POSE_IDS = [1, 152, 33, 263, 61, 291]     # nose, chin, eye corners, mouth corners

# Generic 3D face (rough mm). Camera frame: x right, y down, z away from camera.
MODEL_3D = np.array([
    [0.0, 0.0, 0.0],          # nose tip
    [0.0, 330.0, 65.0],       # chin
    [-225.0, -170.0, 135.0],  # eye corner (image left)
    [225.0, -170.0, 135.0],   # eye corner (image right)
    [-150.0, 150.0, 125.0],   # mouth corner (image left)
    [150.0, 150.0, 125.0],    # mouth corner (image right)
], dtype=np.float64)

FEATURE_KEYS = [
    "ts", "face_found", "face_count", "ear", "eyes_closed", "closed_s", "blink", "blink_rate",
    "perclos", "head_dir", "eye_dir", "yaw", "pitch", "roll", "gaze_x", "gaze_y",
    "on_screen", "calibrated",
]

# Direction words are from the PERSON's own point of view (their left = LEFT).
YAW_RIGHT_SIGN = 1      # +1 if a positive yaw means the person turned to their own right
PITCH_UP_SIGN = -1      # +1 if a positive pitch means the head tilted up


# ---------------------------------------------------------------------------
# Maths helpers
# ---------------------------------------------------------------------------
def eye_aspect_ratio(p: np.ndarray) -> float:
    """p is 6 points: corner, top, top, corner, bottom, bottom."""
    v1 = np.linalg.norm(p[1] - p[5])
    v2 = np.linalg.norm(p[2] - p[4])
    h = np.linalg.norm(p[0] - p[3])
    return float((v1 + v2) / (2.0 * h + 1e-9))


def _ratio(point: np.ndarray, a: np.ndarray, b: np.ndarray) -> float:
    """Where `point` sits on the line a -> b. 0 = at a, 1 = at b."""
    v = b - a
    return float(np.dot(point - a, v) / (np.dot(v, v) + 1e-9))


def gaze_ratio(pts: np.ndarray) -> tuple[float, float]:
    """
    Iris position inside the eye, averaged over both eyes.
    gaze_x: 0 = iris at image-left corner, 1 = image-right corner, ~0.5 = centre.
    gaze_y: 0 = iris at top lid, 1 = bottom lid. (Noisier than x.)
    """
    gx = np.mean([
        _ratio(pts[R_IRIS], pts[33], pts[133]),
        _ratio(pts[L_IRIS], pts[362], pts[263]),
    ])
    gy = np.mean([
        _ratio(pts[R_IRIS], pts[R_LID[0]], pts[R_LID[1]]),
        _ratio(pts[L_IRIS], pts[L_LID[0]], pts[L_LID[1]]),
    ])
    return float(gx), float(gy)


def _solve_pose(pts: np.ndarray, w: int, h: int, guess=None):
    """Returns (yaw, pitch, roll, rvec, tvec) or None. `guess` = (rvec, tvec) of the last good frame."""
    img = pts[POSE_IDS].astype(np.float64)
    f = float(w)
    cam = np.array([[f, 0, w / 2.0], [0, f, h / 2.0], [0, 0, 1]], dtype=np.float64)
    dist = np.zeros((4, 1))

    def attempt(use_guess):
        if use_guess:
            ok, rvec, tvec = cv2.solvePnP(MODEL_3D, img, cam, dist, guess[0].copy(), guess[1].copy(),
                                          True, cv2.SOLVEPNP_ITERATIVE)
        else:
            ok, rvec, tvec = cv2.solvePnP(MODEL_3D, img, cam, dist, flags=cv2.SOLVEPNP_ITERATIVE)
        if not ok:
            return None
        R, _ = cv2.Rodrigues(rvec)
        pitch = float(np.degrees(np.arctan2(R[2, 1], R[2, 2])))
        yaw = float(np.degrees(np.arctan2(-R[2, 0], np.hypot(R[0, 0], R[1, 0]))))
        roll = float(np.degrees(np.arctan2(R[1, 0], R[0, 0])))
        if tvec[2, 0] <= 0 or abs(pitch) > 80 or abs(roll) > 80:   # impossible pose = solver flipped
            return None
        return yaw, pitch, roll, rvec, tvec

    res = attempt(True) if guess is not None else None
    return res if res is not None else attempt(False)


def head_pose(pts: np.ndarray, w: int, h: int):
    """Returns (yaw, pitch, roll) in degrees using solvePnP, or None."""
    r = _solve_pose(pts, w, h)
    return None if r is None else r[:3]


# ---------------------------------------------------------------------------
# Calibration data
# ---------------------------------------------------------------------------
@dataclass
class Calibration:
    ear_open: float = 0.30
    yaw0: float = 0.0
    pitch0: float = 0.0
    gx0: float = 0.5
    gy0: float = 0.5
    yaw_range: tuple = (-25.0, 25.0)
    pitch_range: tuple = (-20.0, 20.0)
    gx_range: tuple = (0.30, 0.70)
    gy_range: tuple = (0.25, 0.75)
    calibrated: bool = False

    def save(self, path: str) -> None:
        with open(path, "w") as f:
            json.dump(asdict(self), f, indent=2)

    @staticmethod
    def load(path: str) -> "Calibration":
        with open(path) as f:
            d = json.load(f)
        for k in ("yaw_range", "pitch_range", "gx_range", "gy_range"):
            d[k] = tuple(d[k])
        return Calibration(**d)


class Calibrator:
    """
    ~10 second routine: look at centre, left, right, top, bottom of the screen.
    Call start(ts), then add(feature_dict, ts) every frame, then finish().
    """
    STAGES = [
        ("center", "Look at the CENTRE of the screen"),
        ("left", "Look at the LEFT edge"),
        ("right", "Look at the RIGHT edge"),
        ("top", "Look at the TOP edge"),
        ("bottom", "Look at the BOTTOM edge"),
    ]

    def __init__(self, seconds_per_stage: float = 2.0, settle_s: float = 0.6):
        self.sps = seconds_per_stage
        self.settle = settle_s
        self.t0 = None
        self.samples = {name: [] for name, _ in self.STAGES}

    def start(self, ts: float) -> None:
        self.t0 = ts

    def status(self, ts: float):
        """Returns (stage_name, instruction_text, done)."""
        idx = int((ts - self.t0) / self.sps)
        if idx >= len(self.STAGES):
            return None, "", True
        name, text = self.STAGES[idx]
        return name, text, False

    def add(self, feat: dict, ts: float) -> None:
        name, _, done = self.status(ts)
        if done or not feat.get("face_found") or feat.get("ear") is None:
            return
        into_stage = (ts - self.t0) % self.sps
        if into_stage < self.settle:      # eyes are still moving to the target
            return
        self.samples[name].append(
            (feat["ear"], feat["yaw"], feat["pitch"], feat["gaze_x"], feat["gaze_y"]))

    def finish(self) -> Calibration:
        centre = np.array(self.samples["center"])
        allv = np.array([s for v in self.samples.values() for s in v])
        if len(centre) < 10 or len(allv) < 40:
            raise ValueError("Not enough face frames. Sit in front of the camera and retry.")
        ear_all = allv[:, 0]
        med = np.median(ear_all)
        open_ears = ear_all[ear_all > 0.8 * med]       # drop blinks
        pr = lambda col: (float(np.percentile(allv[:, col], 2)),
                          float(np.percentile(allv[:, col], 98)))
        return Calibration(
            ear_open=float(np.median(open_ears)),
            yaw0=float(np.median(centre[:, 1])),
            pitch0=float(np.median(centre[:, 2])),
            gx0=float(np.median(centre[:, 3])),
            gy0=float(np.median(centre[:, 4])),
            yaw_range=pr(1), pitch_range=pr(2), gx_range=pr(3), gy_range=pr(4),
            calibrated=True,
        )


# ---------------------------------------------------------------------------
# Main engine
# ---------------------------------------------------------------------------
class AttentionEngine:
    def __init__(self, calibration: Calibration | None = None, window_s: float = 60.0,
                 closed_ratio: float = 0.6, blink_min_s: float = 0.04,
                 blink_max_s: float = 0.5, yaw_margin: float = 10.0,
                 pitch_margin: float = 10.0, gaze_margin: float = 0.08,
                 perclos_min_s: float = 5.0, head_turn_deg: float = 12.0,
                 head_tilt_deg: float = 10.0, use_mediapipe: bool = True):
        """
        closed_ratio: eye counts as closed when EAR < closed_ratio * ear_open.
                      0.6 is a practical webcam value. The strict PERCLOS "P80"
                      definition would be 0.2. Tune this and report what you used.
        """
        self.calibration = calibration or Calibration()
        self.window_s = window_s
        self.closed_ratio = closed_ratio
        self.blink_min_s, self.blink_max_s = blink_min_s, blink_max_s
        self.yaw_margin, self.pitch_margin, self.gaze_margin = yaw_margin, pitch_margin, gaze_margin
        self.perclos_min_s = perclos_min_s          # PERCLOS is 0 until this much history exists
        self.head_turn_deg, self.head_tilt_deg = head_turn_deg, head_tilt_deg
        self._pose_guess = None

        self._hist = deque()          # (ts, closed)
        self._blinks = deque()        # blink timestamps
        self._t_start = None
        self._close_start = None
        self._last_gaze_ok = True
        self.last_pts = None          # last landmarks, for drawing

        self._landmarker = None
        if use_mediapipe:
            import os
            import mediapipe as mp
            from mediapipe.tasks.python import BaseOptions
            from mediapipe.tasks.python.vision import (
                FaceLandmarker, FaceLandmarkerOptions, RunningMode,
            )
            # Locate the .task model file next to this script
            model_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "face_landmarker.task")
            if not os.path.isfile(model_path):
                raise FileNotFoundError(
                    f"MediaPipe model not found at {model_path}\n"
                    "Download it with:\n"
                    "  Invoke-WebRequest -Uri 'https://storage.googleapis.com/mediapipe-models/"
                    "face_landmarker/face_landmarker/float16/latest/face_landmarker.task' "
                    "-OutFile face_landmarker.task"
                )
            opts = FaceLandmarkerOptions(
                base_options=BaseOptions(model_asset_path=model_path),
                running_mode=RunningMode.IMAGE,
                num_faces=2,
                output_face_blendshapes=False,
                output_facial_transformation_matrixes=False,
                min_face_detection_confidence=0.5,
                min_face_presence_confidence=0.5,
                min_tracking_confidence=0.5,
            )
            self._landmarker = FaceLandmarker.create_from_options(opts)

    # -- public ------------------------------------------------------------
    def process(self, frame_bgr: np.ndarray, ts: float | None = None) -> dict:
        import mediapipe as mp
        ts = time.time() if ts is None else ts
        h, w = frame_bgr.shape[:2]

        # Convert BGR → RGB and wrap in a MediaPipe Image
        rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
        result = self._landmarker.detect(mp_image)

        if not result.face_landmarks:
            return self.process_landmarks(None, w, h, ts)

        # Convert normalised landmarks to pixel coordinates (N, 2) arrays
        faces = []
        for face_lms in result.face_landmarks:
            pts = np.array([[lm.x * w, lm.y * h] for lm in face_lms], dtype=np.float64)
            faces.append(pts)

        # Follow the biggest (closest) face = the student
        pts = max(faces, key=lambda a: np.ptp(a[:, 0]) * np.ptp(a[:, 1]))
        return self.process_landmarks(pts, w, h, ts, face_count=len(faces))

    def process_landmarks(self, pts, w: int, h: int, ts: float, face_count: int | None = None) -> dict:
        """Same as process() but takes pixel landmarks (N,2). Used by tests."""
        if self._t_start is None:
            self._t_start = ts
        self.last_pts = pts
        c = self.calibration
        if face_count is None:
            face_count = 0 if pts is None else 1

        if pts is None:
            self._close_start = None
            return self._out(ts, face_found=False, face_count=face_count)

        ear = 0.5 * (eye_aspect_ratio(pts[R_EYE]) + eye_aspect_ratio(pts[L_EYE]))
        closed = ear < self.closed_ratio * c.ear_open

        # blink state machine
        blink = False
        closed_s = 0.0
        if closed:
            if self._close_start is None:
                self._close_start = ts
            closed_s = ts - self._close_start
        elif self._close_start is not None:
            dur = ts - self._close_start
            if self.blink_min_s <= dur <= self.blink_max_s:
                blink = True
                self._blinks.append(ts)
            self._close_start = None

        # PERCLOS history
        self._hist.append((ts, closed))
        while self._hist and ts - self._hist[0][0] > self.window_s:
            self._hist.popleft()
        while self._blinks and ts - self._blinks[0] > self.window_s:
            self._blinks.popleft()

        # head pose + gaze
        sol = _solve_pose(pts, w, h, self._pose_guess)
        if sol is not None:
            self._pose_guess = (sol[3], sol[4])
        pose = sol[:3] if sol else None
        yaw, pitch, roll = pose if pose else (None, None, None)
        gx, gy = gaze_ratio(pts)

        # on-screen decision
        head_ok = pose is not None and (
            c.yaw_range[0] - self.yaw_margin <= yaw <= c.yaw_range[1] + self.yaw_margin and
            c.pitch_range[0] - self.pitch_margin <= pitch <= c.pitch_range[1] + self.pitch_margin)
        if not closed:   # iris is not reliable while the eye is shut, so hold last value
            self._last_gaze_ok = (
                c.gx_range[0] - self.gaze_margin <= gx <= c.gx_range[1] + self.gaze_margin and
                c.gy_range[0] - self.gaze_margin <= gy <= c.gy_range[1] + self.gaze_margin)
        on_screen = bool(head_ok and self._last_gaze_ok)

        head_dir = self._head_dir(yaw, pitch) if pose else None
        eye_dir = "closed" if closed else self._eye_dir(gx, gy)

        return self._out(ts, face_found=True, face_count=face_count, head_dir=head_dir, eye_dir=eye_dir, ear=ear, eyes_closed=closed, closed_s=closed_s,
                         blink=blink, yaw=yaw, pitch=pitch, roll=roll,
                         gaze_x=gx, gaze_y=gy, on_screen=on_screen)

    # -- internals ---------------------------------------------------------
    def _head_dir(self, yaw: float, pitch: float) -> str:
        c = self.calibration
        dy, dp = yaw - c.yaw0, pitch - c.pitch0
        ny, nz = abs(dy) / self.head_turn_deg, abs(dp) / self.head_tilt_deg
        if max(ny, nz) < 1.0:
            return "center"
        if ny >= nz:
            return "right" if dy * YAW_RIGHT_SIGN > 0 else "left"
        return "up" if dp * PITCH_UP_SIGN > 0 else "down"

    def _eye_dir(self, gx: float, gy: float) -> str:
        # iris moving to the image-right = the person looking to THEIR left (camera is not mirrored)
        c = self.calibration
        tx = max(0.04, 0.25 * (c.gx_range[1] - c.gx_range[0]))
        ty = max(0.04, 0.25 * (c.gy_range[1] - c.gy_range[0]))
        dx, dy = gx - c.gx0, gy - c.gy0
        nx, ny = abs(dx) / tx, abs(dy) / ty
        if max(nx, ny) < 1.0:
            return "center"
        if nx >= ny:
            return "left" if dx > 0 else "right"
        return "down" if dy > 0 else "up"

    def _perclos(self) -> float:
        h = list(self._hist)
        if len(h) < 2 or h[-1][0] - h[0][0] < self.perclos_min_s:
            return 0.0                       # not enough history yet, would be noisy
        tot = cl = 0.0
        for (t0, c0), (t1, _) in zip(h, h[1:]):
            dt = min(t1 - t0, 0.5)       # ignore long gaps (face lost)
            tot += dt
            if c0:
                cl += dt
        return cl / tot if tot > 0 else 0.0

    def _blink_rate(self, ts: float) -> float:
        span = max(10.0, min(self.window_s, ts - self._t_start))
        return len(self._blinks) * 60.0 / span

    def _out(self, ts, face_found, face_count=0, head_dir=None, eye_dir=None, ear=None, eyes_closed=False, closed_s=0.0, blink=False,
             yaw=None, pitch=None, roll=None, gaze_x=None, gaze_y=None, on_screen=False) -> dict:
        r = lambda v, n=4: None if v is None else round(float(v), n)
        return {
            "ts": round(ts, 3), "face_found": face_found, "face_count": int(face_count), "ear": r(ear),
            "eyes_closed": bool(eyes_closed), "closed_s": r(closed_s, 3), "blink": bool(blink),
            "blink_rate": r(self._blink_rate(ts), 2), "perclos": r(self._perclos()),
            "head_dir": head_dir, "eye_dir": eye_dir,
            "yaw": r(yaw, 2), "pitch": r(pitch, 2), "roll": r(roll, 2),
            "gaze_x": r(gaze_x), "gaze_y": r(gaze_y),
            "on_screen": bool(on_screen), "calibrated": self.calibration.calibrated,
        }


# ---------------------------------------------------------------------------
# 1 record per second - this is what goes to the backend (numbers only)
# ---------------------------------------------------------------------------
def baseline_score(on_screen_frac: float, perclos: float, closed_s: float) -> int:
    """
    Simple rule-based attention score, 0 to 100. A BASELINE only:
    Avanish's model is meant to replace it. Looking at the screen gives a high score,
    drowsiness (high PERCLOS, long eye closure) pulls it down.
    """
    score = on_screen_frac * (1.0 - min(0.5, 2.5 * (perclos or 0.0)))
    if (closed_s or 0.0) >= 1.0:
        score *= 0.3
    return int(round(100 * max(0.0, min(1.0, score))))


def send_record(url: str, record: dict, student: str = "") -> None:
    """Send one 1-second record (numbers and direction words only) without blocking the video loop."""
    import threading
    import urllib.request

    def _go():
        try:
            body = json.dumps({"student": student, "record": record}).encode()
            req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
            urllib.request.urlopen(req, timeout=1.5).read()
        except Exception:
            pass          # server not running: keep working, the files are still saved

    threading.Thread(target=_go, daemon=True).start()


class SecondAggregator:
    def __init__(self, period: float = 1.0):
        self.period = period
        self._buf, self._t0 = [], None

    def add(self, f: dict):
        if self._t0 is None:
            self._t0 = f["ts"]
        self._buf.append(f)
        if f["ts"] - self._t0 >= self.period:
            out = self._summary()
            self._buf, self._t0 = [], f["ts"]
            return out
        return None

    def _summary(self) -> dict:
        b = self._buf
        found = [x for x in b if x["face_found"]]

        def mean(k):
            v = [x[k] for x in found if x[k] is not None]
            return round(float(np.mean(v)), 4) if v else None

        ears = [x["ear"] for x in found if x["ear"] is not None]

        def common(k):
            v = [x[k] for x in found if x[k] is not None]
            return max(set(v), key=v.count) if v else None

        on_frac = round(sum(1 for x in b if x["on_screen"]) / len(b), 3)
        return {
            "ts": round(b[-1]["ts"], 2),
            "attention_score": baseline_score(on_frac, b[-1]["perclos"], b[-1]["closed_s"]),
            "face_found_frac": round(len(found) / len(b), 3),
            "max_faces": max(x["face_count"] for x in b),
            "head_dir": common("head_dir"), "eye_dir": common("eye_dir"),
            "ear_mean": mean("ear"),
            "ear_min": round(min(ears), 4) if ears else None,
            "perclos": b[-1]["perclos"],
            "blinks": int(sum(x["blink"] for x in b)),
            "blink_rate": b[-1]["blink_rate"],
            "closed_s": b[-1]["closed_s"],
            "yaw": mean("yaw"), "pitch": mean("pitch"),
            "gaze_x": mean("gaze_x"), "gaze_y": mean("gaze_y"),
            "on_screen_frac": on_frac,
            "calibrated": b[-1]["calibrated"],
        }
