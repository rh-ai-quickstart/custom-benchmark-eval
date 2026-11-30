"""Benchmark authoring endpoint tests."""

import pytest
from httpx import AsyncClient

DUMMY = {
    "name": "math",
    "description": "basic arithmetic",
    "definition": {"cases": [{"prompt": "2+2=?", "expected": "4"}], "scoring": "contains"},
}


@pytest.mark.asyncio
async def test_create_and_list_benchmark(client: AsyncClient) -> None:
    created = await client.post("/api/benchmarks", json=DUMMY)
    assert created.status_code == 201

    listing = await client.get("/api/benchmarks")
    assert listing.status_code == 200
    assert "math" in [b["name"] for b in listing.json()]


@pytest.mark.asyncio
async def test_duplicate_benchmark_conflicts(client: AsyncClient) -> None:
    await client.post("/api/benchmarks", json=DUMMY)
    duplicate = await client.post("/api/benchmarks", json=DUMMY)
    assert duplicate.status_code == 409
