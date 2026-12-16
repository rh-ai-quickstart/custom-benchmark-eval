"""Helpers for launching eval runs as Kubernetes Jobs.

These helpers use the official Kubernetes client with in-cluster config. They are
not called by the API yet: evaluation currently runs inline (see ``routers/runs.py``),
and the bodies are intentionally left as stubs for the documented follow-up.
"""

from custom_benchmark_eval_api.config import Settings


def create_eval_job(
    *,
    run_id: str,
    benchmark_name: str,
    model_name: str,
    settings: Settings,
) -> str:
    """Create a Kubernetes Job that evaluates a model against a benchmark.

    Would load in-cluster config (``kubernetes.config.load_incluster_config``)
    and create a batch/v1 Job in ``settings.JOB_NAMESPACE`` using
    ``settings.JOB_IMAGE``.

    Returns the created Job name.
    """
    raise NotImplementedError("Eval Job creation is not implemented in the scaffold.")
