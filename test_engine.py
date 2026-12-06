"""Tests with synthetic landmarks (no webcam, no mediapipe needed).  python test_engine.py"""
import numpy as np

from engine import (baseline_score, AttentionEngine, Calibration, Calibrator, SecondAggregator, MODEL_3D,
                    POSE_IDS, R_EYE, L_EYE, R_IRIS, L_IRIS, eye_aspect_ratio, head_pose)

W, H = 640, 480


def rot_y(deg):
    a = np.radians(deg)
    return np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]])


def rot_x(deg):
    a = np.radians(deg)
    return np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])


def make_face(yaw=0.0, pitch=0.0, eye_open=1.0, iris_dx=0.0):
    pts = np.zeros((478, 2))
    P = (MODEL_3D @ (rot_y(yaw) @ rot_x(pitch)).T) + np.array([0, 0, 600.0])
    proj = P[:, :2] / P[:, 2:3] * W + np.array([W / 2, H / 2])
    for i, idx in enumerate(POSE_IDS):
        pts[idx] = proj[i]
    hh = 4.5 * eye_open
    for corner_a, corner_b, ids, iris, lids in [
        (33, 133, (160, 158, 153, 144), R_IRIS, (159, 145)),
        (263, 362, (385, 387, 373, 380), L_IRIS, (386, 374)),
    ]:
        a = pts[corner_a].copy()
        sign = 1 if corner_a == 33 else -1
        pts[corner_b] = a + [sign * 30, 0]
        c = a + [sign * 15, 0]
        if corner_a == 33:
            xs = [a[0] + 10, a[0] + 20, a[0] + 20, a[0] + 10]
        else:
            xs = [pts[362][0] + 10, pts[362][0] + 20, pts[362][0] + 20, pts[362][0] + 10]
        tops = ids[:2]; bots = ids[2:]
        for t, x in zip(tops, xs[:2]):
            pts[t] = [x, c[1] - hh]
        for b_, x in zip(bots, xs[2:]):
            pts[b_] = [x, c[1] + hh]
        pts[iris] = c + [iris_dx, 0]
        pts[lids[0]] = c - [0, hh]
        pts[lids[1]] = c + [0, hh]
    return pts


def test_ear():
    p = make_face(eye_open=1.0)
    assert abs(eye_aspect_ratio(p[R_EYE]) - 0.30) < 0.01, eye_aspect_ratio(p[R_EYE])
    assert abs(eye_aspect_ratio(p[L_EYE]) - 0.30) < 0.01, eye_aspect_ratio(p[L_EYE])
    p = make_face(eye_open=0.1)
    assert eye_aspect_ratio(p[R_EYE]) < 0.05


def test_head_pose():
    for yaw in (-30, -15, 0, 15, 30):
        y, p, r = head_pose(make_face(yaw=yaw), W, H)
        assert abs(abs(y) - abs(yaw)) < 2.0, (yaw, y)
        assert abs(p) < 3 and abs(r) < 3, (p, r)
    y1 = head_pose(make_face(yaw=20), W, H)[0]
    y2 = head_pose(make_face(yaw=-20), W, H)[0]
    assert y1 * y2 < 0                      # opposite directions give opposite signs
    for pitch in (-15, 15):
        y, p, r = head_pose(make_face(pitch=pitch), W, H)
        assert abs(abs(p) - abs(pitch)) < 2.0, (pitch, p)


def run(engine, face, seconds, t, fps=30):
    out = None
    for _ in range(int(seconds * fps)):
        out = engine.process_landmarks(face, W, H, t)
        t += 1.0 / fps
    return out, t


def test_blink_and_perclos():
    e = AttentionEngine(use_mediapipe=False)
    t = 0.0
    out, t = run(e, make_face(), 10, t)
    assert not out["eyes_closed"] and out["perclos"] == 0.0 and out["on_screen"]
    # one quick blink (0.2 s)
    blinks = 0
    for _ in range(6):
        e.process_landmarks(make_face(eye_open=0.05), W, H, t); t += 1 / 30
    o = e.process_landmarks(make_face(), W, H, t); t += 1 / 30
    blinks += o["blink"]
    assert blinks == 1
    # long closure 3 s -> not a blink, closed_s grows, perclos rises
    out, t = run(e, make_face(eye_open=0.05), 3, t)
    assert out["eyes_closed"] and out["closed_s"] > 2.5
    assert 0.15 < out["perclos"] < 0.35, out["perclos"]
    o = e.process_landmarks(make_face(), W, H, t)
    assert not o["blink"]


