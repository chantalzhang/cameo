"""Fast v2 remix path (cached features, vectorized scoring, beam search, hard-cut preview, eval packets).

The implementation modules live beside v1 as engine/fast_*.py; this package is the public entry point:
    python -m engine.fast ...            single-pool remix (engine.fast_cli)
    python -m engine.fast.packet ...     eval packet per pair
    python -m engine.fast.synthetic ...  90-video timing test on re-trimmed fixtures
"""

from engine.fast_ingest import FAST_VERSION, ingest_many, ingest_video
from engine.fast_scoring import FAST_CONFIG, LABELS, Pool, score_matrix
from engine.fast_sequence import beam_search

__all__ = ["FAST_VERSION", "FAST_CONFIG", "LABELS", "Pool", "score_matrix", "beam_search", "ingest_many", "ingest_video"]
