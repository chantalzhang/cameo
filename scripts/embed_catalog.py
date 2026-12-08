"""Generate and store catalog embeddings in an offline batch."""

from __future__ import annotations

import argparse
from array import array
from http.client import HTTPException
from itertools import batched
import json
import math
import os
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen


EMBED_URL = "https://openrouter.ai/api/v1/embeddings"
DEFAULT_MODEL = "openai/text-embedding-3-small"
FALLBACK_MODEL = "openai/text-embedding-3-large"
BATCH_SIZE = 64

CREATOR_QUERY = """
    select c.id, c.name, c.bio, c.primary_role,
           array(select role_slug from public.creator_roles
                 where creator_id = c.id and role_slug is distinct from c.primary_role
                 order by role_slug) as roles,
           array(select style_slug from public.creator_styles
                 where creator_id = c.id order by style_slug) as styles
    from public.creators c
    order by c.id
"""
POST_QUERY = "select id, caption, transcript, hashtags from public.posts order by id"
UPDATE_SQL = {
    "creators": "update public.creators set embedding = %s::double precision[] where id = %s",
    "posts": "update public.posts set embedding = %s::double precision[] where id = %s",
}


class EmbeddingError(Exception):
    """A safe-to-display embeddings error."""


class ModelRejected(EmbeddingError):
    """The provider rejected the selected model."""


def raise_provider_error(status, body):
    error = body.get("error") if isinstance(body, dict) else None
    message = error.get("message") if isinstance(error, dict) else None
    message = message.lower() if isinstance(message, str) else ""
    reasons = (
        "invalid", "not a valid", "unknown", "not found", "not available",
        "unavailable", "not supported", "does not support", "unsupported",
        "disabled", "not allowed", "not accessible",
    )
    rejected = "no endpoints" in message or (
        "model" in message and any(reason in message for reason in reasons)
    )
    if status == 404 or (status in (400, 403, 422) and rejected):
        raise ModelRejected(f"OpenRouter rejected the embeddings model (HTTP {status}).")
    suffix = f" (HTTP {status})" if type(status) is int and 400 <= status <= 599 else ""
    raise EmbeddingError(f"OpenRouter embeddings request failed{suffix}.")


def request_embeddings(texts, model, api_key):
    request = Request(EMBED_URL, data=json.dumps({"model": model, "input": texts}).encode(),
                      headers={"Content-Type": "application/json"}, method="POST")
    request.add_unredirected_header("Authorization", f"Bearer {api_key}")
    try:
        with urlopen(request, timeout=60) as response:
            body = json.load(response)
    except HTTPError as exc:
        with exc:
            try:
                body = json.load(exc)
            except (OSError, ValueError, HTTPException):
                body = None
        raise_provider_error(exc.code, body)
    except (OSError, ValueError, HTTPException) as exc:
        raise EmbeddingError("Could not read the OpenRouter embeddings response.") from exc

    if isinstance(body, dict) and "error" in body:
        error = body["error"]
        status = error.get("code") if isinstance(error, dict) else None
        raise_provider_error(status, body)

    data = body.get("data") if isinstance(body, dict) else None
    if not isinstance(data, list) or len(data) != len(texts):
        raise EmbeddingError("OpenRouter returned the wrong number of embeddings.")
    vectors = [None] * len(texts)
    for entry in data:
        index = entry.get("index") if isinstance(entry, dict) else None
        if type(index) is not int or not 0 <= index < len(texts) or vectors[index] is not None:
            raise EmbeddingError("OpenRouter returned an invalid embedding index.")
        values = entry.get("embedding")
        try:
            if not isinstance(values, list) or not values or not all(
                type(value) in (int, float) and math.isfinite(value) for value in values
            ):
                raise EmbeddingError("OpenRouter returned an invalid embedding vector.")
            vectors[index] = array("d", values)
        except OverflowError as exc:
            raise EmbeddingError("OpenRouter returned an invalid embedding vector.") from exc
    return vectors


def join_text(*fields):
    return "\n".join(text for field in fields if (text := (field or "").strip()))


