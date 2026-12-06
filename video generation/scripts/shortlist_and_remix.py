#!/usr/bin/env python3
"""Shortlist 6 recent videos per creator by caption similarity, then render a ~30s montage."""

from __future__ import annotations

import json
import math
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
YD = ROOT / "video-engine" / ".venv" / "bin" / "yt-dlp"
PY = ROOT / "video-engine" / ".venv" / "bin" / "python"
CK = ROOT / "data" / "youtube-cookies.txt"
RAW = ROOT / "data" / "shorts" / "shortlist-raw"
CORPUS = ROOT / "data" / "shorts" / "montage"
CACHE = ROOT / "data" / "analysis" / "montage"

PAIRS = {
    "comedy": (
        ("calebcity", "Caleb Glass", "@CalebCity", "https://www.youtube.com/@CalebCity/shorts"),
        ("kallmekris", "Kris Collins", "@kallmekris", "https://www.youtube.com/@kallmekris/shorts"),
    ),
    "food": (
        ("babish", "Andrew Rea", "@bingingwithbabish", "https://www.youtube.com/@bingingwithbabish/shorts"),
        ("nickdigiovanni", "Nick DiGiovanni", "@NickDiGiovanni", "https://www.youtube.com/@NickDiGiovanni/shorts"),
    ),
    "fashion": (
        ("wisdomkaye", "Wisdom Kaye", "@wisdm", "https://www.youtube.com/@wisdm/shorts"),
        ("blaireadie", "Blair Eadie", "@blaireadiebee", "https://www.youtube.com/@blaireadiebee/shorts"),
    ),
}

STOP = set(
    "the a an and or to of in on for with at from is it this that you your we they i im ive dont just like so but if be as my our not what how when about into out up".split()
)


def run(cmd: list[str], timeout: int = 180) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=False, text=True, capture_output=True, timeout=timeout)


def list_recent(url: str, limit: int = 50) -> list[dict]:
    proc = run(
        [
            str(YD),
            "--js-runtimes",
            "node",
            "--remote-components",
            "ejs:github",
            "--cookies",
            str(CK),
            "--flat-playlist",
            "--playlist-end",
            str(limit),
            "--print",
            "%(id)s\t%(title)s\t%(duration)s",
            url,
        ],
        timeout=180,
    )
    rows = []
    for line in proc.stdout.splitlines():
        parts = line.split("\t")
        if len(parts) < 2 or len(parts[0]) != 11:
            continue
        dur = 0.0
        if len(parts) > 2 and parts[2] not in {"NA", "None", ""}:
            try:
                dur = float(parts[2])
            except ValueError:
                dur = 0.0
        if dur and (dur < 8 or dur > 90):
            continue
        rows.append({"id": parts[0], "title": parts[1], "duration": dur})
    return rows


def fetch_caption(video_id: str, dest_dir: Path) -> str:
    dest_dir.mkdir(parents=True, exist_ok=True)
    existing = sorted(dest_dir.glob(f"{video_id}*.vtt"))
    if existing:
        preferred = [path for path in existing if ".en" in path.name]
        return (preferred or existing)[0].read_text(encoding="utf-8", errors="replace")
    run(
        [
            str(YD),
            "--js-runtimes",
            "node",
            "--remote-components",
            "ejs:github",
            "--cookies",
            str(CK),
            "--skip-download",
            "--write-auto-sub",
            "--sub-langs",
            "en.*",
            "--sub-format",
            "vtt",
            "-o",
            str(dest_dir / video_id),
            f"https://www.youtube.com/watch?v={video_id}",
        ],
        timeout=120,
    )
    found = list(dest_dir.glob(f"{video_id}*.vtt"))
    if not found:
        return ""
    return found[0].read_text(encoding="utf-8", errors="replace")


def _clock(token: str) -> float:
    h, m, s = token.split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


