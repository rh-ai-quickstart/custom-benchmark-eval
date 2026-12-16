"""Authoritative validation for benchmark definitions.

This module is the single source of truth for what makes a benchmark definition
valid. It is used at both boundaries:

* the API create endpoint (reject bad authoring input up front), and
* the evaluation runner (defence in depth for legacy/invalid stored data).

Validated shape (the existing on-disk JSON contract is preserved)::

    {
      "cases": [{"prompt": "<non-empty>", "expected": "<non-empty>"}, ...],
      "scoring": "exact" | "contains",   # default: "contains"
      "cost_per_1k_tokens": <finite float >= 0>  # default: 0.0
    }

Unknown or misspelled keys are **rejected** (``extra="forbid"``) so a typo can
never silently change evaluation semantics (e.g. a stray ``scoring_method``
key must not fall back to substring matching). There is intentionally no
free-form extension namespace: anything outside the documented contract fails
validation, with an actionable message, before any model call happens.
"""

import math
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from custom_benchmark_eval_api.errors import InvalidBenchmarkDefinition


class BenchmarkCase(BaseModel):
    """A single evaluation case: a prompt and its non-empty reference answer."""

    model_config = ConfigDict(extra="forbid")

    prompt: str
    expected: str

    @field_validator("prompt")
    @classmethod
    def _prompt_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("'prompt' must be a non-empty string")
        return value

    @field_validator("expected")
    @classmethod
    def _expected_not_blank(cls, value: str) -> str:
        # Empty reference answers make scoring meaningless (an empty string is
        # trivially "contained" in any output), so they are rejected outright.
        if not value.strip():
            raise ValueError("'expected' must be a non-empty string (empty reference answers are not allowed)")
        return value


class BenchmarkSpec(BaseModel):
    """A validated benchmark specification."""

    model_config = ConfigDict(extra="forbid")

    cases: list[BenchmarkCase] = Field(min_length=1)
    scoring: Literal["exact", "contains"] = "contains"
    cost_per_1k_tokens: float = Field(default=0.0, ge=0.0)

    @field_validator("cost_per_1k_tokens", mode="before")
    @classmethod
    def _cost_not_bool(cls, value: object) -> object:
        # JSON booleans are not prices: True would silently become 1.0.
        if isinstance(value, bool):
            raise ValueError("'cost_per_1k_tokens' must be a number, not a boolean")
        return value

    @field_validator("cost_per_1k_tokens")
    @classmethod
    def _cost_is_finite(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("'cost_per_1k_tokens' must be a finite number")
        return value


def _summarize_errors(exc: ValidationError) -> str:
    """Turn a pydantic ValidationError into a short, user-safe sentence."""
    parts: list[str] = []
    for err in exc.errors():
        location = ".".join(str(part) for part in err.get("loc", ())) or "definition"
        message = err.get("msg", "is invalid")
        parts.append(f"{location}: {message}")
    return "; ".join(parts) if parts else "definition is invalid"


def validate_definition(definition: Any) -> BenchmarkSpec:
    """Validate a raw benchmark definition, raising an actionable error.

    Returns a normalised :class:`BenchmarkSpec`. Raises
    :class:`InvalidBenchmarkDefinition` with a concise, non-sensitive message if
    the definition is not a JSON object or fails schema validation.
    """
    if not isinstance(definition, dict):
        raise InvalidBenchmarkDefinition("benchmark definition must be a JSON object")
    try:
        return BenchmarkSpec.model_validate(definition)
    except ValidationError as exc:
        raise InvalidBenchmarkDefinition(_summarize_errors(exc)) from exc