def catalog_inputs(connection):
    for row in connection.execute(CREATOR_QUERY).fetchall():
        yield "creators", row["id"], join_text(
            row["name"], row["bio"], row["primary_role"],
            ", ".join(row["roles"]), ", ".join(row["styles"]),
        )
    for row in connection.execute(POST_QUERY).fetchall():
        hashtags = " ".join(
            f"#{tag}" for value in row["hashtags"] if (tag := (value or "").strip().lstrip("#").strip())
        )
        yield "posts", row["id"], join_text(row["caption"], row["transcript"], hashtags)


def generate(inputs, model, api_key, *, apply):
    dimension = None
    pending = []
    counts = dict(creators=0, posts=0)
    for batch in batched(inputs, BATCH_SIZE):
        vectors = request_embeddings([text for _, _, text in batch], model, api_key)
        if dimension is None:
            dimension = len(vectors[0])
        if any(len(vector) != dimension for vector in vectors):
            raise EmbeddingError("OpenRouter returned inconsistent embedding dimensions.")
        for (table, row_id, _), vector in zip(batch, vectors, strict=True):
            counts[table] += 1
            if apply:
                pending.append((table, row_id, vector))
    return counts, pending


def embed(connection, *, apply, model, api_key, counts):
    inputs = []
    for table, row_id, text in catalog_inputs(connection):
        if text:
            inputs.append((table, row_id, text))
        else:
            counts["skipped"] += 1

    try:
        generated, pending = generate(inputs, model, api_key, apply=apply)
    except ModelRejected:
        if model == FALLBACK_MODEL:
            raise
        print(f"Selected model was rejected; trying {FALLBACK_MODEL}.", file=sys.stderr)
        # Start over so both tables are embedded in the same model's vector space.
        generated, pending = generate(inputs, FALLBACK_MODEL, api_key, apply=apply)

    save_embeddings(connection, apply, generated, pending, counts)


def save_embeddings(connection, apply, generated, pending, counts):
    if not apply:
        counts.update(generated)
        return
    written = dict(creators=0, posts=0)
    if pending:
        # All remote work is complete; commit both tables together or neither.
        with connection.transaction():
            for table, row_id, vector in pending:
                written[table] += connection.execute(
                    UPDATE_SQL[table], (vector.tolist(), row_id)
                ).rowcount
    counts.update(written)
    counts["skipped"] += sum(generated.values()) - sum(written.values())


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="Generate without writing (default).")
    mode.add_argument("--apply", action="store_true", help="Store generated embeddings.")
    args = parser.parse_args(argv)

    database_url = os.environ.get("DATABASE_URL", "").strip()
    api_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not database_url or not api_key:
        missing = [name for name, value in (("DATABASE_URL", database_url),
                                           ("OPENROUTER_API_KEY", api_key)) if not value]
        print(f"Set {', '.join(missing)} in the environment.", file=sys.stderr)
        return 1

    try:
        import psycopg
        from psycopg.conninfo import conninfo_to_dict
        from psycopg.rows import dict_row
    except ImportError:
        print("Install the project's psycopg dependency first.", file=sys.stderr)
        return 1

    counts = dict(creators=0, posts=0, skipped=0, errors=0)
    model = os.environ.get("CAMEO_EMBED_MODEL", "").strip() or DEFAULT_MODEL
    try:
        sslmode = conninfo_to_dict(database_url).get("sslmode", "require")
        with psycopg.connect(database_url, sslmode=sslmode, connect_timeout=10,
                             row_factory=dict_row, autocommit=True) as connection:
            embed(connection, apply=args.apply, model=model, api_key=api_key, counts=counts)
    except psycopg.Error:
        print("Catalog database operation failed. Check DATABASE_URL, permissions, and migrations.",
              file=sys.stderr)
        counts["errors"] += 1
    except EmbeddingError as exc:
        print(str(exc), file=sys.stderr)
        counts["errors"] += 1

    label = "embedded" if args.apply else "would embed"
    print(f"{'Apply' if args.apply else 'Dry run'}: creators {label}={counts['creators']}, "
          f"posts {label}={counts['posts']}, skipped={counts['skipped']}, errors={counts['errors']}")
    return int(counts["errors"] > 0)


if __name__ == "__main__":
    raise SystemExit(main())
