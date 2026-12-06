from pathlib import Path

from fastapi import FastAPI

from backend.app import app as api
from backend.instagram import callback, logout, start

frontend_dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_api_route("/auth/instagram/start", start)
app.add_api_route("/auth/instagram/callback", callback)
app.add_api_route("/auth/logout", logout, methods=["POST"], status_code=204)
app.include_router(api.router, prefix="/fastapi")

if frontend_dist.is_dir():
    app.frontend("/", directory=str(frontend_dist))
