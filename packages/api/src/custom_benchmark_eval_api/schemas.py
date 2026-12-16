"""Pydantic v2 models for the custom-benchmark-eval API.

These models describe benchmark definitions, eval run requests/status, and
leaderboard entries. The metrics contract is shared across the API and the
eval Job that writes results.
"""

import math
from datetime import datetime
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field, field_validator


class RunStatus(StrEnum):
    """Lifecycle states for an eval run."""

    PENDING = "pending"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class Metrics(BaseModel):
    """Results contract emitted by an eval run."""

    accuracy: float = Field(ge=0.0, le=1.0, description="Fraction of correct answers.")
    # Tokens and estimated cost are null when usage is unavailable. A null is a
    # deliberate "unknown" — it is never the same as a genuine zero.
    tokens: int | None = Field(
        default=None,
        ge=0,
        description="Total tokens consumed, or null when usage is unavailable.",
    )
    cost: float | None = Field(
        default=None,
        ge=0.0,
        description="Estimated cost in USD, or null when usage is unavailable.",
    )
    time: float = Field(ge=0.0, description="Wall-clock duration in seconds.")

    @field_validator("cost")
    @classmethod
    def _cost_is_finite(cls, value: float | None) -> float | None:
        # Backstop: never allow a non-finite accounting value to leave the API.
        if value is not None and not math.isfinite(value):
            raise ValueError("'cost' must be a finite number")
        return value

    @field_validator("time")
    @classmethod
    def _time_is_finite(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("'time' must be a finite number")
        return value


class BenchmarkDefinition(BaseModel):
    """A user-authored custom benchmark definition."""

    name: str
    description: str | None = None
    # Free-form benchmark spec (prompts, expected answers, scoring rules).
    # Dummy data only; no secrets or private data.
    definition: dict[str, Any] = Field(default_factory=dict)


class BenchmarkCreate(BenchmarkDefinition):
    """Request body for creating a benchmark.

    The name is the benchmark's identity: runs are submitted by name and the
    leaderboard labels results with it, so a blank name is unusable — it
    produces an unreadable leaderboard row and an ambiguous ``/runs`` lookup.
    The UI already requires a name; this makes the API reject what the UI
    rejects, so the boundary is authoritative for every client.

    This constraint deliberately lives on the *request* model only. Rows that
    were persisted before the rule existed must stay readable and runnable, so
    the response model (:class:`BenchmarkDefinition`) remains permissive.
    """

    @field_validator("name", mode="before")
    @classmethod
    def _name_not_blank(cls, value: object) -> object:
        # ``mode="before"`` so "" and "   " produce one message, not pydantic's
        # "String should have at least 1 character" for the empty case only.
        if isinstance(value, str) and not value.strip():
            raise ValueError("must not be empty or only spaces")
        return value


class BenchmarkListItem(BenchmarkDefinition):
    """A saved benchmark as returned by the listing, including its identity.

    ``id`` is the immutable database identity that runs and leaderboard rows are
    attributed to. The list endpoint carries it so the UI can show which saved
    benchmark a result belongs to, and so same-named-but-different benchmarks
    stay distinguishable. It is additive: create/response payloads and stored
    definitions are unchanged.
    """

    id: int


class EvalRunRequest(BaseModel):
    """Request to submit an eval run against an on-cluster model."""

    benchmark_name: str
    model_name: str


class EvalRunStatus(BaseModel):
    """Status of a submitted eval run."""

    run_id: str
    # Immutable benchmark identity (database primary key), suitable for grouping
    # comparable runs. Names alone are not a reliable identity.
    benchmark_id: int | None = None
    benchmark_name: str
    model_name: str
    status: RunStatus
    metrics: Metrics | None = None


class LeaderboardEntry(BaseModel):
    """A single leaderboard row combining a model/benchmark pair and metrics."""

    model_name: str
    # Immutable benchmark identity for reliable comparison grouping.
    benchmark_id: int | None = None
    benchmark_name: str
    metrics: Metrics
    timestamp: datetime
