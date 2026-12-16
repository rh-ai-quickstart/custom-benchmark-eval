"""Benchmark authoring endpoints."""

from custom_benchmark_eval_db.models import Benchmark
from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from custom_benchmark_eval_api.benchmark_spec import validate_definition
from custom_benchmark_eval_api.db_session import SessionDep
from custom_benchmark_eval_api.errors import InvalidBenchmarkDefinition
from custom_benchmark_eval_api.schemas import BenchmarkCreate, BenchmarkDefinition, BenchmarkListItem

router = APIRouter(prefix="/benchmarks", tags=["benchmarks"])


@router.get("", response_model=list[BenchmarkListItem])
async def list_benchmarks(session: SessionDep) -> list[BenchmarkListItem]:
    """List saved benchmark definitions, including their immutable identity."""
    result = await session.execute(select(Benchmark).order_by(Benchmark.name))
    return [
        BenchmarkListItem(
            id=row.id,
            name=row.name,
            description=row.description,
            definition=row.definition,
        )
        for row in result.scalars()
    ]


@router.post("", response_model=BenchmarkDefinition, status_code=status.HTTP_201_CREATED)
async def create_benchmark(benchmark: BenchmarkCreate, session: SessionDep) -> BenchmarkDefinition:
    """Create a new benchmark definition."""
    # Reject empty/malformed/invalid definitions up front with an actionable
    # message instead of storing data that would later produce misleading runs.
    # The request model already rejected a blank name (see BenchmarkCreate).
    try:
        validate_definition(benchmark.definition)
    except InvalidBenchmarkDefinition as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Invalid benchmark definition: {exc}",
        ) from exc

    existing = await session.execute(select(Benchmark).where(Benchmark.name == benchmark.name))
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Benchmark '{benchmark.name}' already exists",
        )
    session.add(
        Benchmark(
            name=benchmark.name,
            description=benchmark.description,
            definition=benchmark.definition,
        )
    )
    await session.commit()
    return benchmark
