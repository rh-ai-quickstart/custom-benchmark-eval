"""Benchmark authoring endpoint tests."""

import pytest
from custom_benchmark_eval_db.models import Benchmark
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


@pytest.mark.asyncio
@pytest.mark.parametrize("blank_name", ["", " ", "   ", "\t", "\n", " \t\n "])
async def test_blank_benchmark_name_is_rejected(client: AsyncClient, blank_name: str) -> None:
    """The name is the benchmark's identity: blank names are unusable everywhere else."""
    response = await client.post("/api/benchmarks", json={**DUMMY, "name": blank_name})

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail[0]["loc"] == ["body", "name"]
    # One message for every blank shape — the UI shows this text to the customer.
    assert detail[0]["msg"] == "Value error, must not be empty or only spaces"
    assert "String should have at least 1 character" not in str(detail)

    listing = await client.get("/api/benchmarks")
    assert listing.json() == []


@pytest.mark.asyncio
async def test_missing_benchmark_name_is_still_reported_as_missing(client: AsyncClient) -> None:
    """A name that is absent (not blank) must keep FastAPI's 'missing' shape."""
    response = await client.post("/api/benchmarks", json={"definition": DUMMY["definition"]})

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail[0]["loc"] == ["body", "name"]
    assert detail[0]["type"] == "missing"


@pytest.mark.asyncio
async def test_non_blank_names_are_accepted_verbatim(client: AsyncClient) -> None:
    """Existing behaviour is preserved: only *all-blank* names are rejected."""
    name = "  spaced name  "
    response = await client.post("/api/benchmarks", json={**DUMMY, "name": name})

    assert response.status_code == 201
    assert response.json()["name"] == name
    listing = await client.get("/api/benchmarks")
    assert [item["name"] for item in listing.json()] == [name]


@pytest.mark.asyncio
async def test_legacy_blank_named_benchmark_stays_readable(client: AsyncClient, session_factory) -> None:
    """Rows stored before this rule existed must not break the read path.

    The constraint is on the request model only; the response model stays
    permissive so an existing deployment cannot start returning 500s.
    """
    async with session_factory() as session:
        session.add(Benchmark(name="", description="legacy blank", definition=DUMMY["definition"]))
        await session.commit()

    listing = await client.get("/api/benchmarks")

    assert listing.status_code == 200
    assert [item["name"] for item in listing.json()] == [""]
    # ...and the rule now blocks creating another one.
    rejected = await client.post("/api/benchmarks", json={**DUMMY, "name": " "})
    assert rejected.status_code == 422
