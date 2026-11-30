"""Leaderboard endpoint tests."""

import pytest
from httpx import AsyncClient

DUMMY = {
    "name": "geo2",
    "definition": {"cases": [{"prompt": "Capital of France?", "expected": "Paris"}], "scoring": "contains"},
}


@pytest.mark.asyncio
async def test_leaderboard_lists_completed_run(client: AsyncClient) -> None:
    empty = await client.get("/api/leaderboard")
    assert empty.status_code == 200
    assert empty.json() == []

    await client.post("/api/benchmarks", json=DUMMY)
    await client.post("/api/runs", json={"benchmark_name": "geo2", "model_name": "granite"})

    board = await client.get("/api/leaderboard")
    assert board.status_code == 200
    rows = board.json()
    assert len(rows) == 1
    assert rows[0]["benchmark_name"] == "geo2"
    assert rows[0]["metrics"]["accuracy"] == 1.0
