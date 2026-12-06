"""
ClassSight Supabase Telemetry Sync Helper
Sends 1-second attention records directly to Supabase PostgREST API without needing external packages.
"""

import json
import urllib.request
import urllib.error

SUPABASE_URL = "https://mmndqacxhwihovimmkft.supabase.co"
SUPABASE_KEY = "sb_publishable_RpMDDfKgnK2GV-AMBJoB8w_EFwlyqi4"


def send_to_supabase(record: dict, student: str = "Akash Kumar"):
    """
    Inserts a live attention record into Supabase attention_telemetry table.
    Works seamlessly with Python standard library.
    """
    url = f"{SUPABASE_URL}/rest/v1/attention_telemetry"
    
    # Calculate an attention score (0-100) from PERCLOS and gaze/blink
    perclos = record.get("perclos", 0.0) or 0.0
    score = int(max(20, min(100, round((1.0 - perclos) * 100))))

    payload = {
        "student_name": student,
        "ear": record.get("ear_mean"),
        "perclos": perclos,
        "blinks": record.get("blinks", 0),
        "head_dir": record.get("head_dir"),
        "eye_dir": record.get("eye_dir"),
        "attention_score": score
    }

    data = json.dumps(payload).encode("utf-8")
    headers = {
        "apikey": SUPABASE_KEY,
        "Authorization": f"Bearer {SUPABASE_KEY}",
        "Content-Type": "application/json",
        "Prefer": "return=minimal"
    }

    try:
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=3.0) as resp:
            if resp.status in (200, 201, 204):
                print(f"[Supabase] Successfully posted record for {student} (Score: {score}%)")
                return True
    except urllib.error.HTTPError as e:
        print(f"[Supabase HTTPError] Code {e.code}: {e.read().decode('utf-8')}")
    except Exception as e:
        print(f"[Supabase Connection Error] {e}")
    return False


if __name__ == "__main__":
    print("Testing connection to Supabase...")
    sample_record = {
        "ear_mean": 0.28,
        "perclos": 0.05,
        "blinks": 3,
        "head_dir": "CENTER",
        "eye_dir": "CENTER"
    }
    success = send_to_supabase(sample_record, student="Akash Kumar")
    if success:
        print("Test passed! Supabase is ready to receive telemetry.")
    else:
        print("Note: Make sure to run schema.sql in Supabase SQL Editor first!")
