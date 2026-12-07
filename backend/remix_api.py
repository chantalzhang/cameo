"""Lightweight, serverless-safe Remix API for Vercel / FastAPI.

Contains ZERO heavy media dependencies (no ffmpeg, OpenCV, NumPy, or PySceneDetect).
All heavy video rendering runs out-of-process in `worker/remix_worker.py`.
Streams MP4 byte slices directly via Postgres `substring()` with 2 MB max Range chunks
so videos larger than Vercel's 4.5 MB buffered payload limit play smoothly in Chrome & Safari.
"""

from __future__ import annotations

import re
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response, StreamingResponse

from backend.auth import AuthUser, get_current_user
from backend.sessions import database


router = APIRouter()
CurrentUser = Annotated[AuthUser, Depends(get_current_user)]

_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")
MAX_RANGE_CHUNK = 2 * 1024 * 1024  # 2 MB per 206 chunk (well under Vercel's 4.5 MB limit)


def enqueue_remix(connection, match_id) -> None:
    """Insert a queued remix job inside the match creation transaction."""
    connection.execute(
        """
        insert into public.remix_jobs (match_id, status)
        values (%s, 'queued')
        on conflict (match_id) do nothing
        """,
        (match_id,),
    )


def attach_remix_trailers(connection, matches: list[dict]) -> list[dict]:
    """Attach `trailer` status derived from `public.remix_jobs` onto match dicts.

    Preserves an already-ready external trailer, but allows `public.remix_jobs`
    to populate or supersede a non-ready external trailer.
    """
    if not matches:
        return matches

    match_ids = [m["id"] for m in matches]
    rows = connection.execute(
        """
        select match_id, status,
               (output is not null and octet_length(output) > 0) as has_output,
               (finished_at is null or finished_at <= now()) as is_released
        from public.remix_jobs
        where match_id = any(%s)
        """,
        (match_ids,),
    ).fetchall()
    by_match = {r["match_id"]: r for r in rows}

    for match in matches:
        existing = match.get("trailer")
        if isinstance(existing, dict) and existing.get("status") == "ready":
            continue
        job = by_match.get(match["id"])
        if job is None:
            if existing is None:
                match["trailer"] = None
        elif job["status"] == "ready" and job["has_output"] and job["is_released"]:
            match["trailer"] = {
                "status": "ready",
                "video_url": f"/fastapi/matches/{match['id']}/remix/video",
                "poster_url": None,
            }
        elif job["status"] in ("queued", "running") or (job["status"] == "ready" and not job["is_released"]):
            match["trailer"] = {"status": "processing"}
        else:
            match["trailer"] = {"status": "failed"}
    return matches


def parse_byte_range(
    range_header: str | None, total_size: int, *, max_chunk: int = MAX_RANGE_CHUNK
) -> tuple[int, int] | None:
    """Parse an HTTP Range header (e.g. `bytes=0-1023`) into inclusive `(start, end)`."""
    if not range_header or total_size <= 0:
        return None
    m = _RANGE_RE.match(range_header.strip())
    if not m:
        return None
    start_s, end_s = m.group(1), m.group(2)
    if not start_s and not end_s:
        return None
    if start_s and end_s:
        start, end = int(start_s), int(end_s)
    elif start_s:
        start = int(start_s)
        end = min(total_size - 1, start + max_chunk - 1)
    else:
        suffix = int(end_s)
        if suffix <= 0:
            return None
        start = max(0, total_size - min(suffix, max_chunk))
        end = total_size - 1

    if start < 0 or start >= total_size or end < start:
        return None
    end = min(end, total_size - 1, start + max_chunk - 1)
    return start, end


