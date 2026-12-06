"""Fast v2 remix path: cached features -> vectorized match -> beam search -> 720p hard-cut preview + eval packet.

    python -m engine.fast --pair-json ../fixtures/eval/pairs.json --niche skits --style cinematic \
        --cache-dir data/analysis-v2 --out-dir data/eval/run1/skits

pairs.json: a list of video records, or {"<niche>": [records]} or {"creators": [{"id", "videoDir", "videos": [{"file"}]}]}.
A record has `path` (or `file` + creator `videoDir`), `creator`/`creatorId`, and optionally `niche`.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

from engine import fast_ingest, fast_llm, fast_render
from engine.fast_scoring import FAST_CONFIG, LABELS, Pool, pair_report, score_matrix
from engine.fast_sequence import beam_search, random_alternating, sequence_score
from engine.styles import get_style

TARGET_BODY_SECONDS = 14.0
HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parent


def _resolve(raw: str, base: Path) -> Path:
    p = Path(raw)
    if p.is_absolute():
        return p
    for root in (Path.cwd(), base, ROOT, HERE):
        if (root / p).exists():
            return (root / p).resolve()
    return (Path.cwd() / p).resolve()


def _records_from(node, niche: str | None, creator: str | None = None, vdir: str | None = None) -> list[dict]:
    out: list[dict] = []
    if isinstance(node, list):
        for item in node:
            out += _records_from(item, niche, creator, vdir)
    elif isinstance(node, dict):
        if "creators" in node:
            return _records_from(node["creators"], niche, creator, vdir)
        if "videos" in node and isinstance(node["videos"], list):
            cid = node.get("id") or node.get("creator") or node.get("creatorId") or creator
            return _records_from(node["videos"], niche, cid, node.get("videoDir") or vdir)
        path = node.get("path") or node.get("videoPath") or node.get("localPath")
        if not path and node.get("file"):
            path = str(Path(vdir) / node["file"]) if vdir else node["file"]
        if path:
            rec_niche = node.get("niche")
            if niche and rec_niche and rec_niche != niche:
                return []
            cid = node.get("creator") or node.get("creatorId") or node.get("creator_id") or creator or Path(path).parent.parent.name
            out.append({"path": path, "creator": str(cid)})
        else:
            for key, value in node.items():
                if niche and key == niche:
                    return _records_from(value, niche, creator, vdir)
            for key, value in node.items():
                if isinstance(value, (list, dict)) and key != niche and key not in {"skits", "fashion", "food"}:
                    out += _records_from(value, niche, creator, vdir)
    return out


def load_pairs(pair_json: Path, niche: str) -> list[dict]:
    data = json.loads(Path(pair_json).read_text(encoding="utf-8"))
    recs = _records_from(data, niche)
    base = Path(pair_json).resolve().parent
    out = []
    for r in recs:
        p = _resolve(r["path"], base)
        if p.is_file():
            out.append({"path": p, "creator": r["creator"]})
    return out


def _sha_index_path(cache_dir: Path) -> Path:
    return Path(cache_dir) / "sha-index.json"


def resolve_digests(paths: list[Path], cache_dir: Path) -> dict[Path, str]:
    """sha256 per file, memoized by (path, size, mtime) so a warm run reads no video bytes."""
    idx_path = _sha_index_path(cache_dir)
    try:
        index = json.loads(idx_path.read_text())
    except (OSError, json.JSONDecodeError):
        index = {}
    dirty = False
    out = {}
    for p in paths:
        st = p.stat()
        key = f"{p}|{st.st_size}|{st.st_mtime_ns}"
        if key not in index:
            index[key] = fast_ingest.sha256_file(p)
            dirty = True
        out[p] = index[key]
    if dirty:
        idx_path.parent.mkdir(parents=True, exist_ok=True)
        idx_path.write_text(json.dumps(index))
    return out


def choose_exit(seg: dict, style) -> dict | None:
    ok = [e for e in seg["exits"] if style.clip_min - 1e-6 <= e["length"] <= style.clip_max + 1e-6]
    return max(ok, key=lambda e: e["length"]) if ok else None


def build_segments(analyses: list[tuple[dict, str]], style) -> tuple[list[dict], int]:
    """analyses: (analysis, creator). Returns survivors and total segments seen."""
    segs, total = [], 0
    for vid, (an, creator) in enumerate(analyses):
        edges = None
        for seg in an["segments"]:
            total += 1
            ex = choose_exit(seg, style)
            if ex is None:
                continue
            if edges is None:
                edges = np.load(Path(an["_folder"]) / "edges.npy").astype(np.float32)
            segs.append({
                "video": vid, "creator": creator, "analysis": an, "seg": seg, "exit": ex,
                "entry": seg["entry"], "entryEdge": edges[seg["entry"]["edgeRow"]], "exitEdge": edges[ex["edgeRow"]],
            })
    return segs, total


def make_pools(segs: list[dict]) -> tuple[Pool, Pool]:
    creators = {c: k for k, c in enumerate(sorted({s["creator"] for s in segs}))}

    def item(s: dict, feat: dict, edge: np.ndarray) -> dict:
        return {**feat, "edge": edge, "video": s["video"], "creator": creators[s["creator"]]}

    return (Pool([item(s, s["exit"], s["exitEdge"]) for s in segs]),
            Pool([item(s, s["entry"], s["entryEdge"]) for s in segs]))


def search(segs: list[dict], style, beam: int, banned=None):
    t0 = time.perf_counter()
    out_pool, in_pool = make_pools(segs)
    scores = score_matrix(out_pool, in_pool)
    t_match = time.perf_counter() - t0
    t0 = time.perf_counter()
    mean_len = float(np.mean([s["exit"]["length"] for s in segs])) if segs else 1.0
    n_clips = int(min(max(round(TARGET_BODY_SECONDS / mean_len), style.min_clips), style.max_clips))
    quality = FAST_CONFIG["start_quality_weight"] * np.clip(in_pool.sharp / FAST_CONFIG["sharp_ref"], 0, 1)
    seq = beam_search(scores["total"], scores["valid"], in_pool.video, quality, n_clips, width=beam, banned=banned)
    t_seq = time.perf_counter() - t0
    return {"out": out_pool, "in": in_pool, "scores": scores, "seq": seq, "n_clips": n_clips,
            "match": t_match, "sequence": t_seq}


def _words(feat: dict) -> str:
    return " ".join(feat.get("words") or [])


def build_cuts(segs: list[dict], res: dict) -> list[dict]:
    seq, scores = res["seq"], res["scores"]
    cuts, t = [], 0.0
    for k, (a, b) in enumerate(zip(seq[:-1], seq[1:])):
        t += segs[a]["exit"]["length"]
        rep = pair_report(scores, a, b)
        cuts.append({
            "index": k + 1, "time": round(t, 2), "from": _clip_ref(segs[a]), "to": _clip_ref(segs[b]),
            "type": rep["type"], "scorerType": rep["type"], "signals": rep["signals"], "brightness": rep["brightness"],
            "visual": rep["visual"], "total": rep["total"],
            "transcript": {"outgoing": _words(segs[a]["exit"]), "incoming": _words(segs[b]["entry"]),
                           "source": segs[a]["analysis"].get("transcriptSource", "none")},
            "_a": a, "_b": b,
        })
    return cuts


def _clip_ref(s: dict) -> dict:
    return {"creator": s["creator"], "video": Path(s["analysis"]["path"]).name, "segment": s["seg"]["id"],
            "start": s["seg"]["start"], "length": s["exit"]["length"]}


def clips_for(segs: list[dict], seq: list[int]) -> list[tuple[str, float, float]]:
    return [(segs[i]["analysis"]["path"], segs[i]["seg"]["start"], segs[i]["exit"]["length"]) for i in seq]


def _frame(s: dict, which: str) -> Path:
    feat = s["exit"] if which == "exit" else s["entry"]
    return Path(s["analysis"]["_folder"]) / feat["frame"]


def write_packet(out_dir: Path, segs: list[dict], res: dict, cuts: list[dict], timing: dict, args, base_seq: list[int],
                 llm_note: str) -> None:
    packet = out_dir / "packet"
    packet.mkdir(parents=True, exist_ok=True)
    import shutil
    for name in ("preview.mp4", "baseline.mp4"):
        if (out_dir / name).is_file():
            shutil.copy2(out_dir / name, packet / name)
    for cut in cuts:
        a, b = segs[cut["_a"]], segs[cut["_b"]]
        card = fast_render.side_by_side(_frame(a, "exit"), _frame(b, "entry"))
        sg = cut["signals"]
        lines = [
            f"cut {cut['index']} @ {cut['time']:.2f}s   {a['creator']} -> {b['creator']}",
            f"signal: {cut['type']}   shape {sg['shape']:.2f}  color {sg['color']:.2f}  motion {sg['motion']:.2f}  dialogue {sg['dialogue']:.2f}",
            f"visual {cut['visual']:.2f}  brightness {cut['brightness']:.2f}  total {cut['total']:.2f}",
            f"out: {cut['transcript']['outgoing'][:60] or '-'} | in: {cut['transcript']['incoming'][:60] or '-'}",
        ]
        if "llm" in cut:
            lines.append(f"llm: {cut['llm']['verdict']} / {cut['llm']['matchType']}")
        import cv2
        name = f"cut_{cut['index']:02d}.jpg"
        cv2.imwrite(str(packet / name), fast_render.labelled_card(card, lines), [cv2.IMWRITE_JPEG_QUALITY, 88])
        cut["image"] = name
    clean = [{k: v for k, v in c.items() if not k.startswith("_")} for c in cuts]
    (packet / "cuts.json").write_text(json.dumps({
        "niche": args.niche, "style": args.style, "config": FAST_CONFIG, "llmRerank": llm_note,
        "clips": [_clip_ref(segs[i]) for i in res["seq"]],
        "baselineClips": [_clip_ref(segs[i]) for i in base_seq], "cuts": clean}, indent=1))
    named = sum(1 for c in clean if c["type"] != "contrast")
    md = [
        f"# Eval packet: {args.niche} / {args.style}", "",
        "## Timing (seconds)", "",
        "| step | seconds |", "|---|---|",
        *[f"| {k} | {timing[k]} |" for k in ("load_cache", "match", "sequence", "render_preview", "render_baseline") if k in timing],
        "", f"Pool: {timing['pool_videos']} videos, {timing['pool_segments']} segments, "
        f"{timing['clips_surviving_duration_filter']} survive the {args.style} duration filter. "
        f"Cuts: {len(clean)} ({named} named, {len(clean) - named} contrast). LLM rerank: {llm_note}.", "",
        "Files: preview.mp4 (scored edit), baseline.mp4 (random alternating, same pool), cuts.json, cut_NN.jpg "
        "(left = outgoing exit frame, right = incoming entry frame).", "",
        "## Cuts", "", "| # | time | creators | label | visual | total |", "|---|---|---|---|---|---|",
        *[f"| {c['index']} | {c['time']} | {c['from']['creator']} -> {c['to']['creator']} | {c['type']} | {c['visual']} | {c['total']} |" for c in clean],
        "", "## Review questions", "",
        "1. Best cut: which cut works best, and why?",
        "2. Worst cut: which cut is worst, and why?",
        "3. Did a creator disappear? Does every creator show up in the edit?",
        "4. Did a label lie? Does any named signal (shape/color/motion/dialogue) not match what you see?",
        "5. One change: what single change would improve this edit most?", "",
    ]
    (packet / "packet.md").write_text("\n".join(md))


def _load_env() -> None:
    from engine.remix import load_local_env
    load_local_env()


def bench_synthetic(args) -> int:
    style = get_style(args.style)
    t0 = time.perf_counter()
    found = sorted((Path(args.cache_dir) / fast_ingest.FAST_VERSION).glob("*/analysis.json"))
    base = []
    for f in found:
        an = json.loads(f.read_text())
        an["_folder"] = str(f.parent)
        base.append(an)
    if not base:
        print("no cached analyses to duplicate", file=sys.stderr)
        return 1
    n = args.bench_synthetic
    analyses = [(base[i % len(base)], f"c{i % 2}") for i in range(n)]
    segs, total = build_segments(analyses, style)
    load = time.perf_counter() - t0
    res = search(segs, style, args.beam)
    timing = {"load_cache": round(load, 3), "match": round(res["match"], 3), "sequence": round(res["sequence"], 3),
              "simulated_videos": n, "source_cached_videos": len(base), "pool_segments": total,
              "clips_surviving_duration_filter": len(segs), "clips_in_edit": len(res["seq"]),
              "note": "synthetic duplicates; render not run"}
    print(json.dumps(timing, indent=1))
    if args.out_dir:
        Path(args.out_dir).mkdir(parents=True, exist_ok=True)
        (Path(args.out_dir) / "timing-synthetic.json").write_text(json.dumps(timing, indent=1))
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Fast v2 remix path and eval packet")
    ap.add_argument("--pair-json", type=Path)
    ap.add_argument("--niche", default="")
    ap.add_argument("--style", default="cinematic", choices=("cinematic", "editorial", "rhythmic"))
    ap.add_argument("--cache-dir", type=Path, required=True)
    ap.add_argument("--out-dir", type=Path)
    ap.add_argument("--creator-dir", action="append", default=[], metavar="ID=DIR",
                    help="alternative to --pair-json: a creator id and a directory of videos (repeatable)")
    ap.add_argument("--bench-synthetic", type=int, default=0, metavar="N")
    ap.add_argument("--llm-rerank", action="store_true")
    ap.add_argument("--ingest-only", action="store_true")
    ap.add_argument("--beam", type=int, default=24)
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--width", type=int, default=720)
    ap.add_argument("--height", type=int, default=1280)
    args = ap.parse_args(argv)
    if args.bench_synthetic:
        return bench_synthetic(args)
    if not args.out_dir:
        ap.error("--out-dir is required")
    style = get_style(args.style)

    records: list[dict] = []
    if args.pair_json:
        records = load_pairs(args.pair_json, args.niche)
    from engine.media import list_videos
    for spec in args.creator_dir:
        cid, _, d = spec.partition("=")
        records += [{"path": p.resolve(), "creator": cid} for p in list_videos(Path(d))]
    if not records:
        print("no videos found (check --pair-json / --niche / --creator-dir)", file=sys.stderr)
        return 2

    paths = [r["path"] for r in records]
    digests = resolve_digests(paths, args.cache_dir)
    missing = [p for p in paths if fast_ingest.load_analysis(args.cache_dir, digests[p]) is None]
    timing: dict = {}
    if missing:
        t0 = time.perf_counter()
        results = fast_ingest.ingest_many(missing, args.cache_dir, args.jobs)
        timing["ingest_uncached"] = {"videos": len(missing), "wall_seconds": round(time.perf_counter() - t0, 3),
                                     "per_video_cpu_seconds": round(float(np.mean([r.get("ingestSeconds", 0) for r in results])), 3),
                                     "errors": [r["error"] for r in results if "error" in r]}
    if args.ingest_only:
        print(json.dumps(timing, indent=1))
        return 0

    t0 = time.perf_counter()
    analyses = []
    for r in records:
        an = fast_ingest.load_analysis(args.cache_dir, digests[r["path"]])
        if an is not None and an["segments"]:
            analyses.append((an, r["creator"]))
    segs, total = build_segments(analyses, style)
    timing["load_cache"] = round(time.perf_counter() - t0, 3)
    if len({s["creator"] for s in segs}) < 2:
        print("need clips from at least two creators after the duration filter", file=sys.stderr)
        return 2

    res = search(segs, style, args.beam)
    _load_env()
    llm_note = "off"
    cuts = build_cuts(segs, res)
    if args.llm_rerank:
        raw = [fast_render.side_by_side(_frame(segs[c["_a"]], "exit"), _frame(segs[c["_b"]], "entry")) for c in cuts]
        verdicts, err = fast_llm.review(
            [{"index": c["index"], "scorerType": c["type"], "outText": c["transcript"]["outgoing"],
              "inText": c["transcript"]["incoming"]} for c in cuts], raw)
        if err:
            llm_note = f"failed, numeric order kept ({err})"
        else:
            llm_note = f"ok, {len(verdicts)} verdicts"
            rejected = {(c["_a"], c["_b"]) for c in cuts if verdicts.get(c["index"], {}).get("verdict") == "reject"}
            if rejected:
                res2 = search(segs, style, args.beam, banned=rejected)
                res["match"] += res2["match"]
                res["sequence"] += res2["sequence"]
                res.update({k: res2[k] for k in ("seq", "scores", "out", "in")})
                cuts = build_cuts(segs, res)
                llm_note += f", {len(rejected)} rejected cuts re-searched without them (verdicts apply to the first edit)"
                (args.out_dir).mkdir(parents=True, exist_ok=True)
                (args.out_dir / "llm-first-pass.json").write_text(json.dumps(
                    {str(k): v for k, v in verdicts.items()}, indent=1))
            else:
                for c in cuts:
                    if c["index"] in verdicts:
                        c["llm"] = verdicts[c["index"]]
                        c["llmDisputesLabel"] = verdicts[c["index"]]["matchType"] != c["scorerType"]
    timing["match"] = round(res["match"], 3)
    timing["sequence"] = round(res["sequence"], 3)

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    t0 = time.perf_counter()
    fast_render.render_preview(clips_for(segs, res["seq"]), out_dir / "preview.mp4", args.width, args.height)
    timing["render_preview"] = round(time.perf_counter() - t0, 3)

    rng = np.random.default_rng(args.seed)
    base_seq = random_alternating(res["in"].creator, res["in"].video, len(res["seq"]), rng)
    t0 = time.perf_counter()
    fast_render.render_preview(clips_for(segs, base_seq), out_dir / "baseline.mp4", args.width, args.height)
    timing["render_baseline"] = round(time.perf_counter() - t0, 3)

    timing.update({
        "pool_videos": len(analyses), "pool_segments": total, "clips_surviving_duration_filter": len(segs),
        "clips_in_edit": len(res["seq"]),
        "sequence_score": round(sequence_score(res["scores"]["total"], res["seq"]), 3),
        "baseline_sequence_score": round(sequence_score(res["scores"]["total"], base_seq), 3),
        "creators_in_edit": sorted({segs[i]["creator"] for i in res["seq"]}),
        "pipeline_seconds": round(timing["load_cache"] + timing["match"] + timing["sequence"] + timing["render_preview"], 3),
    })
    (out_dir / "timing.json").write_text(json.dumps(timing, indent=1))
    write_packet(out_dir, segs, res, cuts, timing, args, base_seq, llm_note)
    print(json.dumps(timing, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
