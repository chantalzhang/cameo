"""Annotate, split, and serialize an edit decision list."""

from __future__ import annotations

import copy
import shutil
from pathlib import Path

from engine.styles import TITLE_DURATION


def annotate(seq: list[dict], score_fn) -> list[dict]:
    clips = copy.deepcopy(seq)
    for index, clip in enumerate(clips):
        if index == 0:
            clip["matchType"] = None
            clip["transitionScore"] = None
            clip["transition"] = None
            continue
        result = score_fn(clips[index - 1], clip)
        clip["matchType"] = result["matchType"]
        clip["transitionScore"] = result["score"]
        clip["transition"] = result
    return clips


def body_duration(clips: list[dict]) -> float:
    total = 0.0
    index = 0
    while index < len(clips):
        group = clips[index].get("splitGroup")
        if group and index + 1 < len(clips) and clips[index + 1].get("splitGroup") == group:
            total += min(float(clips[index]["duration"]), float(clips[index + 1]["duration"]))
            index += 2
        else:
            total += float(clips[index]["duration"])
            index += 1
    return total


def apply_split(clips: list[dict]) -> bool:
    """Turn the strongest adjacent pair into one side-by-side segment."""
    if len(clips) < 2:
        return False
    best_index = None
    best_score = -1.0
    for index in range(len(clips) - 1):
        if clips[index]["creatorId"] == clips[index + 1]["creatorId"]:
            continue
        score = float(clips[index + 1].get("transitionScore") or 0.0)
        if best_index is None or score > best_score:
            best_index = index
            best_score = score
    if best_index is None:
        return False
    duration = min(float(clips[best_index]["duration"]), float(clips[best_index + 1]["duration"]))
    for clip, layout in ((clips[best_index], "split-left"), (clips[best_index + 1], "split-right")):
        clip["sourceEnd"] = round(float(clip["sourceStart"]) + duration, 3)
        clip["duration"] = round(float(clip["sourceEnd"]) - float(clip["sourceStart"]), 3)
        clip["layout"] = layout
        clip["splitGroup"] = "split-1"
    return True


def maybe_apply_split(clips: list[dict]) -> bool:
    preview = copy.deepcopy(clips)
    if not apply_split(preview):
        return False
    total = body_duration(preview) + TITLE_DURATION
    if 12.0 - 0.05 <= total <= 20.0 + 0.05:
        apply_split(clips)
        return True
    return False


def public_clips(clips: list[dict]) -> list[dict]:
    rows = []
    for clip in clips:
        row = {
            "shotId": clip["id"],
            "creatorId": clip["creatorId"],
            "sourcePath": clip["sourcePath"],
            "sourceStart": round(float(clip["sourceStart"]), 3),
            "sourceEnd": round(float(clip["sourceEnd"]), 3),
            "timelineStart": round(float(clip["timelineStart"]), 3),
            "timelineEnd": round(float(clip["timelineEnd"]), 3),
            "playbackRate": 1.0,
            "matchType": clip.get("matchType"),
            "transitionScore": None if clip.get("transitionScore") is None else round(float(clip["transitionScore"]), 4),
            "layout": clip.get("layout") or "full",
        }
        if clip.get("splitGroup"):
            row["splitGroup"] = clip["splitGroup"]
        rows.append(row)
    return rows


def _safe(text: str) -> str:
    cleaned = []
    for char in str(text):
        if char.isalnum() or char in "._-":
            cleaned.append(char)
        else:
            cleaned.append("_")
    token = "".join(cleaned).strip("._") or "clip"
    return token[:60]


def build_connections(clips: list[dict], creator_a: str, creator_b: str, out_dir: Path) -> list[dict]:
    frames_dir = out_dir / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)
    connections = []
    for index in range(len(clips) - 1):
        outgoing = clips[index]
        incoming = clips[index + 1]
        result = incoming.get("transition") or {}
        copied = {}
        for clip, outgoing_side, label in (
            (outgoing, True, "out"),
            (incoming, False, "in"),
        ):
            source = Path(clip["exitFrame"] if outgoing_side else clip["entryFrame"])
            name = f"{index:02d}_{_safe(clip['creatorId'])}_{label}.jpg"
            dest = frames_dir / name
            shutil.copy2(source, dest)
            timestamp = clip.get("exitTime") if outgoing_side else clip.get("entryTime")
            if timestamp is None:
                timestamp = clip["sourceEnd"] if outgoing_side else clip["sourceStart"]
            copied[label] = {
                "creatorId": clip["creatorId"],
                "frame": dest.relative_to(out_dir).as_posix(),
                "absolute": str(dest.resolve()),
                "timestamp": round(float(timestamp), 3),
                "video": clip["sourcePath"],
            }
        by_id = {
            outgoing["creatorId"]: copied["out"],
            incoming["creatorId"]: copied["in"],
        }
        connections.append(
            {
                "matchType": result.get("matchType"),
                "score": result.get("score"),
                "componentScores": result.get("componentScores") or {},
                "explanation": result.get("explanation") or "",
                "fromCreatorId": outgoing["creatorId"],
                "toCreatorId": incoming["creatorId"],
                "timelineCut": None if incoming.get("timelineStart") is None else round(float(incoming["timelineStart"]), 3),
                "creatorA": _public_side(by_id.get(creator_a)),
                "creatorB": _public_side(by_id.get(creator_b)),
                "outgoingFrame": copied["out"]["absolute"],
                "incomingFrame": copied["in"]["absolute"],
            }
        )
    return connections


def _public_side(side: dict | None) -> dict | None:
    if side is None:
        return None
    return {
        "creatorId": side["creatorId"],
        "frame": side["frame"],
        "timestamp": side["timestamp"],
        "video": side["video"],
    }


def connections_for_disk(connections: list[dict]) -> list[dict]:
    cleaned = []
    for connection in connections:
        item = dict(connection)
        item.pop("outgoingFrame", None)
        item.pop("incomingFrame", None)
        cleaned.append(item)
    return cleaned
