"""Standalone Remix Worker (runs anywhere ffmpeg + OpenCV + PySceneDetect are installed).

Claims queued or stale (>20 min) jobs from `public.remix_jobs` using `FOR UPDATE SKIP LOCKED`,
fences completion updates by `started_at`, closes DB connections before invoking FFmpeg,
and writes the finished MP4 + timeline JSON back into `public.remix_jobs`.

Usage:
    DATABASE_URL=postgresql://... python -m worker.remix_worker
    DATABASE_URL=postgresql://... python -m worker.remix_worker --once
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row


log = logging.getLogger("cameo.remix_worker")
REPO_ROOT = Path(__file__).resolve().parents[1]
ENGINE_ROOT = REPO_ROOT / "video generation" / "video-engine"
VIDEO_GEN_ROOT = REPO_ROOT / "video generation"


def _connect(database_url: str):
    sslmode = conninfo_to_dict(database_url).get("sslmode", "require")
    return psycopg.connect(
        database_url, sslmode=sslmode, connect_timeout=10, row_factory=dict_row
    )


def claim_next_job(connection) -> tuple[dict, object] | None:
    """Atomically claim one queued or stale (>20m) remix job using FOR UPDATE SKIP LOCKED."""
    row = connection.execute(
        """
        with candidate as (
            select match_id
            from public.remix_jobs
            where status = 'queued'
               or (status = 'running' and (started_at is null or started_at < now() - interval '20 minutes'))
            order by created_at asc
            limit 1
            for update skip locked
        )
        update public.remix_jobs j
        set status = 'running',
            error = null,
            started_at = now(),
            finished_at = null
        from candidate
        where j.match_id = candidate.match_id
        returning j.match_id, j.started_at
        """
    ).fetchone()
    if row is None:
        return None
    match = connection.execute(
        "select * from public.matches where id = %s",
        (row["match_id"],),
    ).fetchone()
    return (match, row["started_at"]) if match else None


def write_member_clips(connection, member_id, folder: Path, max_clips: int = 8) -> int:
    rows = connection.execute(
        """
        select external_id, media
        from public.member_source_videos
        where member_id = %s
        order by published_at desc nulls last, fetched_at desc
        limit %s
        """,
        (member_id, max_clips),
    ).fetchall()
    written = 0
    for idx, row in enumerate(rows, start=1):
        if not row["media"]:
            continue
        (folder / f"clip_{idx:02d}.mp4").write_bytes(bytes(row["media"]))
        written += 1
    return written


def render_match(database_url: str, match: dict) -> tuple[bytes, dict]:
    with tempfile.TemporaryDirectory(prefix="cameo-remix-") as tmp:
        root = Path(tmp)

        # Fetch members and write source clips, then IMMEDIATELY close DB connection before FFmpeg runs
        with _connect(database_url) as conn:
            members = conn.execute(
                """
                select m.id, c.username, c.name
                from public.member_profiles m
                join public.creators c on c.id = m.creator_id
                where m.id = any(%s)
                order by m.id
                """,
                ([match["member_a_id"], match["member_b_id"]],),
            ).fetchall()
            if len(members) != 2:
                raise RuntimeError("Match is missing a member.")

            for idx, member in enumerate(members):
                folder = root / f"creator-{idx}"
                folder.mkdir()
                count = write_member_clips(conn, member["id"], folder)
                if count < 1:
                    raise RuntimeError(f"@{member['username']} has no saved source videos yet.")
                member["video_dir"] = folder

        # DB connection is now closed while FFmpeg/OpenCV runs
        if str(ENGINE_ROOT) not in sys.path:
            sys.path.insert(0, str(ENGINE_ROOT))
        from engine.pipeline import run_remix

        out_dir = root / "out"
        result = run_remix(
            job_id=str(match["id"]),
            creator_a={
                "id": str(members[0]["id"]),
                "name": members[0]["name"] or members[0]["username"],
                "handle": f"@{members[0]['username']}",
                "videoDir": str(members[0]["video_dir"]),
            },
            creator_b={
                "id": str(members[1]["id"]),
                "name": members[1]["name"] or members[1]["username"],
                "handle": f"@{members[1]['username']}",
                "videoDir": str(members[1]["video_dir"]),
            },
            style_name="montage",
            soundtrack=None,
            cache_dir=root / "cache",
            out_dir=out_dir,
            repo_root=VIDEO_GEN_ROOT,
        )
        video = out_dir / "remix.mp4"
        if not video.is_file():
            raise RuntimeError(result.get("message") or "Remix engine did not produce remix.mp4.")
        return video.read_bytes(), {
            "qc": result.get("qc"),
            "matchTypes": result.get("matchTypes"),
        }


def process_one(database_url: str) -> bool:
    with _connect(database_url) as conn:
        claimed = claim_next_job(conn)
        conn.commit()

    if claimed is None:
        return False

    match, started_at = claimed
    match_id = match["id"]
    log.info("Claimed remix job for match %s", match_id)
    try:
        mp4_bytes, timeline = render_match(database_url, match)
    except Exception as exc:
        log.exception("Remix failed for match %s", match_id)
        with _connect(database_url) as conn:
            conn.execute(
                """
                update public.remix_jobs
                set status = 'failed', error = %s, finished_at = now()
                where match_id = %s and status = 'running' and started_at = %s
                """,
                (str(exc)[:300], match_id, started_at),
            )
            conn.commit()
        return True

    with _connect(database_url) as conn:
        conn.execute(
            """
            update public.remix_jobs
            set status = 'ready', error = null, output = %s, timeline = %s::jsonb, finished_at = now()
            where match_id = %s and status = 'running' and started_at = %s
            """,
            (mp4_bytes, json.dumps(timeline), match_id, started_at),
        )
        conn.commit()
    log.info("Completed remix for match %s (%d bytes)", match_id, len(mp4_bytes))
    return True


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    parser = argparse.ArgumentParser(description="CAMEO standalone FFmpeg remix worker.")
    parser.add_argument("--once", action="store_true", help="Process at most one job and exit.")
    parser.add_argument("--poll-seconds", type=float, default=5.0, help="Idle poll interval.")
    args = parser.parse_args(argv)

    if not shutil.which("ffmpeg"):
        log.error("ffmpeg binary not found on PATH. Install ffmpeg before running remix_worker.")
        return 1

    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        log.error("DATABASE_URL is not set.")
        return 1

    if args.once:
        process_one(database_url)
        return 0

    log.info("Remix worker started (polling every %.1fs)", args.poll_seconds)
    while True:
        try:
            did_work = process_one(database_url)
        except Exception:
            log.exception("Transient worker loop error; retrying after %.1fs", args.poll_seconds)
            did_work = False
        if not did_work:
            time.sleep(args.poll_seconds)


if __name__ == "__main__":
    raise SystemExit(main())
