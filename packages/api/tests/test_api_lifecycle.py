"""End-to-end API lifecycle tests for benchmark validation and metric correctness."""

import pytest
from custom_benchmark_eval_db.models import Benchmark
from httpx import AsyncClient

from custom_benchmark_eval_api.model_client import Completion

VALID = {
    "name": "life",
    "definition": {
        "cases": [{"prompt": "2+2", "expected": "4"}],
        "scoring": "exact",
        "cost_per_1k_tokens": 0.5,
    },
}


@pytest.mark.asyncio
async def test_create_rejects_empty_reference(client: AsyncClient) -> None:
    bad = {"name": "bad", "definition": {"cases": [{"prompt": "p", "expected": ""}]}}
    response = await client.post("/api/benchmarks", json=bad)
    assert response.status_code == 422
    assert "Invalid benchmark definition" in response.json()["detail"]
    listing = await client.get("/api/benchmarks")
    assert "bad" not in [item["name"] for item in listing.json()]


@pytest.mark.asyncio
async def test_create_rejects_empty_cases(client: AsyncClient) -> None:
    response = await client.post("/api/benchmarks", json={"name": "empty", "definition": {"cases": []}})
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_legacy_invalid_benchmark_rejected_at_run(client: AsyncClient, session_factory) -> None:
    async with session_factory() as session:
        session.add(
            Benchmark(
                name="legacy-bad",
                description=None,
                definition={"cases": [{"prompt": "p", "expected": ""}], "scoring": "contains"},
            )
        )
        await session.commit()

    response = await client.post("/api/runs", json={"benchmark_name": "legacy-bad", "model_name": "m"})
    assert response.status_code == 422
    assert "invalid" in response.json()["detail"].lower()

    board = await client.get("/api/leaderboard")
    assert all(row["benchmark_name"] != "legacy-bad" for row in board.json())


@pytest.mark.asyncio
async def test_missing_usage_succeeds_with_null_metrics_and_persists(make_api_client) -> None:
    class MissingUsage:
        async def complete(self, model: str, prompt: str, max_tokens: int = 256) -> Completion:
            return Completion(text="4", tokens=None, usage_note="usage omitted")

    client = await make_api_client(MissingUsage())
    assert (await client.post("/api/benchmarks", json=VALID)).status_code == 201

    response = await client.post("/api/runs", json={"benchmark_name": "life", "model_name": "m"})
    assert response.status_code == 202
    body = response.json()
    assert body["status"] == "succeeded"
    assert body["metrics"]["accuracy"] == 1.0
    assert body["metrics"]["tokens"] is None
    assert body["metrics"]["cost"] is None
    assert isinstance(body["metrics"]["time"], (int, float))

    # Retrieval preserves the null metrics (persistence round-trip).
    status = await client.get(f"/api/runs/{body['run_id']}")
    assert status.status_code == 200
    got = status.json()["metrics"]
    assert got["tokens"] is None and got["cost"] is None
    assert got["accuracy"] == 1.0

    # Leaderboard reflects null metrics honestly.
    board = (await client.get("/api/leaderboard")).json()
    assert len(board) == 1
    assert board[0]["metrics"]["tokens"] is None
    assert board[0]["metrics"]["cost"] is None


@pytest.mark.asyncio
async def test_malformed_usage_succeeds_with_null_metrics(make_api_client) -> None:
    class MalformedUsage:
        async def complete(self, model: str, prompt: str, max_tokens: int = 256) -> Completion:
            # Invalid (non-integer) usage is unreliable -> unavailable, not a failure.
            return Completion(text="4", tokens="bogus", usage_note="malformed")  # type: ignore[arg-type]

    client = await make_api_client(MalformedUsage())
    assert (await client.post("/api/benchmarks", json=VALID)).status_code == 201
    response = await client.post("/api/runs", json={"benchmark_name": "life", "model_name": "m"})
    assert response.status_code == 202
    body = response.json()
    assert body["status"] == "succeeded"
    assert body["metrics"]["accuracy"] == 1.0
    assert body["metrics"]["tokens"] is None
    assert body["metrics"]["cost"] is None


@pytest.mark.asyncio
async def test_genuine_zero_tokens_is_persisted_as_zero(make_api_client) -> None:
    class ZeroUsage:
        async def complete(self, model: str, prompt: str, max_tokens: int = 256) -> Completion:
            return Completion(text="4", tokens=0)

    client = await make_api_client(ZeroUsage())
    assert (await client.post("/api/benchmarks", json=VALID)).status_code == 201
    body = (await client.post("/api/runs", json={"benchmark_name": "life", "model_name": "m"})).json()
    assert body["metrics"]["tokens"] == 0
    assert body["metrics"]["cost"] == 0.0

    board = (await client.get("/api/leaderboard")).json()
    assert board[0]["metrics"]["tokens"] == 0
    assert board[0]["metrics"]["cost"] == 0.0


@pytest.mark.asyncio
async def test_error_response_does_not_leak_internal_details(make_api_client) -> None:
    class Boom:
        async def complete(self, model: str, prompt: str, max_tokens: int = 256) -> Completion:
            raise RuntimeError("SECRET internal detail 12345")

    client = await make_api_client(Boom())
    assert (await client.post("/api/benchmarks", json=VALID)).status_code == 201

    response = await client.post("/api/runs", json={"benchmark_name": "life", "model_name": "m"})
    assert response.status_code == 502
    assert "SECRET" not in response.text
    assert "internal error" in response.json()["detail"].lower()


@pytest.mark.asyncio
async def test_malformed_answer_fails_run_and_does_not_pollute_leaderboard(make_api_client) -> None:
    class NullContent:
        async def complete(self, model: str, prompt: str, max_tokens: int = 256) -> Completion:
            return Completion(text=None, tokens=5)  # type: ignore[arg-type]

    client = await make_api_client(NullContent())
    assert (await client.post("/api/benchmarks", json=VALID)).status_code == 201
    response = await client.post("/api/runs", json={"benchmark_name": "life", "model_name": "m"})
    assert response.status_code == 502
    board = (await client.get("/api/leaderboard")).json()
    assert board == []


@pytest.mark.asyncio
async def test_successful_run_and_leaderboard_expose_benchmark_id(client: AsyncClient) -> None:
    created = await client.post("/api/benchmarks", json=VALID)
    assert created.status_code == 201

    run = await client.post("/api/runs", json={"benchmark_name": "life", "model_name": "granite"})
    assert run.status_code == 202
    body = run.json()
    assert body["status"] == "succeeded"
    assert body["benchmark_id"] is not None
    assert body["metrics"]["accuracy"] == 1.0

    status = await client.get(f"/api/runs/{body['run_id']}")
    assert status.status_code == 200
    assert status.json()["benchmark_id"] == body["benchmark_id"]

    board = await client.get("/api/leaderboard")
    rows = board.json()
    assert len(rows) == 1
    assert rows[0]["benchmark_id"] == body["benchmark_id"]
    assert rows[0]["metrics"]["accuracy"] == 1.0
