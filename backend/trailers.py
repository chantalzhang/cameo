import os
from secrets import compare_digest
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, model_validator

from backend.sessions import database


worker_router = APIRouter(prefix="/internal/trailers")
worker_bearer = HTTPBearer(auto_error=False)


def trailers_enabled():
    return os.environ.get("CAMEO_TRAILERS_ENABLED", "").strip().lower() == "true"


def require_worker(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(worker_bearer)],
):
    if not trailers_enabled():
        raise HTTPException(404, "Trailer worker unavailable.")
    secret = os.environ.get("CAMEO_TRAILER_WORKER_TOKEN", "").strip()
    if not secret:
        raise HTTPException(503, "Trailer worker unavailable.")
    if credentials is None or not compare_digest(credentials.credentials.encode(), secret.encode()):
        raise HTTPException(401, "Invalid worker credentials.", headers={"WWW-Authenticate": "Bearer"})


class TrailerClaim(BaseModel):
    model_config = ConfigDict(extra="forbid")
    lease_seconds: int = Field(default=1800, ge=30, le=3600)


class TrailerCompletion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    lease_token: UUID
    status: Literal["ready", "failed"]
    video_url: HttpUrl | None = None
    poster_url: HttpUrl | None = None

    @model_validator(mode="after")
    def validate_assets(self):
        if self.status == "ready" and self.video_url is None:
            raise ValueError("Ready trailers require a video URL.")
        if self.status == "failed" and (self.video_url is not None or self.poster_url is not None):
            raise ValueError("Failed trailers cannot include asset URLs.")
        for url in (self.video_url, self.poster_url):
            if url is not None and (url.scheme != "https" or url.username is not None or url.password is not None):
                raise ValueError("Trailer asset URLs require HTTPS and cannot contain credentials.")
        return self


def enqueue_trailer(connection, match_id):
    if trailers_enabled():
        connection.execute("""
            insert into public.match_trailers (match_id) values (%s)
            on conflict (match_id) do nothing
        """, (match_id,))


def public_trailer(row):
    return {
        field: row[field]
        for field in ("status", "video_url", "poster_url")
        if row[field] is not None
    }


def attach_trailers(connection, matches):
    trailers = {}
    if matches and trailers_enabled():
        rows = connection.execute("""
            select match_id, status, video_url, poster_url from public.match_trailers
            where match_id = any(%s)
        """, ([match["id"] for match in matches],)).fetchall()
        trailers = {row["match_id"]: public_trailer(row) for row in rows}
    return [{**match, "trailer": trailers.get(match["id"])} for match in matches]


@worker_router.post("/claim", dependencies=[Depends(require_worker)], responses={204: {"description": "No work available"}})
def claim_trailer(body: TrailerClaim, response: Response):
    response.headers["Cache-Control"] = "no-store"
    with database() as connection:
        # SKIP LOCKED lets separate workers claim different matches concurrently.
        job = connection.execute("""
            with next_job as (
                select match_id from public.match_trailers
                where status = 'processing'
                    and (lease_expires_at is null or lease_expires_at <= now())
                order by created_at, match_id limit 1 for update skip locked
            )
            update public.match_trailers as t
            set lease_token = %s, lease_expires_at = now() + %s * interval '1 second',
                attempts = t.attempts + 1
            from next_job
            where t.match_id = next_job.match_id
            returning t.match_id, t.lease_token, t.lease_expires_at, t.attempts
        """, (uuid4(), body.lease_seconds)).fetchone()
        if job is None:
            return Response(status_code=204, headers={"Cache-Control": "no-store"})
        creators = connection.execute("""
            select c.id as creator_id, c.username, c.name
            from public.matches m
            join public.member_profiles p on p.id in (m.member_a_id, m.member_b_id)
            join public.creators c on c.id = p.creator_id
            where m.id = %s
            order by p.id
        """, (job["match_id"],)).fetchall()
        return {**job, "creators": creators}


@worker_router.post("/{match_id}/complete", dependencies=[Depends(require_worker)])
def complete_trailer(match_id: UUID, body: TrailerCompletion, response: Response):
    response.headers["Cache-Control"] = "no-store"
    values = {
        "status": body.status,
        "video_url": str(body.video_url) if body.video_url is not None else None,
        "poster_url": str(body.poster_url) if body.poster_url is not None else None,
    }
    with database() as connection:
        job = connection.execute("""
            select status, video_url, poster_url, lease_token, lease_expires_at > now() as lease_valid
            from public.match_trailers where match_id = %s for update
        """, (match_id,)).fetchone()
        if job is None:
            raise HTTPException(404, "Trailer job not found.")
        if job["lease_token"] != body.lease_token:
            raise HTTPException(409, "Trailer lease is no longer active.")
        if job["status"] != "processing":
            if all(job[field] == value for field, value in values.items()):
                return public_trailer(job)
            raise HTTPException(409, "Trailer job already completed.")
        if not job["lease_valid"]:
            raise HTTPException(409, "Trailer lease is no longer active.")
        saved = connection.execute("""
            update public.match_trailers
            set status = %s, video_url = %s, poster_url = %s, lease_expires_at = null,
                completed_at = now()
            where match_id = %s
            returning status, video_url, poster_url
        """, (values["status"], values["video_url"], values["poster_url"], match_id)).fetchone()
        return public_trailer(saved)
