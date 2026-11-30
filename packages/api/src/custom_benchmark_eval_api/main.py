"""FastAPI application factory for the custom-benchmark-eval API."""

from fastapi import FastAPI

from custom_benchmark_eval_api.routers import benchmarks, leaderboard, runs


def create_app() -> FastAPI:
    """Build and configure the FastAPI application."""
    app = FastAPI(
        title="custom-benchmark-eval API",
        description="Author custom benchmarks, run them against on-cluster models, and view a leaderboard.",
        version="0.1.0",
    )

    @app.get("/healthz", tags=["health"])
    async def healthz() -> dict[str, str]:
        """Liveness probe."""
        return {"status": "ok"}

    @app.get("/readyz", tags=["health"])
    async def readyz() -> dict[str, str]:
        """Readiness probe."""
        return {"status": "ready"}

    app.include_router(benchmarks.router)
    app.include_router(runs.router)
    app.include_router(leaderboard.router)

    return app


app = create_app()
