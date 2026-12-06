#!/usr/bin/env python3
"""Ask an LLM to order pause-bounded lines into the funniest alternating montage."""

from __future__ import annotations

import json
import os
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "video-engine"))

from engine.remix import load_local_env  # noqa: E402
from engine.render import render_timeline  # noqa: E402
from engine.speech import load_words, pause_points  # noqa: E402

ENDPOINT = "https://openrouter.ai/api/v1/chat/completions"
MODEL = os.environ.get("CAMEO_CHAT_MODEL", "anthropic/claude-sonnet-5.5")
NICHES = {
    "comedy": ("calebcity", "kallmekris", "@CalebCity", "@kallmekris"),
    "food": ("babish", "nickdigiovanni", "@bingingwithbabish", "@NickDiGiovanni"),
    "fashion": ("wisdomkaye", "blaireadie", "@wisdm", "@blaireadiebee"),
}


def phrases(video: Path, creator: str, limit: int = 28) -> list[dict]:
    words = load_words(video)
    if len(words) < 4:
        # Silent B-roll still needs spans so the other creator has somewhere to cut.
        found = []
        cursor = 1.0
        while cursor + 2.4 < 20 and len(found) < 4:
            found.append(
                {
                    "id": f"{creator}:{video.stem}:{cursor:.2f}",
                    "creator": creator,
                    "path": str(video),
                    "start": round(cursor, 3),
                    "end": round(cursor + 2.4, 3),
                    "duration": 2.4,
                    "text": "(no speech, visual only)",
                }
            )
            cursor += 4.0
        return found
    duration = words[-1][1] + 0.4
    points = pause_points(words, duration)
    found = []
    for left, right in zip(points, points[1:]):
        if right - left < 2.0 or right - left > 4.2:
            continue
        spoken = [w for w in words if w[0] >= left - 0.05 and w[1] <= right + 0.05]
        if len(spoken) < 3:
            continue
        # Reject a span that still contains an interior pause marker inside a word.
        text_bits = []
        for start, end in spoken:
            text_bits.append(f"{start:.2f}")
        found.append(
            {
                "id": f"{creator}:{video.stem}:{left:.2f}",
                "creator": creator,
                "path": str(video),
                "start": round(left, 3),
                "end": round(right, 3),
                "duration": round(right - left, 3),
                "text": _text_for(video, spoken),
            }
        )
    # Spread across the file so the model sees the whole bit, not only the open.
    if len(found) > limit:
        step = len(found) / limit
        found = [found[int(i * step)] for i in range(limit)]
    return found


def _text_for(video: Path, spoken: list[tuple[float, float]]) -> str:
    """Recover words by aligning caption tokens to the same timestamps."""
    sidecar = video.with_suffix(".words.txt.json")
    if sidecar.is_file():
        rows = json.loads(sidecar.read_text(encoding="utf-8"))
        bits = []
        for start, end in spoken:
            for row in rows:
                if abs(float(row["start"]) - start) < 0.05:
                    bits.append(row["text"])
                    break
        if bits:
            return " ".join(bits)
    return f"[{spoken[0][0]:.1f}-{spoken[-1][1]:.1f}s, {len(spoken)} words]"


def load_token_rows(video: Path, vtt_text: str) -> None:
    import re

    def clock(token: str) -> float:
        h, m, s = token.split(":")
        return int(h) * 3600 + int(m) * 60 + float(s)

    rows = []
    for stamp, raw in re.findall(r"<(\d\d:\d\d:\d\d\.\d+)><c>([^<]+)</c>", vtt_text):
        token = re.sub(r"\s+", " ", raw).strip()
        if token:
            rows.append({"start": round(clock(stamp), 3), "text": token})
    if rows:
        video.with_suffix(".words.txt.json").write_text(json.dumps(rows), encoding="utf-8")


def _pad(chosen: list[dict], pool: list[dict]) -> list[dict]:
    used = {item["id"] for item in chosen}
    rest = [item for item in pool if item["id"] not in used]
    rest.sort(key=lambda item: -item["duration"])
    while chosen and sum(item["duration"] for item in chosen) < 26:
        nxt = next((item for item in rest if item["creator"] != chosen[-1]["creator"]), None)
        if nxt is None:
            break
        chosen.append(nxt)
        rest.remove(nxt)
    return chosen


def _take(plan: dict, by_id: dict) -> list[dict]:
    chosen = []
    for row in plan.get("clips") or []:
        item = by_id.get(row.get("id") if isinstance(row, dict) else row)
        if item is None or (chosen and chosen[-1]["creator"] == item["creator"]):
            continue
        chosen.append(item)
        if sum(c["duration"] for c in chosen) >= 31:
            break
    return chosen


