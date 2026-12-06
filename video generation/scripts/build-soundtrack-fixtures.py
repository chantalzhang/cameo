#!/usr/bin/env python3
"""Regenerate committed soundtrack beds at listenable levels."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "video-engine"))

from engine.media import (  # noqa: E402
    encode_bed_wav_to_m4a,
    write_editorial_pulse_bed,
    write_original_bed,
)


def _loudness(path: Path) -> str:
    out = subprocess.run(
        ["ffmpeg", "-hide_banner", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"],
        capture_output=True,
        text=True,
        check=False,
    )
    for line in out.stderr.splitlines():
        if "mean_volume" in line:
            return line.strip()
    return "unknown"


def main() -> None:
    out_dir = ROOT / "fixtures" / "soundtracks"
    tmp = ROOT / "data" / "build" / "soundtracks"
    tmp.mkdir(parents=True, exist_ok=True)
    pairs = [
        ("cinematic_low.m4a", write_original_bed),
        ("editorial_pulse.m4a", write_editorial_pulse_bed),
    ]
    for name, writer in pairs:
        wav = tmp / name.replace(".m4a", ".wav")
        m4a = out_dir / name
        writer(wav, duration=22.0)
        encode_bed_wav_to_m4a(wav, m4a)
        print(f"{name}: {_loudness(m4a)}")


if __name__ == "__main__":
    main()