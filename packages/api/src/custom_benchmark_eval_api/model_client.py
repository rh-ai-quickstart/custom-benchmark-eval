"""Client for the OpenAI-compatible model-under-test endpoint.

The default path is key-free: the in-cluster vLLM service is reached over
plain HTTP with no bearer token, per the project's no-secrets constraint.
"""

import logging
from dataclasses import dataclass
from typing import Annotated

import httpx
from fastapi import Depends

from custom_benchmark_eval_api.config import get_settings
from custom_benchmark_eval_api.errors import ModelResponseError

logger = logging.getLogger(__name__)


@dataclass
class Completion:
    """A single model completion and its (possibly unavailable) token usage.

    ``tokens`` is a valid non-negative integer count when the endpoint reported
    usable usage, or ``None`` when usage was omitted or malformed. ``None`` is a
    deliberate "unavailable" signal — it must never be treated as zero.
    ``usage_note`` distinguishes omitted vs malformed usage for internal logs;
    it is not a measurement and is never persisted.
    """

    text: str
    tokens: int | None
    usage_note: str | None = None


def _parse_total_tokens(data: dict[str, object]) -> tuple[int | None, str | None]:
    """Extract a reliable token count from an OpenAI-style response body.

    Returns ``(tokens, note)`` where ``tokens`` is a valid non-negative int or
    ``None`` when usage is unavailable, and ``note`` explains why (internal
    diagnostic only). Booleans, negatives, floats/non-finite values and other
    non-integer representations are rejected as unreliable measurements.
    """
    usage = data.get("usage")
    if usage is None:
        return None, "usage omitted"
    if not isinstance(usage, dict):
        return None, "usage malformed (not an object)"
    raw = usage.get("total_tokens")
    if raw is None:
        return None, "usage.total_tokens omitted/missing"
    if isinstance(raw, bool) or not isinstance(raw, int):
        return None, "usage.total_tokens malformed (not an integer)"
    if raw < 0:
        return None, "usage.total_tokens malformed (negative)"
    return raw, None


class ModelClient:
    """Minimal OpenAI-compatible chat-completions client."""

    def __init__(self, endpoint: str, timeout: float = 30.0) -> None:
        self._endpoint = endpoint.rstrip("/")
        self._timeout = timeout

    async def complete(self, model: str, prompt: str, max_tokens: int = 256) -> Completion:
        payload = {
            "model": model,
            "messages": [{"role": "user", "content": prompt}],
            "max_tokens": max_tokens,
        }
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            response = await client.post(f"{self._endpoint}/chat/completions", json=payload)
            response.raise_for_status()
            data = response.json()
        try:
            text = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ModelResponseError("model response was malformed (missing choices or message content)") from exc
        if not isinstance(text, str):
            # A malformed *answer* is a real evaluation failure — only accounting
            # metadata is allowed to degrade to "unavailable".
            raise ModelResponseError("model response content was not a string")

        tokens, note = _parse_total_tokens(data)
        if note is not None:
            # Bounded diagnostic; never logs the upstream response body.
            logger.warning("Token usage unavailable for model=%s: %s", model, note)
        return Completion(text=text, tokens=tokens, usage_note=note)


def get_model_client() -> ModelClient:
    """Build a model client from settings."""
    return ModelClient(get_settings().MODEL_ENDPOINT)


ModelClientDep = Annotated[ModelClient, Depends(get_model_client)]
