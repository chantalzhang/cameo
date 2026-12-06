"""Per-video analysis cache keyed by sha256 and analysis version."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from engine import ANALYSIS_VERSION
from engine.progress import write_json


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def entry_dir(cache_dir: Path, digest: str) -> Path:
    return Path(cache_dir) / f"v{ANALYSIS_VERSION}" / digest


def load_analysis(cache_dir: Path, digest: str) -> dict | None:
    folder = entry_dir(cache_dir, digest)
    meta_path = folder / "analysis.json"
    if not meta_path.is_file():
        return None
    try:
        payload = json.loads(meta_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None
    if payload.get("analysisVersion") != ANALYSIS_VERSION or payload.get("sha256") != digest:
        return None
    if not _frames_exist(folder, payload):
        return None
    return _resolve_paths(folder, payload)


def save_analysis(cache_dir: Path, payload: dict) -> None:
    folder = entry_dir(cache_dir, payload["sha256"])
    folder.mkdir(parents=True, exist_ok=True)
    stored = _relativize(folder, payload)
    write_json(folder / "analysis.json", stored)


def _frames_exist(folder: Path, payload: dict) -> bool:
    thumb = payload.get("thumb")
    if thumb and not (folder / thumb).is_file():
        return False
    for cand in payload.get("candidates") or []:
        for key in ("entryFrame", "exitFrame"):
            rel = cand.get(key)
            if not rel or not (folder / rel).is_file():
                return False
    return True


def _resolve_paths(folder: Path, payload: dict) -> dict:
    resolved = json.loads(json.dumps(payload))
    if resolved.get("thumb"):
        resolved["thumb"] = str((folder / resolved["thumb"]).resolve())
    for cand in resolved.get("candidates") or []:
        for key in ("entryFrame", "exitFrame"):
            if cand.get(key):
                cand[key] = str((folder / cand[key]).resolve())
    return resolved


def _relativize(folder: Path, payload: dict) -> dict:
    stored = json.loads(json.dumps(payload))
    folder_resolved = folder.resolve()

    def rel(value: str | None) -> str | None:
        if not value:
            return value
        path = Path(value)
        try:
            return path.resolve().relative_to(folder_resolved).as_posix()
        except ValueError:
            return value

    stored["thumb"] = rel(stored.get("thumb"))
    for cand in stored.get("candidates") or []:
        cand["entryFrame"] = rel(cand.get("entryFrame"))
        cand["exitFrame"] = rel(cand.get("exitFrame"))
    return stored
