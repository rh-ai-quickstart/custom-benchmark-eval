"""Failure-path coverage: the successful-result persistence transaction.

If the INSERT into ``leaderboard_entries`` fails at COMMIT time (e.g. schema
drift, capacity limits, an unhandled constraint), the API must:

* never report success;
* roll back the partial transaction (no half-written run);
* record a FAILED run marker best-effort for the audit trail;
* answer with a safe message (no raw database details).
"""

import pytest
from custom_benchmark_eval_db.models import EvalRun
from custom_benchmark_eval_db.models import LeaderboardEntry as LeaderboardRow
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


@pytest.mark.asyncio
async def test_leaderboard_commit_failure_yields_controlled_500(monkeypatch, client, session_factory) -> None:
    # The conftest fake model client answers "4" for any "2+2" prompt.
    assert (
        await client.post(
            "/api/benchmarks",
            json={
                "name": "commit-failure-bench",
                "definition": {
                    "cases": [{"prompt": "2+2", "expected": "4"}, {"prompt": "3+3", "expected": "6"}],
                    "scoring": "contains",
                },
            },
        )
    ).status_code == 201

    original_commit = AsyncSession.commit
    state = {"failed": 0}

    async def flaky_commit(self: AsyncSession) -> None:
        # Fail the first commit of the run request (the leaderboard flush),
        # then let the failure-audit commit pass through.
        if state["failed"] == 0:
            state["failed"] += 1
            raise RuntimeError("simulated persistence outage SECRET-DB-DETAILS")
        await original_commit(self)

    monkeypatch.setattr(AsyncSession, "commit", flaky_commit)

    resp = await client.post("/api/runs", json={"benchmark_name": "commit-failure-bench", "model_name": "m"})
    assert resp.status_code == 500
    # Safe message only; raw database details must not reach the client.
    assert "SECRET-DB-DETAILS" not in resp.text
    assert "could not be recorded" in resp.json()["detail"]

    async with session_factory() as session:
        runs = (await session.execute(select(EvalRun))).scalars().all()
        rows = (await session.execute(select(LeaderboardRow))).scalars().all()
        # The success-path transaction was rolled back; exactly one FAILED
        # audit marker exists, and no leaderboard row was written.
        assert len(rows) == 0
        assert len(runs) == 1
        assert runs[0].status == "failed"
        assert runs[0].benchmark_id is not None
