"""Synthetic 90-video timing test. Clips are re-trims of existing fixture clips, labelled synthetic,
and must never be used as review footage.

    python -m engine.fast.synthetic --count 90 --out data/synthetic-timing
"""

from __future__ import annotations

import argparse
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from engine import fast_cli
from engine.fast import packet
from engine.media import list_videos, probe


def make_pool(count: int, dest: Path, fixtures: Path, creators: list[str]) -> list[dict]:
    dest.mkdir(parents=True, exist_ok=True)
    sources = {c: list_videos(fixtures / "creators" / c / "videos") for c in creators}
    jobs, records = [], []
    for k in range(count):
        cid = creators[k % len(creators)]
        src = sources[cid][(k // len(creators)) % len(sources[cid])]
        dur = float(probe(src).get("duration", 6.0) or 6.0)
        length = min(6.0, dur)
        start = round(((k // (len(creators) * len(sources[cid]))) * 0.37) % max(dur - length, 0.01), 2)
        out = dest / f"synthetic_{k:03d}_{cid}.mp4"
        records.append({"path": out, "creator": cid})
        if not out.is_file():
            jobs.append(["ffmpeg", "-y", "-loglevel", "error", "-nostdin", "-ss", str(start), "-t", f"{length:.2f}",
                         "-i", str(src), "-an", "-vf", f"scale=640:-2,eq=brightness={((k * 7) % 11 - 5) / 60:.3f}",
                         "-c:v", "libx264", "-preset", "ultrafast", "-crf", "30", str(out)])
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(lambda c: subprocess.run(c, check=True), jobs))
    return records


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--count", type=int, default=90)
    ap.add_argument("--out", type=Path, default=Path("data/synthetic-timing"))
    ap.add_argument("--cache-dir", type=Path, default=Path("data/analysis-synthetic"))
    ap.add_argument("--creators", default="alef-morais,mikhail-nilov")
    ap.add_argument("--style", default="cinematic")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--width", type=int, default=1280)
    ap.add_argument("--height", type=int, default=720)
    args = ap.parse_args(argv)
    fixtures = fast_cli.ROOT / "fixtures"
    records = make_pool(args.count, args.out / "pool", fixtures, args.creators.split(","))
    p = packet.run_pool("synthetic", records, args.style, args.cache_dir, args.out / "run", jobs=args.jobs,
                        width=args.width, height=args.height, synthetic=True)
    if p is None:
        return 2
    s = p["seconds"]
    report = {"synthetic": True, "videos": p["pool_size"], "ingest_total_s": s["ingest"], "ingest": p["ingest"],
              "match_s": s["match"], "render_s": s["render"], "match_plus_render_s": round(s["match"] + s["render"], 3),
              "clips_in_edit": p["clips_in_edit"], "note": "synthetic re-trims; not review footage"}
    (args.out / "timing.json").write_text(json.dumps(report, indent=1))
    print(json.dumps(report, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
