"""SQLAlchemy 2 declarative models for custom-benchmark-eval."""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, ForeignKey, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

# JSONB on PostgreSQL (production), portable JSON elsewhere (e.g. SQLite in tests).
JSONType = JSON().with_variant(JSONB, "postgresql")


class Base(DeclarativeBase):
    """Declarative base for all ORM models."""


class Benchmark(Base):
    """A user-authored custom benchmark definition."""

    __tablename__ = "benchmarks"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(index=True, unique=True)
    description: Mapped[str | None] = mapped_column(default=None)
    definition: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())

    runs: Mapped[list["EvalRun"]] = relationship(back_populates="benchmark")


class EvalRun(Base):
    """A single evaluation run of a model against a benchmark."""

    __tablename__ = "eval_runs"

    id: Mapped[int] = mapped_column(primary_key=True)
    benchmark_id: Mapped[int] = mapped_column(ForeignKey("benchmarks.id"))
    model_name: Mapped[str] = mapped_column(index=True)
    status: Mapped[str] = mapped_column(default="pending")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())

    benchmark: Mapped["Benchmark"] = relationship(back_populates="runs")
    leaderboard_entries: Mapped[list["LeaderboardEntry"]] = relationship(back_populates="run")


class LeaderboardEntry(Base):
    """A leaderboard row holding the metrics for a completed run."""

    __tablename__ = "leaderboard_entries"

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("eval_runs.id"))
    model_name: Mapped[str] = mapped_column(index=True)
    benchmark_name: Mapped[str] = mapped_column(index=True)
    accuracy: Mapped[float]
    # Tokens/cost are nullable to represent *unavailable* usage. Null is a
    # deliberate "unknown" and must never be read back as a genuine zero.
    tokens: Mapped[int | None] = mapped_column(default=None)
    cost_usd: Mapped[float | None] = mapped_column(default=None)
    duration_seconds: Mapped[float]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())

    run: Mapped["EvalRun"] = relationship(back_populates="leaderboard_entries")