def words_from_vtt(text: str) -> list[list[float]]:
    words: list[list[float]] = []
    tagged = re.findall(r"<(\d\d:\d\d:\d\d\.\d+)><c>([^<]+)</c>", text)
    if tagged:
        stamps = []
        for stamp, raw in tagged:
            token = re.sub(r"\s+", " ", raw).strip()
            if token:
                stamps.append(_clock(stamp))
        for index, start in enumerate(stamps):
            nxt = stamps[index + 1] if index + 1 < len(stamps) else start + 0.4
            gap = nxt - start
            # YouTube only stamps word starts. A long gap is a pause, not a long word.
            end = start + min(0.32, gap * 0.45) if gap >= 0.45 else min(nxt, start + 0.4)
            if end > start + 0.04:
                words.append([round(start, 3), round(end, 3)])
        return words
    for block in re.split(r"\n\n+", text):
        match = re.search(
            r"(\d\d:\d\d:\d\d\.\d+)\s+-->\s+(\d\d:\d\d:\d\d\.\d+)",
            block,
        )
        if not match:
            continue
        start, end = _clock(match.group(1)), _clock(match.group(2))
        body = re.sub(r"<[^>]+>", "", block)
        body = "\n".join(line for line in body.splitlines() if "-->" not in line and not line.startswith("WEBVTT"))
        if re.search(r"[A-Za-z]", body) and end > start:
            words.append([round(start, 3), round(end, 3)])
    return words


def tokens(title: str, vtt: str) -> Counter:
    plain = re.sub(r"<[^>]+>", " ", vtt)
    plain = re.sub(r"[^a-z0-9\s]", " ", (title + " " + plain).lower())
    return Counter(tok for tok in plain.split() if len(tok) > 2 and tok not in STOP)


def idf_weight(docs: list[Counter]) -> dict[str, float]:
    n = max(1, len(docs))
    df: Counter = Counter()
    for doc in docs:
        df.update(doc.keys())
    return {term: math.log((n + 1) / (freq + 1)) + 1.0 for term, freq in df.items()}


def weight(doc: Counter, weights: dict[str, float]) -> Counter:
    return Counter({term: count * weights.get(term, 1.0) for term, count in doc.items()})


def cosine(a: Counter, b: Counter) -> float:
    if not a or not b:
        return 0.0
    keys = set(a) & set(b)
    dot = sum(a[k] * b[k] for k in keys)
    na = math.sqrt(sum(v * v for v in a.values()))
    nb = math.sqrt(sum(v * v for v in b.values()))
    if na == 0 or nb == 0:
        return 0.0
    return dot / (na * nb)


def rare_overlap(a: Counter, b: Counter, df: Counter, cap: int = 6) -> tuple[float, list[str]]:
    shared = [term for term in set(a) & set(b) if df[term] <= cap and len(term) > 3]
    if len(shared) < 2:
        return 0.0, []
    score = sum((a[term] + b[term]) * (1.0 / df[term]) for term in shared)
    shared.sort(key=lambda term: -(a[term] + b[term]))
    return score, shared[:8]


def shortlist(left: list[dict], right: list[dict], n: int = 6) -> list[tuple[dict, dict, float]]:
    df: Counter = Counter()
    for row in left + right:
        df.update(row["bow"].keys())
    pairs = []
    for a in left:
        for b in right:
            score, terms = rare_overlap(a["bow"], b["bow"], df)
            if score <= 0:
                continue
            pairs.append((score, a, b, terms))
    pairs.sort(key=lambda row: -row[0])
    used_a: set[str] = set()
    used_b: set[str] = set()
    picked = []
    for score, a, b, terms in pairs:
        if a["id"] in used_a or b["id"] in used_b:
            continue
        used_a.add(a["id"])
        used_b.add(b["id"])
        a["overlap"] = terms
        b["overlap"] = terms
        picked.append((a, b, score))
        print(f"pair {score:.1f} {terms} | {a['title'][:42]} || {b['title'][:42]}", flush=True)
        if len(picked) >= n:
            break
    return picked


def download_mp4(video_id: str, dest: Path) -> None:
    if dest.is_file() and dest.stat().st_size > 100_000:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    proc = run(
        [
            str(YD),
            "--js-runtimes",
            "node",
            "--remote-components",
            "ejs:github",
            "--cookies",
            str(CK),
            "-f",
            "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720]/b",
            "--merge-output-format",
            "mp4",
            "--no-playlist",
            "-o",
            str(dest),
            f"https://www.youtube.com/watch?v={video_id}",
        ],
        timeout=300,
    )
    if not dest.is_file():
        raise RuntimeError(proc.stderr[-400:])


