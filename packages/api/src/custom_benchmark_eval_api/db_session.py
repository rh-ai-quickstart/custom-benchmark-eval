"""Async database session dependency for the API."""

from collections.abc import AsyncIterator
from typing import Annotated

from custom_benchmark_eval_db.session import async_session_factory
from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession


async def get_session() -> AsyncIterator[AsyncSession]:
    """Yield an async session, committing/rolling back via the caller."""
    async with async_session_factory() as session:
        yield session


SessionDep = Annotated[AsyncSession, Depends(get_session)]
