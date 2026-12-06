"""Queue a remix when two members match, using the videos saved at account link.

See docs/remix.md for the host requirements, routes, and retry rules. The worker
threads live in this process: one render at a time, and the wait list is memory
only. A restart does not lose the database row. The next status read claims a
queued, failed, or stale running job again.
"""

from __future__ import annotations

import json
import logging
import sys
import tempfile
import threading
from pathlib import Path

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from backend.auth import AuthUser, get_current_user
from backend.sessions import database


router = APIRouter()
log = logging.getLogger(__name__)
CurrentUser = Annotated[AuthUser, Depends(get_current_user)]
_running: set[str] = set()
_waiting: list[str] = []
_lock = threading.Lock()
_slots = threading.BoundedSemaphore(1)
ENGINE_ROOT = Path(__file__).resolve().parents[1] / "video generation" / "video-engine"
REPO_ROOT = ENGINE_ROOT.parent


def enqueue(connection, match_id) -> None:
    connection.execute("""
        insert into public.remix_jobs (match_id, status)
        values (%s, 'queued')
        on conflict (match_id) do nothing
    """, (match_id,))


def kick(match_id) -> None:
    key = str(match_id)
    with _lock:
        if key in _running or key in _waiting:
            return
        if not _slots.acquire(blocking=False):
            _waiting.append(key)
            return
        _running.add(key)
    _start(key)


def _start(key: str) -> None:
    thread = threading.Thread(target=_safe_run, args=(key,), name=f"remix-{key[:8]}", daemon=True)
    thread.start()


def _safe_run(match_id: str) -> None:
    try:
        _run(match_id)
    finally:
        nxt = None
        with _lock:
            _running.discard(match_id)
            if _waiting:
                nxt = _waiting.pop(0)
                _running.add(nxt)
            else:
                _slots.release()
        if nxt:
            _start(nxt)


def _run(match_id: str) -> None:
    with database() as connection:
        job = connection.execute("""
            update public.remix_jobs
            set status = 'running', error = null, started_at = now(), finished_at = null
            where match_id = %s and (
                status in ('queued', 'failed')
                or (status = 'running' and (started_at is null or started_at < now() - interval '20 minutes'))
            )
            returning match_id
        """, (match_id,)).fetchone()
        if job is None:
            return
        match = connection.execute("select * from public.matches where id = %s", (match_id,)).fetchone()
    try:
        output, timeline = render_match(match)
    except Exception:
        log.exception("Remix failed for match %s", match_id)
        message = "Remix failed. It will run again after more videos are saved."
        with database() as connection:
            connection.execute("""
                update public.remix_jobs
                set status = 'failed', error = %s, finished_at = now()
                where match_id = %s
            """, (message, match_id))
        return
    with database() as connection:
        connection.execute("""
            update public.remix_jobs
            set status = 'ready', error = null, output = %s, timeline = %s::jsonb, finished_at = now()
            where match_id = %s
        """, (output, json.dumps(timeline), match_id))


def render_match(match: dict) -> tuple[bytes, dict]:
    with database() as connection:
        members = connection.execute("""
            select m.id, c.username, c.name
            from public.member_profiles m
            join public.creators c on c.id = m.creator_id
            where m.id = any(%s)
            order by m.id
        """, ([match["member_a_id"], match["member_b_id"]],)).fetchall()
    if len(members) != 2:
        raise RuntimeError("Match is missing a member.")
    with tempfile.TemporaryDirectory(prefix="cameo-remix-") as temp:
        root = Path(temp)
        for index, member in enumerate(members):
            folder = root / f"creator-{index}"
            folder.mkdir()
            written = _write_library(member["id"], folder)
            if written < 1:
                raise RuntimeError(f"@{member['username']} has no saved videos yet.")
            member["video_dir"] = folder
        if str(ENGINE_ROOT) not in sys.path:
            sys.path.insert(0, str(ENGINE_ROOT))
        from engine.pipeline import run_remix

        out = root / "out"
        result = run_remix(
            job_id=str(match["id"]),
            creator_a={"id": str(members[0]["id"]), "name": members[0]["name"], "handle": f"@{members[0]['username']}", "videoDir": str(members[0]["video_dir"])},
            creator_b={"id": str(members[1]["id"]), "name": members[1]["name"], "handle": f"@{members[1]['username']}", "videoDir": str(members[1]["video_dir"])},
            style_name="montage",
            soundtrack=None,
            cache_dir=root / "cache",
            out_dir=out,
            repo_root=REPO_ROOT,
        )
        video = out / "remix.mp4"
        if not video.is_file():
            raise RuntimeError(result.get("message") or "Remix did not produce a video.")
        return video.read_bytes(), {"qc": result.get("qc"), "matchTypes": result.get("matchTypes")}


def _write_library(member_id, folder: Path) -> int:
    with database() as connection:
        rows = connection.execute("""
            select external_id, media
            from public.member_source_videos
            where member_id = %s
            order by published_at desc nulls last, fetched_at desc
            limit 8
        """, (member_id,)).fetchall()
    count = 0
    for index, row in enumerate(rows, start=1):
        target = folder / f"clip_{index:02d}.mp4"
        target.write_bytes(row["media"])
        count += 1
    return count


@router.get("/matches/{match_id}/remix")
def remix_status(match_id: UUID, user: CurrentUser):
    with database() as connection:
        match = connection.execute("select * from public.matches where id = %s", (match_id,)).fetchone()
        if match is None or user.id not in (match["member_a_id"], match["member_b_id"]):
            raise HTTPException(404, "Match not found.")
        job = connection.execute("""
            select status, error,
                   status = 'running' and (started_at is null or started_at < now() - interval '20 minutes') as stale
            from public.remix_jobs where match_id = %s
        """, (match_id,)).fetchone()
    if job is None:
        with database() as connection:
            enqueue(connection, match_id)
        kick(match_id)
        return {"match_id": str(match_id), "status": "queued", "error": None}
    stale = job["status"] == "running" and job.get("stale")
    if job["status"] in ("queued", "failed") or stale:
        kick(match_id)
    return {"match_id": str(match_id), "status": job["status"], "error": job["error"]}


@router.get("/matches/{match_id}/remix/video")
def remix_video(match_id: UUID, user: CurrentUser):
    with database() as connection:
        match = connection.execute("select * from public.matches where id = %s", (match_id,)).fetchone()
        if match is None or user.id not in (match["member_a_id"], match["member_b_id"]):
            raise HTTPException(404, "Match not found.")
        job = connection.execute("""
            select status, output from public.remix_jobs where match_id = %s
        """, (match_id,)).fetchone()
    if job is None or job["status"] != "ready" or not job["output"]:
        raise HTTPException(404, "Remix is not ready.")
    response = Response(content=bytes(job["output"]), media_type="video/mp4")
    response.headers["Cache-Control"] = "no-store"
    return response
