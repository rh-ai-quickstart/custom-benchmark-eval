"""FastAPI application factory for the custom-benchmark-eval API."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from custom_benchmark_eval_db.models import Base
from custom_benchmark_eval_db.session import engine
from fastapi import FastAPI

from custom_benchmark_eval_api.config import get_settings
from custom_benchmark_eval_api.routers import benchmarks, leaderboard, runs


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Optionally create tables on startup (convenient for local dev)."""
    if get_settings().AUTO_CREATE_TABLES:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
    yield


def create_app() -> FastAPI:
    """Build and configure the FastAPI application."""
    app = FastAPI(
        title="custom-benchmark-eval API",
        description="Author custom benchmarks, run them against models, and view a leaderboard.",
        version="0.1.0",
        lifespan=lifespan,
    )

    @app.get("/healthz", tags=["health"])
    async def healthz() -> dict[str, str]:
        """Liveness probe."""
        return {"status": "ok"}

    @app.get("/readyz", tags=["health"])
    async def readyz() -> dict[str, str]:
        """Readiness probe."""
        return {"status": "ready"}

    app.include_router(benchmarks.router, prefix="/api")
    app.include_router(runs.router, prefix="/api")
    app.include_router(leaderboard.router, prefix="/api")

    return app


app = create_app()
