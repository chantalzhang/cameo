"""Optional single-call LLM review of the top transitions. Any failure keeps the numeric order."""

from __future__ import annotations

import base64
import json
import os
import urllib.request

import cv2
import numpy as np

ENDPOINT = "https://openrouter.ai/api/v1/chat/completions"
DEFAULT_MODEL = "google/gemini-3.5-flash-lite"
MATCH_TYPES = ("shape", "motion", "color", "dialogue", "contrast")
MAX_CUTS = 15
TIMEOUT_S = 5


def _data_url(image: np.ndarray) -> str:
    ok, buf = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 70])
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode()


def review(cuts: list[dict], cards: list[np.ndarray]) -> tuple[dict[int, dict], str | None]:
    """cuts: dicts with index, scorerType, outText, inText. cards: raw side-by-side frames (no text).
    Returns ({index: verdict}, error)."""
    key = os.environ.get("OPENROUTER_API_KEY")
    if not key:
        return {}, "no OPENROUTER_API_KEY"
    model = os.environ.get("CAMEO_CHAT_MODEL", DEFAULT_MODEL)
    cuts, cards = cuts[:MAX_CUTS], cards[:MAX_CUTS]
    content: list[dict] = [{"type": "text", "text": (
        "You review video cuts. Each cut shows the last frame of the outgoing clip (left) and the first frame "
        "of the incoming clip (right). Judge each cut yourself by looking at the frames. For each cut decide "
        "keep or reject (reject if it looks jarring, incoherent, or the same scene) and name the match type "
        "that really describes it: shape (similar composition/silhouette), motion, color, dialogue (the "
        "boundary words connect), or contrast (no real match). The scorer's label is only a hint and may be "
        'wrong. Reply with JSON only: {"cuts":[{"index":int,"verdict":"keep|reject","matchType":"shape|motion|'
        'color|dialogue|contrast","note":"short"}]}')}]
    for cut, card in zip(cuts, cards):
        content.append({"type": "text", "text": (
            f"Cut {cut['index']}. Scorer label: {cut['scorerType']}. Words before cut: "
            f"{cut['outText'] or '(none)'}. Words after cut: {cut['inText'] or '(none)'}.")})
        content.append({"type": "image_url", "image_url": {"url": _data_url(card)}})
    body = json.dumps({"model": model, "temperature": 0, "messages": [{"role": "user", "content": content}],
                       "response_format": {"type": "json_object"}}).encode()
    req = urllib.request.Request(ENDPOINT, data=body, headers={
        "Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:
            payload = json.loads(resp.read())
        text = payload["choices"][0]["message"]["content"].strip()
        if text.startswith("```"):
            text = text.strip("`").split("\n", 1)[-1]
        parsed = json.loads(text)
        out = {}
        for row in parsed["cuts"]:
            mt = str(row.get("matchType", "")).lower()
            verdict = str(row.get("verdict", "")).lower()
            if mt in MATCH_TYPES and verdict in ("keep", "reject"):
                out[int(row["index"])] = {"verdict": verdict, "matchType": mt, "note": str(row.get("note", ""))[:200],
                                          "model": model}
        return out, None
    except Exception as exc:
        return {}, f"{type(exc).__name__}: {str(exc)[:120]}"


def notes(cuts: list[dict]) -> tuple[dict[int, str], str | None]:
    """Text-only review sentences, run after render and outside the timed path."""
    key = os.environ.get("OPENROUTER_API_KEY")
    if not key:
        return {}, "no OPENROUTER_API_KEY"
    model = os.environ.get("CAMEO_CHAT_MODEL", DEFAULT_MODEL)
    lines = [f"Cut {c['index']}: label {c['type']}, shape {c['signals']['shape']}, color {c['signals']['color']}, "
             f"motion {c['signals']['motion']}, dialogue {c['signals']['dialogue']}, visual {c['visual']}, "
             f"words out '{c['transcript']['outgoing']}' in '{c['transcript']['incoming']}'" for c in cuts]
    prompt = ("For each cut write one sentence for a human reviewer. Only describe the signal given as the label; "
              "never claim another match type. Reply JSON only: {\"notes\":[{\"index\":int,\"sentence\":str}]}\n"
              + "\n".join(lines))
    body = json.dumps({"model": model, "temperature": 0, "messages": [{"role": "user", "content": prompt}],
                       "response_format": {"type": "json_object"}}).encode()
    req = urllib.request.Request(ENDPOINT, data=body, headers={
        "Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S * 3) as resp:
            text = json.loads(resp.read())["choices"][0]["message"]["content"].strip()
        if text.startswith("```"):
            text = text.strip("`").split("\n", 1)[-1]
        return {int(r["index"]): str(r["sentence"])[:300] for r in json.loads(text)["notes"]}, None
    except Exception as exc:
        return {}, f"{type(exc).__name__}: {str(exc)[:120]}"