def test_on_screen():
    e = AttentionEngine(use_mediapipe=False)
    out, _ = run(e, make_face(yaw=0), 1, 0.0)
    assert out["on_screen"]
    out, _ = run(e, make_face(yaw=45), 1, 2.0)
    assert not out["on_screen"]
    out, _ = run(e, make_face(iris_dx=10), 1, 4.0)   # eyes far to one side
    assert not out["on_screen"]


def test_no_face():
    e = AttentionEngine(use_mediapipe=False)
    o = e.process_landmarks(None, W, H, 0.0)
    assert o["face_found"] is False and o["ear"] is None and o["on_screen"] is False


def test_calibration_and_payload():
    e = AttentionEngine(use_mediapipe=False)
    cal = Calibrator()
    cal.start(0.0)
    t = 0.0
    dx = {"center": 0, "left": -3, "right": 3, "top": 0, "bottom": 0}
    while True:
        name, _, done = cal.status(t)
        if done:
            break
        f = e.process_landmarks(make_face(iris_dx=dx[name]), W, H, t)
        cal.add(f, t)
        t += 1 / 30
    c = cal.finish()
    assert c.calibrated and abs(c.ear_open - 0.30) < 0.02
    c.save("cal_test.json")
    assert Calibration.load("cal_test.json").ear_open == c.ear_open
    e2 = AttentionEngine(calibration=c, use_mediapipe=False)
    agg = SecondAggregator()
    got = []
    t = 0.0
    for _ in range(90):
        r = agg.add(e2.process_landmarks(make_face(), W, H, t)); t += 1 / 30
        if r: got.append(r)
    assert len(got) >= 2 and got[0]["on_screen_frac"] == 1.0 and got[0]["calibrated"]


def test_direction_words():
    e = AttentionEngine(use_mediapipe=False)
    d = lambda **k: e.process_landmarks(make_face(**k), W, H, 0.0)
    assert d()["head_dir"] == "center" and d()["eye_dir"] == "center"
    assert d(yaw=25)["head_dir"] == "right" and d(yaw=-25)["head_dir"] == "left"
    assert d(pitch=20)["head_dir"] == "down" and d(pitch=-20)["head_dir"] == "up"
    assert d(iris_dx=6)["eye_dir"] == "left" and d(iris_dx=-6)["eye_dir"] == "right"
    assert d(eye_open=0.05)["eye_dir"] == "closed"
    assert d()["face_count"] == 1 and e.process_landmarks(None, W, H, 1.0)["face_count"] == 0
    assert e.process_landmarks(make_face(), W, H, 2.0, face_count=2)["face_count"] == 2


def test_perclos_warmup_and_no_flip():
    e = AttentionEngine(use_mediapipe=False)
    t = 0.0
    for _ in range(3):                       # 3 closed frames at the very start
        o = e.process_landmarks(make_face(eye_open=0.05), W, H, t); t += 1 / 30
    assert o["perclos"] == 0.0               # too little history, so it stays 0
    for yaw in range(-40, 41, 4):            # sweep the head: roll must never jump to +-180
        o = e.process_landmarks(make_face(yaw=yaw), W, H, t); t += 1 / 30
        assert abs(o["roll"]) < 10 and abs(o["pitch"]) < 10, o


def test_baseline_score():
    assert baseline_score(1.0, 0.0, 0.0) == 100
    assert baseline_score(0.0, 0.0, 0.0) == 0
    assert baseline_score(1.0, 0.1, 0.0) == 75          # some drowsiness
    assert baseline_score(1.0, 0.0, 2.0) == 30          # eyes shut for 2 s
    e = AttentionEngine(use_mediapipe=False)
    agg, t, last = SecondAggregator(), 0.0, None
    for _ in range(90):
        r = agg.add(e.process_landmarks(make_face(), W, H, t)); t += 1 / 30
        last = r or last
    assert last["attention_score"] == 100


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
