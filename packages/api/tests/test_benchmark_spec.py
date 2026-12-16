"""Authoritative benchmark-definition validation tests (PR2)."""

import pytest

from custom_benchmark_eval_api.benchmark_spec import validate_definition
from custom_benchmark_eval_api.errors import InvalidBenchmarkDefinition

VALID = {
    "cases": [{"prompt": "2+2", "expected": "4"}],
    "scoring": "contains",
    "cost_per_1k_tokens": 0.5,
}


def test_valid_definition_is_normalised() -> None:
    spec = validate_definition(VALID)
    assert spec.scoring == "contains"
    assert spec.cost_per_1k_tokens == 0.5
    assert len(spec.cases) == 1


def test_defaults_applied_when_omitted() -> None:
    spec = validate_definition({"cases": [{"prompt": "p", "expected": "e"}]})
    assert spec.scoring == "contains"
    assert spec.cost_per_1k_tokens == 0.0


@pytest.mark.parametrize("bad", [None, "x", [], 123, 1.5])
def test_non_object_definition_rejected(bad: object) -> None:
    with pytest.raises(InvalidBenchmarkDefinition):
        validate_definition(bad)


@pytest.mark.parametrize(
    "definition",
    [
        {},  # missing cases
        {"scoring": "contains"},  # missing cases
        {"cases": [], "scoring": "contains"},  # empty cases
        {"cases": None},  # null cases
        {"cases": ["not-a-dict"]},  # malformed case (string)
        {"cases": [["p"]]},  # malformed case (list)
        {"cases": [{"expected": "4"}]},  # missing prompt
        {"cases": [{"prompt": "", "expected": "4"}]},  # blank prompt
        {"cases": [{"prompt": "p", "expected": ""}]},  # empty reference
        {"cases": [{"prompt": "p", "expected": "   "}]},  # whitespace reference
        {"cases": [{"prompt": "p"}]},  # missing expected
        {"cases": [{"prompt": "p", "expected": "x"}], "scoring": "fuzzy"},  # bad scoring
        {"cases": [{"prompt": "p", "expected": "x"}], "cost_per_1k_tokens": -1},  # negative cost
    ],
)
def test_invalid_definitions_rejected(definition: dict) -> None:
    with pytest.raises(InvalidBenchmarkDefinition):
        validate_definition(definition)


@pytest.mark.parametrize("value", [float("inf"), float("-inf"), float("nan")])
def test_non_finite_cost_rejected(value: float) -> None:
    with pytest.raises(InvalidBenchmarkDefinition):
        validate_definition({"cases": [{"prompt": "p", "expected": "x"}], "cost_per_1k_tokens": value})


def test_unsupported_scoring_message_is_actionable() -> None:
    with pytest.raises(InvalidBenchmarkDefinition) as excinfo:
        validate_definition({"cases": [{"prompt": "p", "expected": "x"}], "scoring": "fuzzy"})
    assert "scoring" in str(excinfo.value)


def test_empty_reference_message_is_actionable() -> None:
    with pytest.raises(InvalidBenchmarkDefinition) as excinfo:
        validate_definition({"cases": [{"prompt": "p", "expected": ""}]})
    assert "expected" in str(excinfo.value)


# --- PR2 consolidated corrections -------------------------------------------


def test_unknown_top_level_key_rejected() -> None:
    # Misspelled scoring key must not fall back to substring matching (A-2).
    definition = {"cases": [{"prompt": "p", "expected": "x"}], "scoring_method": "exact"}
    with pytest.raises(InvalidBenchmarkDefinition):
        validate_definition(definition)


def test_unknown_case_key_rejected() -> None:
    definition = {"cases": [{"prompt": "p", "expected": "x", "expected_answer": "y"}]}
    with pytest.raises(InvalidBenchmarkDefinition):
        validate_definition(definition)


def test_extra_keys_error_message_names_the_problem() -> None:
    with pytest.raises(InvalidBenchmarkDefinition) as excinfo:
        validate_definition({"cases": [{"prompt": "p", "expected": "x"}], "scorying": "exact"})
    assert "scorying" in str(excinfo.value)


def test_supported_keys_and_defaults_remain_valid() -> None:
    assert validate_definition({"cases": [{"prompt": "p", "expected": "x"}]}).scoring == "contains"
    assert validate_definition({"cases": [{"prompt": "p", "expected": "x"}], "scoring": "exact"}).scoring == "exact"


# The former "shipped example file remains compatible" test referenced the single
# generic `examples/dummy-benchmark.json`. That file was replaced by the three
# example benchmarks, and `tests/test_examples.py` now validates every shipped
# example against this contract (and through the real POST endpoint), so the
# narrower check is gone rather than duplicated.


@pytest.mark.parametrize("value", [True, False])
def test_boolean_cost_rejected(value: bool) -> None:
    with pytest.raises(InvalidBenchmarkDefinition):
        validate_definition({"cases": [{"prompt": "p", "expected": "x"}], "cost_per_1k_tokens": value})


@pytest.mark.parametrize("value", [0, 0.0, 1.5, 2])
def test_valid_pricing_accepted(value: float) -> None:
    spec = validate_definition({"cases": [{"prompt": "p", "expected": "x"}], "cost_per_1k_tokens": value})
    assert spec.cost_per_1k_tokens == float(value)


def test_misspelled_scoring_never_reaches_execution() -> None:
    # A misspelled key must fail validation before any model call happens.
    definition = {"cases": [{"prompt": "2+2", "expected": "4"}], "scoring_method": "exact"}
    with pytest.raises(InvalidBenchmarkDefinition):
        validate_definition(definition)
