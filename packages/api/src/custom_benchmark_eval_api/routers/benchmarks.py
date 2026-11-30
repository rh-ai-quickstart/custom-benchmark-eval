"""Benchmark authoring endpoints."""

from custom_benchmark_eval_db.models import Benchmark
from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from custom_benchmark_eval_api.db_session import SessionDep
from custom_benchmark_eval_api.schemas import BenchmarkDefinition

router = APIRouter(prefix="/benchmarks", tags=["benchmarks"])


@router.get("", response_model=list[BenchmarkDefinition])
async def list_benchmarks(session: SessionDep) -> list[BenchmarkDefinition]:
    """List authored benchmark definitions."""
    result = await session.execute(select(Benchmark).order_by(Benchmark.name))
    return [
        BenchmarkDefinition(name=row.name, description=row.description, definition=row.definition)
        for row in result.scalars()
    ]


@router.post("", response_model=BenchmarkDefinition, status_code=status.HTTP_201_CREATED)
async def create_benchmark(benchmark: BenchmarkDefinition, session: SessionDep) -> BenchmarkDefinition:
    """Create a new benchmark definition."""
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
