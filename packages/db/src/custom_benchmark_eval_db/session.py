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
    """Return the async database URL.

    Uses DATABASE_URL when set (local dev). Otherwise builds it from discrete
    POSTGRES_* components, which on-cluster come from the pgvector Secret via
    secretKeyRef — so no connection string or password is baked into config.
    """
    raw = os.environ.get("DATABASE_URL", "").strip()
    if not raw:
        user = os.environ.get("POSTGRES_USER", "postgres")
        password = os.environ.get("POSTGRES_PASSWORD", "")
        host = os.environ.get("POSTGRES_HOST", "localhost")
        port = os.environ.get("POSTGRES_PORT", "5432")
        dbname = os.environ.get("POSTGRES_DB", "custom_benchmark_eval")
        raw = f"postgresql://{user}:{password}@{host}:{port}/{dbname}"
    return _async_url(raw)


def create_engine() -> AsyncEngine:
    """Create an async SQLAlchemy engine."""
    return create_async_engine(get_database_url())


engine = create_engine()
async_session_factory = async_sessionmaker(engine, expire_on_commit=False)
