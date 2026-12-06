"""Eval packet generator.

    python -m engine.fast.packet --pairs ../fixtures/niche-pairs.json --out data/eval/round-01 --styles cinematic

--pairs accepts {"pairs": [pair, ...]}, a list of pairs, or a single pair ({"creators": [...]}).
A pair has an id (or niche / cameoId) and creators with videoDir and videos (or clips) listing `file`.
Output per pair: preview.mp4, baseline.mp4, stills/, packet.json; plus packet.md for the whole run.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import time
from pathlib import Path

import numpy as np

from engine import fast_cli, fast_ingest, fast_llm, fast_render
from engine.fast_scoring import FAST_CONFIG
from engine.fast_sequence import random_alternating, sequence_score
from engine.styles import get_style

REVIEW_QUESTIONS = (
    "Best cut and its time: which cut works best, and why?",
    "Worst cut and its time: which cut is worst, and why?",
    "Did a creator disappear? Does every creator show up in the edit?",
    "Did a label lie? Does any named signal not match what you see?",
    "One lever to change: what single change would improve this edit most?",
)
TIMING_FIELDS = ("ingest", "match", "render")


def parse_pairs(path: Path) -> list[dict]:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    raw = data["pairs"] if isinstance(data, dict) and "pairs" in data else data
    if isinstance(raw, dict):
        raw = [raw]
    base = Path(path).resolve().parent
    pairs = []
    for k, pair in enumerate(raw):
        name = str(pair.get("id") or pair.get("niche") or pair.get("cameoId") or f"pair-{k + 1}")
        recs = []
        for cr in pair.get("creators", []):
            for v in cr.get("videos") or cr.get("clips") or []:
                rel = v.get("path") or str(Path(cr["videoDir"]) / v["file"])
                p = fast_cli._resolve(rel, base)
                if p.is_file():
                    recs.append({"path": p, "creator": cr["id"]})
        pairs.append({"name": name, "records": recs})
    return pairs


def ingest_pool(records: list[dict], cache_dir: Path, jobs: int) -> tuple[float, dict]:
    """Ingest only what is not cached. Returns (seconds, details)."""
    t0 = time.perf_counter()
    paths = [r["path"] for r in records]
    digests = fast_cli.resolve_digests(paths, cache_dir)
    missing = [p for p in paths if fast_ingest.load_analysis(cache_dir, digests[p]) is None]
    results = fast_ingest.ingest_many(missing, cache_dir, jobs) if missing else []
    secs = time.perf_counter() - t0
    per = float(np.mean([r.get("ingestSeconds", 0) for r in results])) if results else 0.0
    return secs, {"videos_ingested": len(missing), "per_video_cpu_seconds": round(per, 3),
                  "errors": [r["error"] for r in results if "error" in r], "digests": digests}


def run_pool(name: str, records: list[dict], style_name: str, cache_dir: Path, out_dir: Path, *, jobs: int = 4,
             beam: int = 24, seed: int = 7, width: int = 720, height: int = 1280, llm_rerank: bool = False,
             llm_notes: bool = False, synthetic: bool = False) -> dict | None:
    style = get_style(style_name)
    out_dir.mkdir(parents=True, exist_ok=True)
    t_ing, ing = ingest_pool(records, cache_dir, jobs)
    digests = ing.pop("digests")
    t0 = time.perf_counter()
    analyses = []
    for r in records:
        an = fast_ingest.load_analysis(cache_dir, digests[r["path"]])
        if an is not None and an["segments"]:
            analyses.append((an, r["creator"]))
    segs, total = fast_cli.build_segments(analyses, style)
    t_load = time.perf_counter() - t0
    if len({s["creator"] for s in segs}) < 2:
        print(f"[{name}] need clips from two creators after the duration filter", file=sys.stderr)
        return None

    t0 = time.perf_counter()
    res = fast_cli.search(segs, style, beam)
    cuts = fast_cli.build_cuts(segs, res)
    llm = {"requested": llm_rerank, "status": "off"}
    if llm_rerank:
        fast_fast = fast_cli
        fast_cli._load_env()
        cards = [fast_render.side_by_side(fast_fast._frame(segs[c["_a"]], "exit"), fast_fast._frame(segs[c["_b"]], "entry"))
                 for c in cuts]
        verdicts, err = fast_llm.review(
            [{"index": c["index"], "scorerType": c["type"], "outText": c["transcript"]["outgoing"],
              "inText": c["transcript"]["incoming"]} for c in cuts], cards)
        if err:
            llm = {"requested": True, "status": f"failed, numeric order kept: {err}"}
        else:
            llm = {"requested": True, "status": f"ok, {len(verdicts)} verdicts"}
            rejected = {(c["_a"], c["_b"]) for c in cuts if verdicts.get(c["index"], {}).get("verdict") == "reject"}
            if rejected:
                res = fast_cli.search(segs, style, beam, banned=rejected)
                cuts = fast_cli.build_cuts(segs, res)
                llm["status"] += f"; {len(rejected)} rejected pairs banned and re-searched (verdicts belong to the first edit)"
                llm["firstPass"] = {str(k): v for k, v in verdicts.items()}
            else:
                for c in cuts:
                    if c["index"] in verdicts:
                        c["llm"] = verdicts[c["index"]]
    t_match = (time.perf_counter() - t0) + t_load

    t0 = time.perf_counter()
    fast_render.render_preview(fast_cli.clips_for(segs, res["seq"]), out_dir / "preview.mp4", width, height)
    t_render = time.perf_counter() - t0
    rng = np.random.default_rng(seed)
    base_seq = random_alternating(res["in"].creator, res["in"].video, len(res["seq"]), rng)
    t0 = time.perf_counter()
    fast_render.render_preview(fast_cli.clips_for(segs, base_seq), out_dir / "baseline.mp4", width, height)
    t_base = time.perf_counter() - t0

    stills = out_dir / "stills"
    stills.mkdir(exist_ok=True)
    cut_rows = []
    for c in cuts:
        a, b = segs[c["_a"]], segs[c["_b"]]
        shutil.copy2(fast_cli._frame(a, "exit"), stills / f"cut_{c['index']:02d}_outgoing.jpg")
        shutil.copy2(fast_cli._frame(b, "entry"), stills / f"cut_{c['index']:02d}_incoming.jpg")
        sg = c["signals"]
        row = {
            "index": c["index"], "time": c["time"], "creators": [a["creator"], b["creator"]],
            "sources": [c["from"]["video"], c["to"]["video"]],
            "winning_signal": c["type"], "visual_score": c["visual"], "color_score": sg["color"],
            "edge_score": sg["shape"], "motion": sg["motion"], "dialogue_score": sg["dialogue"],
            "transcript_lines": {"outgoing": c["transcript"]["outgoing"], "incoming": c["transcript"]["incoming"],
                                 "source": c["transcript"]["source"]},
            "llm_verdict": c.get("llm"),
            "stills": [f"stills/cut_{c['index']:02d}_outgoing.jpg", f"stills/cut_{c['index']:02d}_incoming.jpg"],
        }
        cut_rows.append(row)

    if llm_notes:
        notes, err = fast_llm.notes(cuts)
        for row in cut_rows:
            if row["index"] in notes:
                row["review_note"] = notes[row["index"]]
        llm["notes"] = "ok" if not err else f"failed: {err}"

    packet = {
        "pair": name, "style": style_name, "synthetic_pool": synthetic,
        "pool_size": len(analyses),
        "pool_creators": sorted({c for _, c in analyses}),
        "segments_total": total, "clips_surviving_duration_filter": len(segs), "clips_in_edit": len(res["seq"]),
        "creators_in_edit": sorted({segs[i]["creator"] for i in res["seq"]}),
        "seconds": {"ingest": round(t_ing, 3), "match": round(t_match, 3), "render": round(t_render, 3),
                    "render_baseline": round(t_base, 3)},
        "ingest": ing,
        "sequence_score": round(sequence_score(res["scores"]["total"], res["seq"]), 3),
        "baseline_sequence_score": round(sequence_score(res["scores"]["total"], base_seq), 3),
        "llm": llm, "config": FAST_CONFIG, "cuts": cut_rows,
        "files": {"preview": "preview.mp4", "baseline": "baseline.mp4", "stills": "stills/"},
    }
    (out_dir / "packet.json").write_text(json.dumps(packet, indent=1), encoding="utf-8")
    return packet


def packet_markdown(packets: list[dict], style_names: list[str]) -> str:
    md = ["# Eval packet", "", f"Styles: {', '.join(style_names)}", ""]
    for p in packets:
        s = p["seconds"]
        named = sum(1 for c in p["cuts"] if c["winning_signal"] != "contrast")
        md += [
            f"## {p['pair']} / {p['style']}" + ("  (SYNTHETIC pool, not review footage)" if p["synthetic_pool"] else ""), "",
            f"Pool {p['pool_size']} videos; {p['clips_surviving_duration_filter']} of {p['segments_total']} segments pass the "
            f"duration filter; {p['clips_in_edit']} clips in edit; creators in edit: {', '.join(p['creators_in_edit'])}.",
            f"Seconds: ingest {s['ingest']}, match {s['match']}, render {s['render']} (baseline render {s['render_baseline']}). "
            f"Scored sequence {p['sequence_score']} vs random baseline {p['baseline_sequence_score']}. LLM: {p['llm']['status']}.",
            f"Cuts: {len(p['cuts'])} ({named} named, {len(p['cuts']) - named} contrast). Files: `{p.get('dir', p['pair'])}/preview.mp4`, "
            f"`baseline.mp4`, `stills/`, `packet.json`.", "",
            "| # | time | creators | signal | visual | color | edge | motion | llm |", "|---|---|---|---|---|---|---|---|---|",
        ]
        for c in p["cuts"]:
            v = c["llm_verdict"]
            md.append(f"| {c['index']} | {c['time']} | {c['creators'][0]} -> {c['creators'][1]} | {c['winning_signal']} | "
                      f"{c['visual_score']} | {c['color_score']} | {c['edge_score']} | {c['motion']} | "
                      f"{(v['verdict'] + '/' + v['matchType']) if v else '-'} |")
        md += ["", "Review questions:", *[f"{k}. {q}" for k, q in enumerate(REVIEW_QUESTIONS, 1)], ""]
    return "\n".join(md)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Eval packet generator (fast v2)")
    ap.add_argument("--pairs", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--styles", default="cinematic", help="comma separated")
    ap.add_argument("--cache-dir", type=Path, default=Path("data/analysis-v2"))
    ap.add_argument("--llm-rerank", action="store_true")
    ap.add_argument("--llm-notes", action="store_true")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--beam", type=int, default=24)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--width", type=int, default=720)
    ap.add_argument("--height", type=int, default=1280)
    args = ap.parse_args(argv)
    styles = [s.strip() for s in args.styles.split(",") if s.strip()]
    packets = []
    for pair in parse_pairs(args.pairs):
        for style in styles:
            dest = args.out / pair["name"] / style if len(styles) > 1 else args.out / pair["name"]
            p = run_pool(pair["name"], pair["records"], style, args.cache_dir, dest, jobs=args.jobs, beam=args.beam,
                         seed=args.seed, width=args.width, height=args.height, llm_rerank=args.llm_rerank,
                         llm_notes=args.llm_notes)
            if p:
                p["dir"] = str(dest.relative_to(args.out))
                packets.append(p)
                print(f"{pair['name']}/{style}: {json.dumps(p['seconds'])}")
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "packet.md").write_text(packet_markdown(packets, styles), encoding="utf-8")
    return 0 if packets else 2


if __name__ == "__main__":
    raise SystemExit(main())
