"""Client for the OpenAI-compatible model-under-test endpoint.

The default path is key-free: the in-cluster vLLM service is reached over
plain HTTP with no bearer token, per the project's no-secrets constraint.
"""

from dataclasses import dataclass
from typing import Annotated

import httpx
from fastapi import Depends

from custom_benchmark_eval_api.config import get_settings


@dataclass
class Completion:
    """A single model completion and its token usage."""

    text: str
    tokens: int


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
        text = data["choices"][0]["message"]["content"]
        tokens = int(data.get("usage", {}).get("total_tokens", 0))
        return Completion(text=text, tokens=tokens)


def get_model_client() -> ModelClient:
    """Build a model client from settings."""
    return ModelClient(get_settings().MODEL_ENDPOINT)


ModelClientDep = Annotated[ModelClient, Depends(get_model_client)]
