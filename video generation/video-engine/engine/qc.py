"""Technical file checks. These are not a compatibility score."""

from __future__ import annotations

from pathlib import Path

from engine.media import probe_file
from engine.styles import QC_MAX_DURATION, QC_MIN_DURATION

DISCLAIMER = (
    "These checks confirm the file, duration, frame shape, and edit list. "
    "They are not a scientific measure of creator compatibility."
)


def evaluate(path: Path, clips: list[dict], creator_a: str, creator_b: str) -> dict:
    exists = path.is_file() and path.stat().st_size > 0
    info = {"duration": 0.0, "width": 0, "height": 0, "videoCodec": None, "audioCodec": None}
    if exists:
        try:
            info = probe_file(path)
        except Exception as exc:
            info = dict(info)
            info["probeError"] = str(exc)[:300]
    duration = float(info.get("duration") or 0.0)
    width = int(info.get("width") or 0)
    height = int(info.get("height") or 0)
    aspect_ok = width > 0 and height > width and abs((width / height) - (9 / 16)) < 0.02
    creator_ids = {clip.get("creatorId") for clip in clips}
    zero_free = bool(clips) and all(
        float(clip["sourceEnd"]) - float(clip["sourceStart"]) > 0.04
        and float(clip["timelineEnd"]) - float(clip["timelineStart"]) > 0.04
        for clip in clips
    )
    checks = {
        "fileExists": exists,
        "durationInRange": QC_MIN_DURATION - 0.05 <= duration <= QC_MAX_DURATION + 0.05,
        "aspect9x16": aspect_ok,
        "bothCreatorsPresent": creator_a in creator_ids and creator_b in creator_ids,
        "noZeroDurationClips": zero_free,
        "videoCodecH264": info.get("videoCodec") == "h264",
        "audioCodecAac": info.get("audioCodec") == "aac",
    }
    return {
        "passed": all(checks.values()),
        "checks": checks,
        "duration": round(duration, 3),
        "width": width,
        "height": height,
        "videoCodec": info.get("videoCodec"),
        "audioCodec": info.get("audioCodec"),
        "creators": sorted(creator for creator in creator_ids if creator),
        "clipCount": len(clips),
    }
