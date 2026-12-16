"""PostgreSQL-backed evaluation lifecycle integration scenarios (PR2).

Each scenario uses the real FastAPI app, a real PostgreSQL database, and a
deterministic in-process OpenAI-compatible model stub (no external model, GPU
or paid service). Synthetic data only.
"""

from __future__ import annotations

import math

import pytest
from custom_benchmark_eval_db.models import Benchmark
from model_stub import ModelStub

# Deterministic nine-case fixture (corrected; the historical ten-case fixture's
# empty-reference row is intentionally excluded).
MAPPING = {
    "2+2": ("4", 3),
    "capital_france": ("Paris.", 4),
    "sky_color": ("The sky is blue", 6),
    "cat_leg_count": ("14", 2),
    "spell_cat_upper": ("CAT", 3),
    "unicode_cafe": ("CAFÉ", 4),
    "punct_yes": ("Yes, indeed!", 5),
    "padded_paris": ("  Paris  ", 4),
    "verbose_unknown": ("I do not know.", 6),
}
EXPECTED = {
    "2+2": "4",
    "capital_france": "Paris",
    "sky_color": "blue",
    "cat_leg_count": "4",
    "spell_cat_upper": "cat",
    "unicode_cafe": "café",
    "punct_yes": "yes",
    "padded_paris": "Paris",
    "verbose_unknown": "Paris",
}
NINE_BENCHMARK = {
    "name": "nine-case",
    "description": "deterministic nine-case reference",
    "definition": {
        "cases": [{"prompt": p, "expected": e} for p, e in EXPECTED.items()],
        "scoring": "contains",
        "cost_per_1k_tokens": 0.5,
    },
}
NINE_ACCURACY = 8 / 9
NINE_TOKENS = 37
NINE_COST = 0.0185


def _bench(name: str, cases: list[dict[str, str]], scoring: str = "contains", cost: float = 0.5) -> dict:
    return {"name": name, "definition": {"cases": cases, "scoring": scoring, "cost_per_1k_tokens": cost}}


@pytest.mark.asyncio
async def test_scenario_a_valid_complete_evaluation(make_client) -> None:
    with ModelStub(MAPPING) as stub:
        client = await make_client(stub.endpoint)
        assert (await client.post("/api/benchmarks", json=NINE_BENCHMARK)).status_code == 201

        run = await client.post("/api/runs", json={"benchmark_name": "nine-case", "model_name": "stub"})
        assert run.status_code == 202
        body = run.json()
        assert body["status"] == "succeeded"
        assert math.isclose(body["metrics"]["accuracy"], NINE_ACCURACY, abs_tol=1e-12)
        assert body["metrics"]["tokens"] == NINE_TOKENS
        assert math.isclose(body["metrics"]["cost"], NINE_COST, abs_tol=1e-12)
        assert body["metrics"]["time"] >= 0.0
        assert body["benchmark_id"] is not None

        # Persistence + retrieval round-trip.
        status = (await client.get(f"/api/runs/{body['run_id']}")).json()
        assert status["metrics"]["tokens"] == NINE_TOKENS
        assert math.isclose(status["metrics"]["cost"], NINE_COST, abs_tol=1e-12)
        assert status["benchmark_id"] == body["benchmark_id"]

        # Leaderboard reflects the same, with a consistent benchmark_id.
        board = (await client.get("/api/leaderboard")).json()
        assert len(board) == 1
        assert board[0]["benchmark_id"] == body["benchmark_id"]
        assert board[0]["metrics"]["tokens"] == NINE_TOKENS
        assert math.isclose(board[0]["metrics"]["cost"], NINE_COST, abs_tol=1e-12)


@pytest.mark.asyncio
async def test_scenario_b_valid_evaluation_with_unavailable_usage(make_client) -> None:
    with ModelStub(MAPPING, omit_usage=("sky_color",)) as stub:
        client = await make_client(stub.endpoint)
        assert (await client.post("/api/benchmarks", json=NINE_BENCHMARK)).status_code == 201

        run = await client.post("/api/runs", json={"benchmark_name": "nine-case", "model_name": "stub"})
        assert run.status_code == 202
        body = run.json()
        assert body["status"] == "succeeded"
        # Identical accuracy, valid duration, but accounting metrics unavailable.
        assert math.isclose(body["metrics"]["accuracy"], NINE_ACCURACY, abs_tol=1e-12)
        assert body["metrics"]["tokens"] is None
        assert body["metrics"]["cost"] is None
        assert body["metrics"]["time"] >= 0.0

        status = (await client.get(f"/api/runs/{body['run_id']}")).json()
        assert status["metrics"]["tokens"] is None
        assert status["metrics"]["cost"] is None
        assert math.isclose(status["metrics"]["accuracy"], NINE_ACCURACY, abs_tol=1e-12)

        board = (await client.get("/api/leaderboard")).json()
        assert len(board) == 1
        assert board[0]["metrics"]["tokens"] is None
        assert board[0]["metrics"]["cost"] is None


