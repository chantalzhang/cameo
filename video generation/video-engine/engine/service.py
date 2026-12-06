"""HTTP API for CAMEO Remix. Generation runs in a background thread."""

from __future__ import annotations

import json
import threading
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from engine.pipeline import RemixError, run_remix
from engine.progress import write_json
from engine.remix import load_local_env, repo_root

ROOT = repo_root()
JOBS_ROOT = ROOT / "data" / "remixes"
CACHE_DIR = ROOT / "data" / "analysis"
INDEX_PATH = JOBS_ROOT / "index.json"
PAIR_PATH = ROOT / "fixtures" / "remix-pair.json"

_lock = threading.Lock()
_cancel: dict[str, threading.Event] = {}
_threads: dict[str, threading.Thread] = {}

TERMINAL = {"COMPLETED", "FAILED", "CANCELLED", "INSUFFICIENT_FOOTAGE"}

@asynccontextmanager
async def _lifespan(_app: FastAPI):
    load_local_env()
    JOBS_ROOT.mkdir(parents=True, exist_ok=True)
    yield


app = FastAPI(title="CAMEO Remix", version="1", lifespan=_lifespan)


class CreatorIn(BaseModel):
    id: str
    name: str
    handle: str
    videoDir: str


class GenerateIn(BaseModel):
    style: str = Field(default="cinematic", pattern="^(cinematic|editorial|rhythmic)$")
    creatorA: CreatorIn | None = None
    creatorB: CreatorIn | None = None
    fixture: str | None = None
    soundtrack: str | None = None
    width: int = 720
    height: int = 1280


def _read_index() -> dict:
    if not INDEX_PATH.is_file():
        return {"jobs": {}}
    try:
        return json.loads(INDEX_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {"jobs": {}}


def _write_index(payload: dict) -> None:
    write_json(INDEX_PATH, payload)


def _job_dir(job_id: str) -> Path:
    return JOBS_ROOT / job_id


def _status(job_id: str) -> dict:
    path = _job_dir(job_id) / "status.json"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Unknown remix job")
    return json.loads(path.read_text(encoding="utf-8"))


def _creators_from_fixture(name: str) -> tuple[dict, dict]:
    if name != "studio-pair":
        raise HTTPException(status_code=400, detail="Unknown fixture. Use studio-pair.")
    if not PAIR_PATH.is_file():
        raise HTTPException(status_code=400, detail="fixtures/remix-pair.json is missing")
    payload = json.loads(PAIR_PATH.read_text(encoding="utf-8"))
    creators = payload.get("creators") or []
    if len(creators) != 2:
        raise HTTPException(status_code=400, detail="Fixture must contain two creators")
    resolved = []
    for creator in creators:
        video_dir = ROOT / creator["videoDir"]
        if not video_dir.is_dir():
            raise HTTPException(status_code=400, detail=f"Missing footage: {creator['videoDir']}")
        resolved.append(
            {
                "id": creator["id"],
                "name": creator["displayName"],
                "handle": creator["handle"],
                "videoDir": str(video_dir),
            }
        )
    return resolved[0], resolved[1]


def _resolve_request(body: GenerateIn) -> tuple[dict, dict]:
    if body.fixture:
        return _creators_from_fixture(body.fixture)
    if body.creatorA is None or body.creatorB is None:
        raise HTTPException(status_code=400, detail="Provide fixture or both creatorA and creatorB")

    def absolute(creator: CreatorIn) -> dict:
        path = Path(creator.videoDir)
        if not path.is_absolute():
            path = ROOT / path
        dumped = creator.model_dump()
        dumped["videoDir"] = str(path)
        return dumped

    return absolute(body.creatorA), absolute(body.creatorB)


def _idempotency_key(creator_a: dict, creator_b: dict, style: str) -> str:
    return f"{creator_a['id']}|{creator_b['id']}|{style}"


def _start_job(creator_a: dict, creator_b: dict, body: GenerateIn, *, force: bool) -> dict:
    key = _idempotency_key(creator_a, creator_b, body.style)
    with _lock:
        index = _read_index()
        if not force:
            for job_id, meta in index["jobs"].items():
                if meta.get("key") != key:
                    continue
                status_path = _job_dir(job_id) / "status.json"
                state = ""
                if status_path.is_file():
                    try:
                        state = json.loads(status_path.read_text(encoding="utf-8")).get("state", "")
                    except json.JSONDecodeError:
                        state = ""
                if state not in TERMINAL:
                    return {"id": job_id, "status": state or "QUEUED", "reused": True}
        job_id = uuid.uuid4().hex[:12]
        out_dir = _job_dir(job_id)
        out_dir.mkdir(parents=True, exist_ok=True)
        soundtrack = Path(body.soundtrack).resolve() if body.soundtrack else None
        meta = {
            "id": job_id,
            "key": key,
            "style": body.style,
            "creatorA": creator_a,
            "creatorB": creator_b,
            "width": body.width,
            "height": body.height,
            "soundtrack": str(soundtrack) if soundtrack else None,
            "outDir": str(out_dir),
        }
        index["jobs"][job_id] = meta
        _write_index(index)
        write_json(
            out_dir / "status.json",
            {
                "state": "QUEUED",
                "videosProcessed": 0,
                "shotsFound": 0,
                "candidates": 0,
                "message": "Queued",
                "matchTypesFound": [],
                "thumbnails": [],
                "error": None,
            },
        )
        cancel = threading.Event()
        _cancel[job_id] = cancel

        def work() -> None:
            try:
                run_remix(
                    job_id=job_id,
                    creator_a=creator_a,
                    creator_b=creator_b,
                    style_name=body.style,
                    soundtrack=soundtrack,
                    cache_dir=CACHE_DIR,
                    out_dir=out_dir,
                    repo_root=ROOT,
                    width=body.width,
                    height=body.height,
                    cancel=cancel,
                )
            except RemixError:
                return

        thread = threading.Thread(target=work, name=f"remix-{job_id}", daemon=True)
        _threads[job_id] = thread
        thread.start()
    return {"id": job_id, "status": "QUEUED", "reused": False}


@app.get("/health")
def health() -> dict:
    return {"ok": True, "service": "cameo-remix"}


@app.post("/api/remixes/generate")
def generate(body: GenerateIn) -> dict:
    creator_a, creator_b = _resolve_request(body)
    return _start_job(creator_a, creator_b, body, force=False)


@app.get("/api/remixes/{job_id}")
def get_job(job_id: str) -> dict:
    with _lock:
        meta = _read_index().get("jobs", {}).get(job_id)
    if meta is None:
        raise HTTPException(status_code=404, detail="Unknown remix job")
    status = _status(job_id)
    payload = {"job": {k: v for k, v in meta.items() if k != "key"}, "status": status}
    if status.get("state") == "COMPLETED":
        payload["video"] = f"/api/remixes/{job_id}/video"
        payload["baseline"] = f"/api/remixes/{job_id}/video?variant=baseline"
        payload["timeline"] = f"/api/remixes/{job_id}/timeline"
        payload["connections"] = f"/api/remixes/{job_id}/connections"
    return payload


@app.get("/api/remixes/{job_id}/status")
def get_status(job_id: str) -> dict:
    return _status(job_id)


@app.get("/api/remixes/{job_id}/timeline")
def get_timeline(job_id: str) -> dict:
    path = _job_dir(job_id) / "timeline.json"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Timeline is not ready")
    return json.loads(path.read_text(encoding="utf-8"))


@app.get("/api/remixes/{job_id}/connections")
def get_connections(job_id: str) -> dict:
    path = _job_dir(job_id) / "connections.json"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Connections are not ready")
    return json.loads(path.read_text(encoding="utf-8"))


@app.get("/api/remixes/{job_id}/video")
def get_video(job_id: str, variant: str = "remix"):
    name = "baseline.mp4" if variant == "baseline" else "remix.mp4"
    if variant not in {"remix", "baseline"}:
        raise HTTPException(status_code=400, detail="variant must be remix or baseline")
    path = _job_dir(job_id) / name
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"{name} is not ready")
    return FileResponse(path, media_type="video/mp4", filename=name)


