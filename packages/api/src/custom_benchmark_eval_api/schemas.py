"""Pydantic v2 models for the custom-benchmark-eval API.

These models describe benchmark definitions, eval run requests/status, and
leaderboard entries. The metrics contract is shared across the API and the
eval Job that writes results.
"""

from datetime import datetime
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field


class RunStatus(StrEnum):
    """Lifecycle states for an eval run."""

    PENDING = "pending"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class Metrics(BaseModel):
    """Results contract emitted by an eval run."""

    accuracy: float = Field(ge=0.0, le=1.0, description="Fraction of correct answers.")
    tokens: int = Field(ge=0, description="Total tokens consumed during the run.")
    cost: float = Field(ge=0.0, description="Estimated cost in USD.")
    time: float = Field(ge=0.0, description="Wall-clock duration in seconds.")


class BenchmarkDefinition(BaseModel):
    """A user-authored custom benchmark definition."""

    name: str
    description: str | None = None
    # Free-form benchmark spec (prompts, expected answers, scoring rules).
    # Dummy data only; no secrets or private data.
    definition: dict[str, Any] = Field(default_factory=dict)


class EvalRunRequest(BaseModel):
    """Request to submit an eval run against an on-cluster model."""

    benchmark_name: str
    model_name: str


class EvalRunStatus(BaseModel):
    """Status of a submitted eval run."""

    run_id: str
    benchmark_name: str
    model_name: str
    status: RunStatus
    metrics: Metrics | None = None


class LeaderboardEntry(BaseModel):
    """A single leaderboard row combining a model/benchmark pair and metrics."""

    model_name: str
    benchmark_name: str
    metrics: Metrics
    timestamp: datetime