@pytest.mark.asyncio
async def test_scenario_c_invalid_benchmark_rejected_without_model_call(make_client) -> None:
    with ModelStub(MAPPING) as stub:
        client = await make_client(stub.endpoint)
        bad = _bench("bad-empty-ref", [{"prompt": "p", "expected": ""}])
        resp = await client.post("/api/benchmarks", json=bad)
        assert resp.status_code == 422
        assert "Invalid benchmark definition" in resp.json()["detail"]
        assert stub.calls == []  # no model request for an invalid definition
        assert (await client.get("/api/leaderboard")).json() == []


@pytest.mark.asyncio
async def test_scenario_d_legacy_invalid_benchmark_rejected_at_run(make_client, session_factory) -> None:
    async with session_factory() as session:
        session.add(
            Benchmark(
                name="legacy-bad",
                description=None,
                definition={"cases": [{"prompt": "p", "expected": ""}], "scoring": "contains"},
            )
        )
        await session.commit()

    with ModelStub(MAPPING) as stub:
        client = await make_client(stub.endpoint)
        resp = await client.post("/api/runs", json={"benchmark_name": "legacy-bad", "model_name": "stub"})
        assert resp.status_code == 422
        assert "invalid" in resp.json()["detail"].lower()
        assert stub.calls == []  # rejected before any model execution
        assert (await client.get("/api/leaderboard")).json() == []


@pytest.mark.asyncio
async def test_scenario_e_model_request_failure_safe_and_no_leaderboard(make_client) -> None:
    with ModelStub(MAPPING, http500=("boom",)) as stub:
        client = await make_client(stub.endpoint)
        bench = _bench("boom-bench", [{"prompt": "boom", "expected": "x"}])
        assert (await client.post("/api/benchmarks", json=bench)).status_code == 201

        resp = await client.post("/api/runs", json={"benchmark_name": "boom-bench", "model_name": "stub"})
        assert resp.status_code == 502
        # Safe customer-facing message; no upstream body / internal detail leaked.
        assert "SECRET" not in resp.text
        assert "internal error" in resp.json()["detail"].lower()
        assert (await client.get("/api/leaderboard")).json() == []


@pytest.mark.asyncio
async def test_scenario_e_malformed_answer_fails_without_leaderboard(make_client) -> None:
    with ModelStub(MAPPING, null_content=("broken",)) as stub:
        client = await make_client(stub.endpoint)
        bench = _bench("broken-bench", [{"prompt": "broken", "expected": "x"}])
        assert (await client.post("/api/benchmarks", json=bench)).status_code == 201

        resp = await client.post("/api/runs", json={"benchmark_name": "broken-bench", "model_name": "stub"})
        assert resp.status_code == 502
        assert (await client.get("/api/leaderboard")).json() == []


@pytest.mark.asyncio
async def test_scenario_g_malformed_usage_keeps_answer_evaluable(make_client) -> None:
    # A malformed usage object must not affect answer scoring: accuracy and
    # duration remain available; token/cost aggregate is null, never partial.
    with ModelStub(MAPPING, malformed_usage=("2+2",)) as stub:
        client = await make_client(stub.endpoint)
        two_case = {
            "name": "malformed-usage-bench",
            "definition": {
                "cases": [
                    {"prompt": "2+2", "expected": "4"},
                    {"prompt": "capital_france", "expected": "Paris"},
                ],
                "scoring": "contains",
                "cost_per_1k_tokens": 0.5,
            },
        }
        assert (await client.post("/api/benchmarks", json=two_case)).status_code == 201

        run = await client.post("/api/runs", json={"benchmark_name": "malformed-usage-bench", "model_name": "stub"})
        assert run.status_code == 202
        body = run.json()
        assert body["status"] == "succeeded"
        assert math.isclose(body["metrics"]["accuracy"], 1.0, abs_tol=1e-12)
        assert body["metrics"]["time"] >= 0.0
        # One case reported malformed usage -> aggregate unavailable, never a partial sum.
        assert body["metrics"]["tokens"] is None
        assert body["metrics"]["cost"] is None

        board = (await client.get("/api/leaderboard")).json()
        assert len(board) == 1
        assert board[0]["metrics"]["tokens"] is None
        assert board[0]["metrics"]["cost"] is None
