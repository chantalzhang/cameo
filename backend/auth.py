import json
import os
from typing import Annotated
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import UUID

from fastapi import APIRouter, Cookie, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel


from backend.sessions import session_user


router = APIRouter()
bearer = HTTPBearer(auto_error=False)


class AuthUser(BaseModel):
    id: UUID
    email: str | None = None


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    session: Annotated[str | None, Cookie(alias="cameo_session")] = None,
) -> AuthUser:
    if credentials is None and session:
        return AuthUser(id=session_user(session))
    if credentials is None:
        raise HTTPException(status_code=401, detail="Sign in required.",
                            headers={"WWW-Authenticate": "Bearer"})
    url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    key = os.environ.get("SUPABASE_PUBLISHABLE_KEY", "").strip()
    if not url or not key:
        raise HTTPException(status_code=503, detail="Authentication unavailable.")
    request = Request(
        f"{url}/auth/v1/user",
        headers={"apikey": key, "Authorization": f"Bearer {credentials.credentials}"},
    )
    try:
        with urlopen(request, timeout=5) as response:
            return AuthUser.model_validate(json.load(response))
    except HTTPError as exc:
        if exc.code in (401, 403):
            raise HTTPException(status_code=401, detail="Invalid or expired session.",
                                headers={"WWW-Authenticate": "Bearer"}) from None
        raise HTTPException(status_code=503, detail="Authentication unavailable.") from None
    except (URLError, OSError, ValueError):
        raise HTTPException(status_code=503, detail="Authentication unavailable.") from None


@router.get("/me")
def me(user: Annotated[AuthUser, Depends(get_current_user)]) -> AuthUser:
    return user
