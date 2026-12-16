"""Fixtures for PostgreSQL-backed integration tests.

These tests require an isolated PostgreSQL database (real asyncpg driver, real
schema). They are skipped unless ``INTEGRATION_DATABASE_URL`` is set to a
throwaway database, e.g.::

    INTEGRATION_DATABASE_URL=postgresql+asyncpg://postgres:postgres@127.0.0.1:5432/cbe_it \\
        uv run pytest tests/integration

The database named by the URL is treated as disposable: its tables are dropped
and recreated. Never point this at a shared or production database.
"""

from __future__ import annotations

import os
from collections.abc import AsyncIterator, Callable

import pytest
import pytest_asyncio
from custom_benchmark_eval_api.db_session import get_session
from custom_benchmark_eval_api.main import create_app
from custom_benchmark_eval_api.model_client import ModelClient, get_model_client
from custom_benchmark_eval_db.models import Base
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine


@pytest.fixture(scope="session")
def integration_url() -> str:
    url = os.environ.get("INTEGRATION_DATABASE_URL", "").strip()
    if not url:
        pytest.skip("set INTEGRATION_DATABASE_URL to run PostgreSQL integration tests")
    return url


@pytest_asyncio.fixture
async def engine(integration_url: str) -> AsyncIterator[AsyncEngine]:
    eng = create_async_engine(integration_url, pool_pre_ping=True)
    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield eng
    await eng.dispose()


@pytest_asyncio.fixture
async def session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(engine, expire_on_commit=False)


@pytest_asyncio.fixture
async def make_client(engine: AsyncEngine) -> AsyncIterator[Callable[[str], AsyncClient]]:
    """Build an API client whose model client points at a given endpoint URL."""
    created: list[AsyncClient] = []

    async def _make(endpoint: str) -> AsyncClient:
        factory = async_sessionmaker(engine, expire_on_commit=False)

        async def _get_session() -> AsyncIterator[AsyncSession]:
            async with factory() as session:
                yield session

        app = create_app()
        app.dependency_overrides[get_session] = _get_session
        app.dependency_overrides[get_model_client] = lambda: ModelClient(endpoint)
        transport = ASGITransport(app=app)
        client = AsyncClient(transport=transport, base_url="http://it")
        await client.__aenter__()
        created.append(client)
        return client

    yield _make

    for client in created:
        await client.__aexit__(None, None, None)
