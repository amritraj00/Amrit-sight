"""
Run the attention engine for real (no window).
  python run_engine.py                    run until Ctrl+C
  python run_engine.py --calibrate        calibrate first (follow the text in this console)
  python run_engine.py --minutes 5        stop after 5 minutes
  python run_engine.py --post http://localhost:8000/attention   also send each record to the backend

Prints 1 line per second and saves:
  output/run_features_<time>.csv    every frame
  output/run_payload_<time>.jsonl   1 record per second (numbers only, no video)
"""
import argparse
import csv
import json
import os
import time

import cv2

from engine import (AttentionEngine, Calibration, Calibrator, SecondAggregator, FEATURE_KEYS,
                    send_record)
from supabase_sync import send_to_supabase


def open_camera(src):
    src = int(src) if str(src).isdigit() else src
    if isinstance(src, int) and os.name == "nt":
        return cv2.VideoCapture(src, cv2.CAP_DSHOW)
    return cv2.VideoCapture(src)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", default="0", help="camera number or video file")
    ap.add_argument("--out", default="output")
    ap.add_argument("--calib", default="calibration.json")
    ap.add_argument("--calibrate", action="store_true")
    ap.add_argument("--minutes", type=float, default=0, help="0 = run until Ctrl+C")
    ap.add_argument("--student", default="", help="student name as on the dashboard, e.g. \"Amrit Raj\"")
    ap.add_argument("--post", default="", help="URL to send each 1-second record "
                    "(default http://localhost:8000/api/telemetry when --student is given)")
    ap.add_argument("--supabase", action="store_true", help="stream telemetry records live to Supabase")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    if args.student and not args.post:
        args.post = "http://localhost:8000/api/telemetry"

    cal = Calibration.load(args.calib) if os.path.exists(args.calib) else None
    engine = AttentionEngine(calibration=cal)
    cap = open_camera(args.source)
    if not cap.isOpened():
        raise SystemExit("Cannot open the camera/video. Try --source 1")

    stamp = time.strftime("%Y%m%d_%H%M%S")
    csv_f = open(os.path.join(args.out, f"run_features_{stamp}.csv"), "w", newline="")
    writer = csv.DictWriter(csv_f, fieldnames=FEATURE_KEYS)
    writer.writeheader()
    jl = open(os.path.join(args.out, f"run_payload_{stamp}.jsonl"), "w")
    agg = SecondAggregator()

    calibrator, last_stage = None, None
    if args.calibrate:
        calibrator = Calibrator()
        calibrator.start(time.time())
        print("Calibration starts. Keep your face in front of the camera.")

    t_start = time.time()
    n_frames = 0
    print("Running. Press Ctrl+C to stop.")
    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                print("Camera/video ended.")
                break
            ts = time.time()
            f = engine.process(frame, ts)
            n_frames += 1
            writer.writerow({k: f[k] for k in FEATURE_KEYS})

            if calibrator is not None:
                name, text, done = calibrator.status(ts)
                if done:
                    try:
                        engine.calibration = calibrator.finish()
                        engine.calibration.save(args.calib)
                        print("Calibration saved to", args.calib)
                    except ValueError as e:
                        print("Calibration failed:", e)
                    calibrator = None
                else:
                    if name != last_stage:
                        print(">>", text)
                        last_stage = name
                    calibrator.add(f, ts)

            p = agg.add(f)
            if p:
                jl.write(json.dumps(p) + "\n")
                jl.flush()
                if args.post:
                    send_record(args.post, p, args.student)
                if args.supabase:
                    send_to_supabase(p, args.student or "Akash Kumar")
                state = "ON " if p["on_screen_frac"] >= 0.5 else "OFF"
                print(f"{time.strftime('%H:%M:%S')} {state} screen | head {p['head_dir']} | "
                      f"eyes {p['eye_dir']} | blinks/min {p['blink_rate']} | "
                      f"eyes closed {(p['perclos'] or 0) * 100:.0f}% | score {p['attention_score']} | faces {p['max_faces']}")

            if args.minutes and ts - t_start >= args.minutes * 60:
                break
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        cap.release()
        csv_f.close()
        jl.close()
    print(f"Done. {n_frames} frames in {time.time() - t_start:.0f}s. Files saved in '{args.out}'."
)


if __name__ == "__main__":
    main()
