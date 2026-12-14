"""Launcher for Cadence local server (http://127.0.0.1:8765)."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import uvicorn


def main() -> None:
    cadence_dir = Path(__file__).resolve().parent
    os.chdir(cadence_dir)
    if str(cadence_dir) not in sys.path:
        sys.path.insert(0, str(cadence_dir))

    host = os.environ.get("CADENCE_HOST", "127.0.0.1")
    port = int(os.environ.get("CADENCE_PORT", "8765"))
    reload_flag = os.environ.get("CADENCE_RELOAD", "0") == "1"

    print(f"Starting Cadence on http://{host}:{port} (Ctrl+C to stop)")
    uvicorn.run("backend.main:app", host=host, port=port, reload=reload_flag)


if __name__ == "__main__":
    main()
