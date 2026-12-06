#!/usr/bin/env python3
"""Re-render remix.mp4 from an existing timeline.json (e.g. after soundtrack fix)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "video-engine"))

from engine.pipeline import resolve_soundtrack  # noqa: E402
from engine.render import render_timeline  # noqa: E402
from engine.styles import get_style  # noqa: E402


def clips_for_render(timeline: dict) -> list[dict]:
    out: list[dict] = []
    for clip in timeline["clips"]:
        item = dict(clip)
        item["duration"] = float(clip["timelineEnd"]) - float(clip["timelineStart"])
        out.append(item)
    return out


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("job_dir", type=Path, help="e.g. data/remixes/yt-comedy")
    parser.add_argument("--timeline", default="timeline.json")
    parser.add_argument("--output", default="remix.mp4")
    args = parser.parse_args()
    job_dir = args.job_dir.resolve()
    timeline_path = job_dir / args.timeline
    if not timeline_path.is_file():
        raise SystemExit(f"Missing {timeline_path}")
    timeline = json.loads(timeline_path.read_text(encoding="utf-8"))
    style = get_style(str(timeline.get("style") or "cinematic"))
    creators = timeline["creators"]
    handle_a = str(creators[0]["handle"])
    handle_b = str(creators[1]["handle"])
    explicit = None
    st = timeline.get("soundtrack") or {}
    if st.get("path"):
        p = Path(str(st["path"]))
        if p.is_file():
            explicit = p
    music = resolve_soundtrack(style.name, explicit, ROOT, job_dir)
    work = job_dir / "work_rerender"
    dest = job_dir / args.output
    render_timeline(
        clips_for_render(timeline),
        music,
        dest,
        width=int(timeline.get("width") or 720),
        height=int(timeline.get("height") or 1280),
        handle_a=handle_a,
        handle_b=handle_b,
        work_dir=work,
        subtle_title=(style.name == "editorial"),
    )
    st_out = dict(st)
    st_out["path"] = str(music)
    if args.timeline == "timeline.json":
        timeline["soundtrack"] = st_out
        timeline_path.write_text(json.dumps(timeline, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {dest} (bed: {music})")


if __name__ == "__main__":
    main()