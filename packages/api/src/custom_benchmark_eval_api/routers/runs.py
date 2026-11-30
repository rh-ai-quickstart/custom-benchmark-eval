"""Eval run endpoints (stub).

Submitting a run would create a Kubernetes Job that evaluates an on-cluster
model against a benchmark. Status endpoints report Job progress.
"""

from fastapi import APIRouter, status

from custom_benchmark_eval_api.schemas import EvalRunRequest, EvalRunStatus, RunStatus

router = APIRouter(prefix="/runs", tags=["runs"])


@router.post("", response_model=EvalRunStatus, status_code=status.HTTP_202_ACCEPTED)
async def submit_run(request: EvalRunRequest) -> EvalRunStatus:
    """Submit an eval run.

    Stub: would call ``k8s_jobs.create_eval_job`` to launch a Kubernetes Job.
    """
    # TODO: create the eval Job and persist run metadata.
    return EvalRunStatus(
        run_id="stub-run-id",
        benchmark_name=request.benchmark_name,
        model_name=request.model_name,
        status=RunStatus.PENDING,
    )


@router.get("/{run_id}", response_model=EvalRunStatus)
async def get_run_status(run_id: str) -> EvalRunStatus:
    """Get the status of a submitted eval run.

    Stub: returns a placeholder status until Job polling is wired in.
    """
    # TODO: look up Job/run status from Kubernetes and the db package.
    return EvalRunStatus(
        run_id=run_id,
        benchmark_name="",
        model_name="",
        status=RunStatus.PENDING,
    )