def normalize(src: Path, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_file():
        return
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(src), "-t", "55",
        "-vf", "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
        "-map", "0:v:0", "-map", "0:a:0?", "-c:a", "aac", "-b:a", "128k",
        str(dest),
    ]
    if subprocess.run(cmd).returncode != 0:
        subprocess.run(cmd[:-6] + ["-an", dest.name and str(dest)], check=True)


def remix(job: str, pool: str, a: tuple, b: tuple) -> None:
    out = ROOT / "data" / "remixes" / job
    out.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            str(PY), "-m", "engine.remix",
            "--job-id", job,
            "--creator-a-id", a[0], "--creator-a-dir", str(CORPUS / pool / a[0]),
            "--creator-a-name", a[1], "--creator-a-handle", a[2],
            "--creator-b-id", b[0], "--creator-b-dir", str(CORPUS / pool / b[0]),
            "--creator-b-name", b[1], "--creator-b-handle", b[2],
            "--style", "montage",
            "--cache-dir", str(CACHE),
            "--out-dir", str(out),
            "--progress-file", str(out / "status.json"),
        ],
        cwd=ROOT / "video-engine",
        check=True,
    )


def prepare_pair(name: str) -> None:
    (a_id, a_name, a_handle, a_url), (b_id, b_name, b_handle, b_url) = PAIRS[name]
    cap_root = ROOT / "data" / "shorts" / "captions" / name
    catalog = []
    for creator, url in ((a_id, a_url), (b_id, b_url)):
        print(f"list {creator}", flush=True)
        rows = list_recent(url, 50)
        if len(rows) < 12 and url.endswith("/shorts"):
            rows = list_recent(url[: -len("/shorts")] + "/videos", 50)
        print(f"  {len(rows)} candidates", flush=True)
        for row in rows:
            vtt = fetch_caption(row["id"], cap_root / creator)
            row["creator"] = creator
            row["words"] = words_from_vtt(vtt)
            row["bow"] = tokens(row["title"], vtt)
            row["captionChars"] = len(vtt)
        catalog.append(rows)
    picked = shortlist(catalog[0], catalog[1], 6)
    if len(picked) < 4:
        raise SystemExit(f"Only {len(picked)} similar pairs for {name}")
    manifest = []
    for creator in (a_id, b_id):
        (CORPUS / name / creator).mkdir(parents=True, exist_ok=True)
        for old in (CORPUS / name / creator).glob("clip_*"):
            old.unlink()
    index = {a_id: 1, b_id: 1}
    seen = set()
    for left, right, score in picked:
        print(f"download {left['id']} {right['id']}", flush=True)
        for row in (left, right):
            if row["id"] in seen:
                continue
            seen.add(row["id"])
            raw = RAW / name / row["creator"] / f"{row['id']}.mp4"
            download_mp4(row["id"], raw)
            n = index[row["creator"]]
            index[row["creator"]] += 1
            dest = CORPUS / name / row["creator"] / f"clip_{n:02d}.mp4"
            normalize(raw, dest)
            words = [w for w in row["words"] if w[1] <= 55]
            dest.with_suffix(".words.json").write_text(json.dumps(words), encoding="utf-8")
            manifest.append({"creator": row["creator"], "id": row["id"], "title": row["title"], "score": score, "clip": dest.name})
    (CORPUS / name / "shortlist.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    if "--pool-only" in sys.argv:
        print(f"pool ready {name}", flush=True)
        return
    print("rendering", name, flush=True)
    remix(f"yt-{name}-30", name, (a_id, a_name, a_handle), (b_id, b_name, b_handle))


def main() -> None:
    which = [arg for arg in sys.argv[1:] if not arg.startswith("--")] or ["comedy"]
    for name in which:
        prepare_pair(name)


if __name__ == "__main__":
    main()