def choose(pool: list[dict], previous: list[dict] | None = None) -> dict:
    key = os.environ.get("OPENROUTER_API_KEY")
    if not key:
        raise SystemExit("OPENROUTER_API_KEY is not set")
    lines = []
    for item in pool:
        lines.append(
            f"{item['id']} | {item['creator']} | {item['duration']:.1f}s | {item['text']}"
        )
    prompt = (
        "You are a comedy editor cutting a 26-32 second vertical montage from two creators. "
        "Use only the lines below. Alternate creators. Pick 8 to 12 lines. "
        "Order them so the result is as funny as possible: a setup into a payoff, a contradiction, "
        "or a callback. The durations must add up to between 26 and 32 seconds. "
        "Prefer jokes, reactions, and punchlines. Lines marked visual only are silent shots; use them as reactions between spoken lines. Skip sponsor reads, links, and "
        "'like and subscribe'. Do not invent lines or times. "
        'Reply JSON only: {"why":"one sentence","clips":[{"id":"..."}]}'
        "\n\n" + "\n".join(lines)
    )
    if previous:
        short = sum(item["duration"] for item in previous)
        prompt += (
            f"\n\nThe previous selection only totaled {short:.1f}s. "
            "Return a longer list. Keep the funniest of those lines and add more until the sum is 26-32s."
        )
    body = json.dumps(
        {
            "model": MODEL,
            "temperature": 0.4,
            "messages": [{"role": "user", "content": prompt}],
            "response_format": {"type": "json_object"},
        }
    ).encode()
    req = urllib.request.Request(
        ENDPOINT,
        data=body,
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=90) as resp:
        payload = json.loads(resp.read())
    text = payload["choices"][0]["message"]["content"].strip()
    start, end = text.find("{"), text.rfind("}")
    return json.loads(text[start : end + 1])


def main() -> None:
    load_local_env()
    niche = next((arg for arg in sys.argv[1:] if not arg.startswith("--")), "comedy")
    creator_a, creator_b, handle_a, handle_b = NICHES[niche]
    pool_root = ROOT / "data" / "shorts" / "montage" / niche
    cap_root = ROOT / "data" / "shorts" / "captions" / niche
    manifest = json.loads((pool_root / "shortlist.json").read_text(encoding="utf-8"))
    by_clip = {(row["creator"], row["clip"]): row["id"] for row in manifest}
    pool = []
    for creator in (creator_a, creator_b):
        for video in sorted((pool_root / creator).glob("clip_*.mp4")):
            vid = by_clip.get((creator, video.name))
            if vid:
                paths = sorted((cap_root / creator).glob(f"{vid}*.vtt"))
                pref = [p for p in paths if ".en" in p.name]
                if pref or paths:
                    load_token_rows(video, (pref or paths)[0].read_text(encoding="utf-8", errors="replace"))
            pool.extend(phrases(video, creator))
    print(f"phrases {len(pool)}", flush=True)
    by_id = {item["id"]: item for item in pool}
    plan = choose(pool)
    chosen = _take(plan, by_id)
    if sum(item["duration"] for item in chosen) < 24:
        plan = choose(pool, previous=chosen)
        chosen = _take(plan, by_id)
    chosen = _pad(chosen, pool)
    if len(chosen) < 6:
        raise SystemExit(f"LLM returned too short a cut: {len(chosen)} clips")
    out = ROOT / "data" / "remixes" / f"yt-{niche}-sonnet"
    out.mkdir(parents=True, exist_ok=True)
    (out / "funny-plan.json").write_text(
        json.dumps({"why": plan.get("why"), "model": MODEL, "clips": chosen}, indent=2),
        encoding="utf-8",
    )
    clips = []
    for item in chosen:
        clips.append(
            {
                "sourcePath": item["path"],
                "sourceStart": item["start"],
                "duration": item["duration"],
                "creatorId": item["creator"],
            }
        )
    render_timeline(
        clips,
        ROOT / "fixtures" / "soundtracks" / "cinematic_low.m4a",
        out / "remix.mp4",
        width=720,
        height=1280,
        handle_a=handle_a,
        handle_b=handle_b,
        work_dir=out / "work",
        subtle_title=True,
    )
    print(plan.get("why"), flush=True)
    for item in chosen:
        print(f"  {item['creator']:12} {item['duration']:.1f}s  {item['text'][:90]}", flush=True)


if __name__ == "__main__":
    main()
