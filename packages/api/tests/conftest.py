"""Shared pytest fixtures: in-memory SQLite DB and a fake model client."""

from collections.abc import AsyncIterator

import pytest_asyncio
from custom_benchmark_eval_db.models import Base
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from custom_benchmark_eval_api.db_session import get_session
from custom_benchmark_eval_api.main import create_app
from custom_benchmark_eval_api.model_client import Completion, ModelClient, get_model_client


class FakeModelClient(ModelClient):
    """Deterministic model client for tests (no network)."""

    def __init__(self) -> None:
        pass

    async def complete(self, model: str, prompt: str, max_tokens: int = 256) -> Completion:
        text = "4" if "2+2" in prompt else "Paris"
        return Completion(text=text, tokens=5)


@pytest_asyncio.fixture
async def engine() -> AsyncIterator[AsyncEngine]:
    eng = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        poolclass=StaticPool,
        connect_args={"check_same_thread": False},
    )
    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield eng
    await eng.dispose()


@pytest_asyncio.fixture
async def client(engine: AsyncEngine) -> AsyncIterator[AsyncClient]:
    factory = async_sessionmaker(engine, expire_on_commit=False)

    async def _get_session() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    app = create_app()
    app.dependency_overrides[get_session] = _get_session
    app.dependency_overrides[get_model_client] = FakeModelClient
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as test_client:
        yield test_client
