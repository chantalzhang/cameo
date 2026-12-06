"""Optional one-shot visual notes. Failures keep the deterministic explanation.

The API key is read from the environment and sent only as an Authorization
header. It is never written into logs, progress files, or exceptions.
"""

from __future__ import annotations

import base64
import json
import os
import urllib.request
from pathlib import Path

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
DEFAULT_MODEL = "google/gemini-3.5-flash-lite"
MAX_PAIRS = 8


def parse_descriptions(text: str, count: int) -> list[str] | None:
    if not text or count <= 0:
        return None
    start = text.find("{")
    end = text.rfind("}")
    blob = text
    if start >= 0 and end > start:
        blob = text[start : end + 1]
    try:
        payload = json.loads(blob)
    except json.JSONDecodeError:
        start = text.find("[")
        end = text.rfind("]")
        if start < 0 or end <= start:
            return None
        try:
            payload = json.loads(text[start : end + 1])
        except json.JSONDecodeError:
            return None
    if isinstance(payload, dict):
        values = payload.get("descriptions")
    elif isinstance(payload, list):
        values = payload
    else:
        return None
    if not isinstance(values, list) or len(values) != count:
        return None
    cleaned = []
    for value in values:
        sentence = " ".join(str(value).split())
        if not sentence:
            return None
        cleaned.append(sentence)
    return cleaned


def merge_explanations(connections: list[dict], descriptions: list[str] | None) -> list[dict]:
    """Append one sentence per connection. A length mismatch leaves text unchanged."""
    if not descriptions or len(descriptions) != len(connections):
        return connections
    merged = []
    for connection, description in zip(connections, descriptions):
        item = dict(connection)
        sentence = " ".join(str(description).split())
        if sentence:
            base = item.get("explanation") or ""
            if base and not base.endswith("."):
                base += "."
            item["explanation"] = (base + " " + sentence).strip()
        merged.append(item)
    return merged


def _image_part(path: Path) -> dict:
    data = base64.b64encode(path.read_bytes()).decode("ascii")
    return {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{data}"}}


def _message_text(payload: dict) -> str:
    content = payload["choices"][0]["message"]["content"]
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict) and block.get("type") in {"text", "output_text"}:
                parts.append(str(block.get("text") or ""))
        return "\n".join(parts)
    return str(content)


def enrich_connections(connections: list[dict]) -> list[dict]:
    """One chat-completions call. Any error leaves explanations unchanged."""
    api_key = os.environ.get("OPENROUTER_API_KEY")
    if not api_key or not connections:
        return connections
    model = os.environ.get("CAMEO_CHAT_MODEL") or DEFAULT_MODEL
    chosen = connections[:MAX_PAIRS]
    lines = [
        "You are describing an edit that already exists.",
        "For each numbered pair, the match type is already chosen.",
        "Write one factual sentence about what is visibly similar, agreeing with that match type.",
        "Do not rename the match type and do not claim a different kind of match.",
        'Return JSON only: {"descriptions": ["...", ...]} with one string per pair.',
    ]
    content: list[dict] = [{"type": "text", "text": "\n".join(lines)}]
    for index, connection in enumerate(chosen, start=1):
        content.append(
            {
                "type": "text",
                "text": (
                    f"Pair {index}: matchType={connection.get('matchType')}. "
                    "The next image is the outgoing frame and the one after is the incoming frame."
                ),
            }
        )
        try:
            content.append(_image_part(Path(connection["outgoingFrame"])))
            content.append(_image_part(Path(connection["incomingFrame"])))
        except OSError:
            return connections
    body = json.dumps(
        {
            "model": model,
            "temperature": 0.2,
            "messages": [{"role": "user", "content": content}],
        }
    ).encode("utf-8")
    request = urllib.request.Request(
        OPENROUTER_URL,
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            raw = response.read(2_000_000)
        payload = json.loads(raw.decode("utf-8"))
        text = _message_text(payload)
    except Exception:
        return connections
    descriptions = parse_descriptions(text, len(chosen))
    if descriptions is None:
        return connections
    merged = merge_explanations(chosen, descriptions)
    if len(connections) > len(chosen):
        merged.extend(dict(item) for item in connections[len(chosen) :])
    return merged
