from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse

from backend.app import app as api
from backend.instagram import callback, logout, start
from backend.tiktok import tiktok_callback, tiktok_start

frontend_dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_api_route("/auth/instagram/start", start)
app.add_api_route("/auth/instagram/callback", callback)
app.add_api_route("/auth/tiktok/start", tiktok_start)
app.add_api_route("/auth/tiktok/callback", tiktok_callback)
app.add_api_route("/auth/logout", logout, methods=["POST"], status_code=204)
app.include_router(api.router, prefix="/fastapi")

if frontend_dist.is_dir():
    def frontend_index():
        return FileResponse(frontend_dist / "index.html", headers={"Cache-Control": "no-cache"})

    # These are SPA entry points. API and OAuth paths never fall back to HTML.
    for route in ("/login", "/login-preview", "/footer-preview", "/discover", "/feed",
                  "/cameos", "/settings", "/cameos/{cameo_id}/messages", "/cameos/{cameo_id}/trailer"):
        app.add_api_route(route, frontend_index, include_in_schema=False)
    app.frontend("/", directory=str(frontend_dist))
