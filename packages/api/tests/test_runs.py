"""Eval run endpoint tests."""

import pytest
from httpx import AsyncClient

DUMMY = {
    "name": "geo",
    "definition": {"cases": [{"prompt": "Capital of France?", "expected": "Paris"}], "scoring": "contains"},
}


@pytest.mark.asyncio
async def test_submit_run_scores_and_persists(client: AsyncClient) -> None:
    await client.post("/api/benchmarks", json=DUMMY)

    run = await client.post("/api/runs", json={"benchmark_name": "geo", "model_name": "granite-3.1-8b-instruct"})
    assert run.status_code == 202
    body = run.json()
    assert body["status"] == "succeeded"
    assert body["metrics"]["accuracy"] == 1.0

    status = await client.get(f"/api/runs/{body['run_id']}")
    assert status.status_code == 200
    assert status.json()["status"] == "succeeded"


@pytest.mark.asyncio
async def test_run_unknown_benchmark_returns_404(client: AsyncClient) -> None:
    missing = await client.post("/api/runs", json={"benchmark_name": "nope", "model_name": "m"})
    assert missing.status_code == 404
