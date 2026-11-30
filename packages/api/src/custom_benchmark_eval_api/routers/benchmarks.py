"""Benchmark definition endpoints (stub)."""

from fastapi import APIRouter, status

from custom_benchmark_eval_api.schemas import BenchmarkDefinition

router = APIRouter(prefix="/benchmarks", tags=["benchmarks"])


@router.get("", response_model=list[BenchmarkDefinition])
async def list_benchmarks() -> list[BenchmarkDefinition]:
    """List authored benchmark definitions.

    Stub: returns an empty list until persistence is wired in.
    """
    return []


@router.post("", response_model=BenchmarkDefinition, status_code=status.HTTP_201_CREATED)
async def create_benchmark(benchmark: BenchmarkDefinition) -> BenchmarkDefinition:
    """Create a new benchmark definition.

    Stub: echoes the request until persistence is wired in.
    """
    # TODO: persist the benchmark via the db package.
    return benchmark
