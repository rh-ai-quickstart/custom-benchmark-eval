"""Async engine and session factory for custom-benchmark-eval."""

import os

from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker, create_async_engine


def _async_url(url: str) -> str:
    """Normalize a database URL to use the asyncpg driver."""
    if url.startswith("postgresql+asyncpg://"):
        return url
    if url.startswith("postgresql://"):
        return url.replace("postgresql://", "postgresql+asyncpg://", 1)
    return url


def get_database_url() -> str:
    """Return the async database URL from the environment."""
    raw = os.environ.get("DATABASE_URL", "postgresql://localhost:5432/custom_benchmark_eval")
    return _async_url(raw)


def create_engine() -> AsyncEngine:
    """Create an async SQLAlchemy engine."""
    return create_async_engine(get_database_url())


engine = create_engine()
async_session_factory = async_sessionmaker(engine, expire_on_commit=False)