@app.get("/api/remixes/{job_id}/assets/{asset_path:path}")
def get_asset(job_id: str, asset_path: str):
    if ".." in asset_path.split("/"):
        raise HTTPException(status_code=400, detail="Invalid path")
    root = _job_dir(job_id).resolve()
    path = (root / asset_path).resolve()
    if root not in path.parents or not path.is_file():
        raise HTTPException(status_code=404, detail="Asset not found")
    if path.suffix.lower() not in {".jpg", ".jpeg", ".json", ".mp4"}:
        raise HTTPException(status_code=404, detail="Asset not found")
    media = "image/jpeg" if path.suffix.lower() in {".jpg", ".jpeg"} else "application/octet-stream"
    if path.suffix.lower() == ".mp4":
        media = "video/mp4"
    if path.suffix.lower() == ".json":
        media = "application/json"
    return FileResponse(path, media_type=media)


@app.post("/api/remixes/{job_id}/cancel")
def cancel(job_id: str) -> dict:
    event = _cancel.get(job_id)
    if event is None and not (_job_dir(job_id) / "status.json").is_file():
        raise HTTPException(status_code=404, detail="Unknown remix job")
    if event is not None:
        event.set()
    status = _status(job_id)
    if status.get("state") in TERMINAL:
        return {"id": job_id, "status": status["state"]}
    return {"id": job_id, "status": "CANCEL_REQUESTED"}


@app.post("/api/remixes/{job_id}/regenerate")
def regenerate(job_id: str, body: GenerateIn) -> dict:
    with _lock:
        meta = _read_index().get("jobs", {}).get(job_id)
    if meta is None:
        raise HTTPException(status_code=404, detail="Unknown remix job")
    creator_a = meta["creatorA"]
    creator_b = meta["creatorB"]
    style = body.style or meta["style"]
    request = GenerateIn(
        style=style,
        soundtrack=body.soundtrack or meta.get("soundtrack"),
        width=body.width or meta.get("width") or 720,
        height=body.height or meta.get("height") or 1280,
    )
    return _start_job(creator_a, creator_b, request, force=True)


def main() -> None:
    import uvicorn

    load_local_env()
    port = int(__import__("os").environ.get("CAMEO_REMIX_PORT", "43131"))
    uvicorn.run("engine.service:app", host="0.0.0.0", port=port, reload=False)


if __name__ == "__main__":
    main()
