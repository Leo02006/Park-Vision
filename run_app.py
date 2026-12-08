import subprocess
import sys
import webbrowser
import os
import time

def main():
    root_dir = os.path.dirname(os.path.abspath(__file__))
    backend_dir = os.path.join(root_dir, "backend")

    print("=" * 60)
    print("  ParkVision – AI-Powered Smart Parking Full-Stack App")
    print("=" * 60)
    print("Starting FastAPI backend (with built-in frontend)...")
    print("URL: http://127.0.0.1:8000")
    print("Press Ctrl+C to stop.")
    print("=" * 60)

    try:
        cmd = [sys.executable, "-m", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", "8000"]
        subprocess.run(cmd, cwd=root_dir)
    except KeyboardInterrupt:
        print("\nStopping ParkVision server. Goodbye!")

if __name__ == "__main__":
    main()
