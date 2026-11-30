"""Best-effort storage of raw eval outputs to S3-compatible object storage.

Writes are best-effort so the eval flow works locally without MinIO: on any
failure the run still completes and the metrics are persisted to the database.
"""

import json
import logging
from typing import Any

from custom_benchmark_eval_api.config import get_settings

logger = logging.getLogger(__name__)


def store_run_outputs(run_id: str, raw_outputs: list[dict[str, Any]]) -> str | None:
    """Upload raw outputs for a run. Returns the object key, or None if storage
    is unavailable."""
    settings = get_settings()
    key = f"runs/{run_id}/outputs.json"
    try:
        import boto3  # imported lazily so the dependency is optional at runtime

        client = boto3.client(
            "s3",
            endpoint_url=settings.S3_ENDPOINT,
            aws_access_key_id=settings.S3_ACCESS_KEY or None,
            aws_secret_access_key=settings.S3_SECRET_KEY or None,
        )
        client.put_object(
            Bucket=settings.S3_BUCKET,
            Key=key,
            Body=json.dumps(raw_outputs).encode("utf-8"),
            ContentType="application/json",
        )
    except Exception as exc:
        logger.warning("Object-storage upload skipped for run %s: %s", run_id, exc)
        return None
    return key
