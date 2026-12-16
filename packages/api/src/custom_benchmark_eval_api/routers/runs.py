"""Eval run endpoints.

Submitting a run executes the benchmark against the model inline, inside the API
process, and persists the metrics. There is no Kubernetes Job execution in this
MVP: ``k8s_jobs.create_eval_job`` is a documented placeholder that raises
``NotImplementedError``, so one HTTP request carries the whole evaluation and a
long benchmark is a long request.
"""

import logging

from custom_benchmark_eval_db.models import Benchmark, EvalRun
from custom_benchmark_eval_db.models import LeaderboardEntry as LeaderboardRow
from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from custom_benchmark_eval_api.db_session import SessionDep
from custom_benchmark_eval_api.errors import InvalidBenchmarkDefinition, ModelResponseError
from custom_benchmark_eval_api.eval_runner import run_benchmark
from custom_benchmark_eval_api.model_client import ModelClientDep
from custom_benchmark_eval_api.results_store import store_run_outputs
from custom_benchmark_eval_api.schemas import EvalRunRequest, EvalRunStatus, Metrics, RunStatus

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/runs", tags=["runs"])


async def _record_failure(session: AsyncSession, run: EvalRun) -> None:
    """Best-effort: mark an already-persisted-pending run as FAILED.

    The run row is still part of this transaction (flushed, not yet committed),
    so assigning the status and committing records the failure atomically.
    Never raises; never exposes raw database details.
    """
    run_id = run.id
    try:
        run.status = RunStatus.FAILED
        await session.commit()
    except Exception:
        await session.rollback()
        logger.exception("Could not record failure state for run %s", run_id)


async def _insert_failure_record(session: AsyncSession, benchmark_id: int, model_name: str) -> None:
    """Best-effort: insert a FAILED run marker after a rolled-back transaction.

    Used when the successful-result transaction had to be rolled back (e.g. the
    leaderboard INSERT failed). The original run row no longer exists, so a
    fresh FAILED marker preserves the audit trail. Never raises.
    """
    try:
        session.add(EvalRun(benchmark_id=benchmark_id, model_name=model_name, status=RunStatus.FAILED))
        await session.commit()
    except Exception:
        await session.rollback()
        logger.exception("Could not record failure marker for benchmark %s", benchmark_id)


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
    run_id = run.id
    benchmark_id = benchmark.id

    try:
        metrics, raw_outputs = await run_benchmark(benchmark.definition, request.model_name, model_client)
    except InvalidBenchmarkDefinition as exc:
        await _record_failure(session, run)
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Benchmark '{benchmark.name}' is invalid and cannot be evaluated: {exc}",
        ) from exc
    except ModelResponseError as exc:
        await _record_failure(session, run)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Evaluation failed: {exc}",
        ) from exc
    except Exception:
        logger.exception("Eval run %s failed", run.id)
        await _record_failure(session, run)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Evaluation failed due to a model or internal error; see server logs.",
        ) from None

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
    try:
        await session.commit()
    except Exception:
        # Persistence failed (e.g. schema drift): never report success. Roll
        # back the partial transaction, record a FAILED audit marker, and
        # surface a safe message. Raw database details stay in logs.
        await session.rollback()
        logger.exception("Failed to persist evaluation result for run %s", run_id)
        await _insert_failure_record(session, benchmark_id, request.model_name)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Evaluation result could not be recorded; see server logs.",
        ) from None

    return EvalRunStatus(
        run_id=str(run.id),
        benchmark_id=benchmark.id,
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
        benchmark_id=run.benchmark_id,
        benchmark_name=benchmark.name if benchmark is not None else "",
        model_name=run.model_name,
        status=RunStatus(run.status),
        metrics=metrics,
    )
