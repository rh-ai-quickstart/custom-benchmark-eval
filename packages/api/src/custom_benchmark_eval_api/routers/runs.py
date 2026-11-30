"""Eval run endpoints.

Submitting a run executes the benchmark against the model inline and persists
the metrics. On-cluster, the same evaluation logic (eval_runner) is intended to
run inside a Kubernetes Job; see k8s_jobs.create_eval_job.
"""

from custom_benchmark_eval_db.models import Benchmark, EvalRun
from custom_benchmark_eval_db.models import LeaderboardEntry as LeaderboardRow
from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from custom_benchmark_eval_api.db_session import SessionDep
from custom_benchmark_eval_api.eval_runner import run_benchmark
from custom_benchmark_eval_api.model_client import ModelClientDep
from custom_benchmark_eval_api.results_store import store_run_outputs
from custom_benchmark_eval_api.schemas import EvalRunRequest, EvalRunStatus, Metrics, RunStatus

router = APIRouter(prefix="/runs", tags=["runs"])


@router.post("", response_model=EvalRunStatus, status_code=status.HTTP_202_ACCEPTED)
async def submit_run(
    request: EvalRunRequest,
    session: SessionDep,
    model_client: ModelClientDep,
) -> EvalRunStatus:
    """Run a benchmark against a model and record the result."""
    benchmark = (
        await session.execute(select(Benchmark).where(Benchmark.name == request.benchmark_name))
    ).scalar_one_or_none()
    if benchmark is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Benchmark '{request.benchmark_name}' not found",
        )

    run = EvalRun(benchmark_id=benchmark.id, model_name=request.model_name, status=RunStatus.RUNNING)
    session.add(run)
    await session.flush()

    try:
        metrics, raw_outputs = await run_benchmark(benchmark.definition, request.model_name, model_client)
    except Exception as exc:
        run.status = RunStatus.FAILED
        await session.commit()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Eval run failed: {exc}",
        ) from exc

    store_run_outputs(str(run.id), raw_outputs)
    session.add(
        LeaderboardRow(
            run_id=run.id,
            model_name=request.model_name,
            benchmark_name=benchmark.name,
            accuracy=metrics.accuracy,
            tokens=metrics.tokens,
            cost_usd=metrics.cost,
            duration_seconds=metrics.time,
        )
    )
    run.status = RunStatus.SUCCEEDED
    await session.commit()

    return EvalRunStatus(
        run_id=str(run.id),
        benchmark_name=benchmark.name,
        model_name=request.model_name,
        status=RunStatus.SUCCEEDED,
        metrics=metrics,
    )


@router.get("/{run_id}", response_model=EvalRunStatus)
async def get_run_status(run_id: int, session: SessionDep) -> EvalRunStatus:
    """Return the status and metrics of a run."""
    run = await session.get(EvalRun, run_id)
    if run is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Run {run_id} not found")

    benchmark = await session.get(Benchmark, run.benchmark_id)
    entry = (await session.execute(select(LeaderboardRow).where(LeaderboardRow.run_id == run.id))).scalars().first()
    metrics = (
        Metrics(
            accuracy=entry.accuracy,
            tokens=entry.tokens,
            cost=entry.cost_usd,
            time=entry.duration_seconds,
        )
        if entry is not None
        else None
    )
    return EvalRunStatus(
        run_id=str(run.id),
        benchmark_name=benchmark.name if benchmark is not None else "",
        model_name=run.model_name,
        status=RunStatus(run.status),
        metrics=metrics,
    )
