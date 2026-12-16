"""Contract tests for the shipped example benchmarks.

The JSON files in ``examples/`` are the single source of truth for the examples:
the UI imports them, the documentation points at them, and customers POST them
with ``curl``. If one of them drifts out of the authoritative contract, the
onboarding path the quickstart advertises is broken — so every file is exercised
through the real API boundary here, not just re-validated in isolation.
"""

import json
from pathlib import Path
from typing import Any

import pytest
from httpx import AsyncClient

from custom_benchmark_eval_api.benchmark_spec import validate_definition

EXAMPLES_DIR = Path(__file__).resolve().parents[3] / "examples"
EXAMPLE_FILES = sorted(EXAMPLES_DIR.glob("*.json"))

# The three examples the quickstart promises (and the UI offers). Pinned so a
# stray file cannot silently change what a reviewer or customer sees.
EXPECTED_FILES = [
    "administrative-information-extraction.json",
    "administrative-request-classification.json",
    "public-service-information-comprehension.json",
]


def load_example(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def test_exactly_three_examples_are_shipped() -> None:
    assert [path.name for path in EXAMPLE_FILES] == EXPECTED_FILES


def test_example_names_are_unique_and_understandable() -> None:
    examples = [load_example(path) for path in EXAMPLE_FILES]
    names = [example["name"] for example in examples]

    assert len(set(names)) == len(names)
    for name in names:
        # A customer reads this in a picker: it must be a readable title, not a slug.
        assert name.strip() == name
        assert len(name) >= 10
        assert name != name.lower().replace(" ", "-")


@pytest.mark.parametrize("path", EXAMPLE_FILES, ids=[path.stem for path in EXAMPLE_FILES])
def test_example_files_are_complete_create_bodies(path: Path) -> None:
    """Each file must be exactly what POST /api/benchmarks accepts — no envelope."""
    example = load_example(path)

    assert set(example) == {"name", "description", "definition"}
    assert isinstance(example["description"], str) and example["description"].strip()


@pytest.mark.parametrize("path", EXAMPLE_FILES, ids=[path.stem for path in EXAMPLE_FILES])
def test_example_definitions_pass_the_authoritative_contract(path: Path) -> None:
    example = load_example(path)
    # Raises InvalidBenchmarkDefinition if the file is not a valid definition.
    spec = validate_definition(example["definition"])

    assert spec.scoring in {"exact", "contains"}
    # "Approximately five cases" — enough to be meaningful, small enough to read.
    assert 3 <= len(spec.cases) <= 7
    for case in spec.cases:
        assert case.prompt.strip()
        assert case.expected.strip()
    assert spec.cost_per_1k_tokens >= 0


def test_both_scoring_methods_are_demonstrated() -> None:
    scorings = {load_example(path)["definition"]["scoring"] for path in EXAMPLE_FILES}
    assert scorings == {"exact", "contains"}


@pytest.mark.asyncio
@pytest.mark.parametrize("path", EXAMPLE_FILES, ids=[path.stem for path in EXAMPLE_FILES])
async def test_examples_can_be_posted_verbatim(client: AsyncClient, path: Path) -> None:
    """The documented `curl --data-binary @examples/<file>.json` path works."""
    example = load_example(path)

    response = await client.post("/api/benchmarks", json=example)

    assert response.status_code == 201, response.text
    created = response.json()
    assert created["name"] == example["name"]
    assert created["description"] == example["description"]
    assert created["definition"] == example["definition"]

    listing = await client.get("/api/benchmarks")
    assert [item["name"] for item in listing.json()] == [example["name"]]
    assert isinstance(listing.json()[0]["id"], int)


@pytest.mark.asyncio
@pytest.mark.parametrize("path", EXAMPLE_FILES, ids=[path.stem for path in EXAMPLE_FILES])
async def test_example_name_collisions_are_reported(client: AsyncClient, path: Path) -> None:
    """Loading an example twice must fail clearly instead of silently duplicating it."""
    example = load_example(path)
    assert (await client.post("/api/benchmarks", json=example)).status_code == 201

    duplicate = await client.post("/api/benchmarks", json=example)

    assert duplicate.status_code == 409
    assert example["name"] in duplicate.json()["detail"]
