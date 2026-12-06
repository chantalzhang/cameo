import os
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row

from backend.auth import AuthUser, get_current_user


router = APIRouter()


class ProfileInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    display_name: str = Field(default="", max_length=100)
    bio: str = Field(default="", max_length=2000)
    instagram_username: str | None = Field(
        default=None, pattern=r"^[A-Za-z0-9._]{1,30}$",
        description="Unverified Instagram handle, not proof of account ownership.",
    )


class Profile(ProfileInput):
    id: UUID


def profile_connection():
    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        raise HTTPException(status_code=503, detail="Profile unavailable.")
    try:
        sslmode = conninfo_to_dict(database_url).get("sslmode", "require")
        with psycopg.connect(database_url, sslmode=sslmode,
                             connect_timeout=5, row_factory=dict_row) as connection:
            yield connection
    except psycopg.Error:
        raise HTTPException(status_code=503, detail="Profile unavailable.") from None


@router.get("/me/profile", response_model=Profile)
def get_profile(
    user: Annotated[AuthUser, Depends(get_current_user)],
    connection: Annotated[psycopg.Connection, Depends(profile_connection, scope="function")],
):
    profile = connection.execute(
        "select id, display_name, bio, instagram_username from public.user_profiles where id = %s",
        (user.id,),
    ).fetchone()
    if profile is None:
        raise HTTPException(status_code=404, detail="Create your profile first.")
    return profile


@router.put("/me/profile", response_model=Profile, summary="Create or replace your own profile")
def save_profile(
    data: ProfileInput,
    user: Annotated[AuthUser, Depends(get_current_user)],
    connection: Annotated[psycopg.Connection, Depends(profile_connection, scope="function")],
):
    return connection.execute("""
        insert into public.user_profiles (id, display_name, bio, instagram_username)
        values (%s, %s, %s, %s)
        on conflict (id) do update set
            display_name = excluded.display_name, bio = excluded.bio,
            instagram_username = excluded.instagram_username
        returning id, display_name, bio, instagram_username
    """, (user.id, data.display_name, data.bio, data.instagram_username)).fetchone()