@router.get("/matches/{match_id}/remix")
def remix_status(match_id: UUID, response: Response, user: CurrentUser):
    response.headers["Cache-Control"] = "private, no-store"
    with database() as connection:
        match = connection.execute(
            "select * from public.matches where id = %s",
            (match_id,),
        ).fetchone()
        if match is None or user.id not in (match["member_a_id"], match["member_b_id"]):
            raise HTTPException(404, "Match not found.")

        job = connection.execute(
            """
            select status, error, timeline,
                   (output is not null and octet_length(output) > 0) as has_output,
                   (finished_at is null or finished_at <= now()) as is_released
            from public.remix_jobs
            where match_id = %s
            """,
            (match_id,),
        ).fetchone()
        if job is None:
            enqueue_remix(connection, match_id)
            return {
                "match_id": str(match_id),
                "status": "running",
                "error": None,
                "video_url": None,
                "timeline": None,
            }

    ready = job["status"] == "ready" and job["has_output"] and job["is_released"]
    effective_status = "running" if (job["status"] == "ready" and not job["is_released"]) else job["status"]
    return {
        "match_id": str(match_id),
        "status": effective_status,
        "error": job["error"],
        "video_url": f"/fastapi/matches/{match_id}/remix/video" if ready else None,
        "timeline": job["timeline"] if ready else None,
    }


@router.api_route("/matches/{match_id}/remix/video", methods=["GET", "HEAD"])
def remix_video(match_id: UUID, request: Request, user: CurrentUser):
    with database() as connection:
        match = connection.execute(
            "select * from public.matches where id = %s",
            (match_id,),
        ).fetchone()
        if match is None or user.id not in (match["member_a_id"], match["member_b_id"]):
            raise HTTPException(404, "Match not found.")

        meta = connection.execute(
            """
            select status, coalesce(octet_length(output), 0) as total_size,
                   (finished_at is null or finished_at <= now()) as is_released
            from public.remix_jobs
            where match_id = %s
            """,
            (match_id,),
        ).fetchone()

        if meta is None or meta["status"] != "ready" or meta["total_size"] <= 0 or not meta["is_released"]:
            raise HTTPException(404, "Remix is not ready.")

        total = int(meta["total_size"])
        if request.method == "HEAD":
            return Response(
                status_code=200,
                media_type="video/mp4",
                headers={
                    "Accept-Ranges": "bytes",
                    "Content-Length": str(total),
                    "Cache-Control": "private, no-store",
                },
            )

        range_header = request.headers.get("range")
        if range_header:
            parsed = parse_byte_range(range_header, total)
            if parsed is None:
                return Response(
                    status_code=416,
                    headers={"Content-Range": f"bytes */{total}"},
                )
            start, end = parsed
            length = end - start + 1
            slice_row = connection.execute(
                "select substring(output from %s for %s) as chunk from public.remix_jobs where match_id = %s",
                (start + 1, length, match_id),
            ).fetchone()
            if not slice_row or slice_row["chunk"] is None:
                raise HTTPException(404, "Remix is not ready.")
            chunk = bytes(slice_row["chunk"])
            return Response(
                content=chunk,
                status_code=206,
                media_type="video/mp4",
                headers={
                    "Accept-Ranges": "bytes",
                    "Content-Range": f"bytes {start}-{end}/{total}",
                    "Content-Length": str(len(chunk)),
                    "Cache-Control": "private, no-store",
                },
            )

    def _stream_chunks():
        offset = 0
        while offset < total:
            size = min(MAX_RANGE_CHUNK, total - offset)
            with database() as conn:
                row = conn.execute(
                    "select substring(output from %s for %s) as chunk from public.remix_jobs where match_id = %s",
                    (offset + 1, size, match_id),
                ).fetchone()
            if not row or not row["chunk"]:
                break
            yield bytes(row["chunk"])
            offset += size

    return StreamingResponse(
        _stream_chunks(),
        status_code=200,
        media_type="video/mp4",
        headers={
            "Accept-Ranges": "bytes",
            "Content-Length": str(total),
            "Cache-Control": "private, no-store",
        },
    )
