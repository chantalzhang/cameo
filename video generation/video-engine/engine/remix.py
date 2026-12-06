"""Command line entry for one remix job."""

from __future__ import annotations

import argparse
import os
import sys
import uuid
from pathlib import Path

from engine.pipeline import RemixError, run_remix


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def load_local_env() -> None:
    """Load KEY=VALUE files if the variables are not already set. Never logs values."""
    candidates = [
        Path("/cursor/stores/self/secrets/openrouter.env"),
        repo_root() / ".env",
        repo_root() / ".env.local",
    ]
    for path in candidates:
        if not path.is_file():
            continue
        try:
            lines = path.read_text(encoding="utf-8").splitlines()
        except OSError:
            continue
        for line in lines:
            text = line.strip()
            if not text or text.startswith("#") or "=" not in text:
                continue
            key, value = text.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip("'\""))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Edit two creators' existing videos into a vertical remix")
    parser.add_argument("--creator-a-id", required=True)
    parser.add_argument("--creator-a-dir", required=True, type=Path)
    parser.add_argument("--creator-a-name", required=True)
    parser.add_argument("--creator-a-handle", required=True)
    parser.add_argument("--creator-b-id", required=True)
    parser.add_argument("--creator-b-dir", required=True, type=Path)
    parser.add_argument("--creator-b-name", required=True)
    parser.add_argument("--creator-b-handle", required=True)
    parser.add_argument("--style", default="cinematic", choices=("cinematic", "editorial", "rhythmic", "montage"))
    parser.add_argument("--soundtrack", type=Path)
    parser.add_argument("--cache-dir", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--width", type=int, default=720)
    parser.add_argument("--height", type=int, default=1280)
    parser.add_argument("--progress-file", type=Path)
    parser.add_argument("--job-id", default="")
    args = parser.parse_args(argv)
    load_local_env()
    job_id = args.job_id or uuid.uuid4().hex[:12]
    try:
        result = run_remix(
            job_id=job_id,
            creator_a={
                "id": args.creator_a_id,
                "name": args.creator_a_name,
                "handle": args.creator_a_handle,
                "videoDir": args.creator_a_dir,
            },
            creator_b={
                "id": args.creator_b_id,
                "name": args.creator_b_name,
                "handle": args.creator_b_handle,
                "videoDir": args.creator_b_dir,
            },
            style_name=args.style,
            soundtrack=args.soundtrack,
            cache_dir=args.cache_dir,
            out_dir=args.out_dir,
            repo_root=repo_root(),
            width=args.width,
            height=args.height,
            progress_file=args.progress_file,
        )
    except RemixError as exc:
        print(f"{exc.state}: {exc}", file=sys.stderr)
        return 2 if exc.state == "INSUFFICIENT_FOOTAGE" else 1
    print(result["output"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
