"""Rewrite the progress file and status.json at each pipeline state."""

from __future__ import annotations

import json
import threading
from pathlib import Path

STATES = (
    "QUEUED",
    "VALIDATING_ASSETS",
    "ANALYZING_FOOTAGE",
    "EXTRACTING_FEATURES",
    "FINDING_MATCH_CUTS",
    "OPTIMIZING_SEQUENCE",
    "SYNCHRONIZING_AUDIO",
    "RENDERING",
    "QUALITY_CONTROL",
    "COMPLETED",
    "FAILED",
    "INSUFFICIENT_FOOTAGE",
)


def write_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


class Progress:
    def __init__(self, progress_file: Path, status_file: Path):
        self.progress_file = Path(progress_file)
        self.status_file = Path(status_file)
        self._lock = threading.Lock()
        self.data = {
            "state": "QUEUED",
            "videosProcessed": 0,
            "shotsFound": 0,
            "candidates": 0,
            "message": "Queued",
            "matchTypesFound": [],
            "thumbnails": [],
            "error": None,
        }
        self._write()

    def update(self, state: str | None = None, message: str | None = None, error: str | None = None, **fields) -> None:
        with self._lock:
            if state is not None:
                self.data["state"] = state
            if message is not None:
                self.data["message"] = message
            if error is not None:
                self.data["error"] = error
            for key, value in fields.items():
                self.data[key] = value
            self._write()

    def add_thumbnail(self, creator_id: str, relative_file: str) -> None:
        with self._lock:
            self.data["thumbnails"].append({"creatorId": creator_id, "file": relative_file})
            self._write()

    def snapshot(self) -> dict:
        with self._lock:
            return json.loads(json.dumps(self.data))

    def _write(self) -> None:
        payload = json.loads(json.dumps(self.data))
        targets = []
        for path in (self.progress_file, self.status_file):
            resolved = str(path.resolve()) if path.parent.exists() or True else str(path)
            if resolved not in targets:
                targets.append(resolved)
                write_json(path, payload)
