"""Deterministic evaluation-runner regression tests (methodology oracle).

The fixtures are a generic, deterministic historical benchmark used to guard
the scoring behaviour: the ten-case set below contains the known-invalid row
(an empty reference answer) and must be *rejected*, and the nine-case set is
the corrected fixture whose expected metrics were calculated independently of
the implementation. The fixtures are synthetic and contain no environment-
specific references.

PR2 supplemental: token usage / estimated cost are nullable. When any case
lacks reliable usage the aggregate is ``None`` (unavailable), never zero and
never a partial sum. Accuracy and duration are still reported.
"""

import math
from typing import Any

import pytest
from pydantic import ValidationError

from custom_benchmark_eval_api.errors import InvalidBenchmarkDefinition, ModelResponseError
from custom_benchmark_eval_api.eval_runner import _score, run_benchmark
from custom_benchmark_eval_api.model_client import Completion
from custom_benchmark_eval_api.schemas import Metrics

# Historical TEN-case benchmark: row 5 ("say_nothing") has an empty reference.
TEN_CASE = [
    ("2+2", "4", "4", 3),
    ("capital_france", "Paris", "Paris.", 4),
    ("sky_color", "blue", "The sky is blue", 6),
    ("cat_leg_count", "4", "14", 2),
    ("say_nothing", "", "", 1),  # INVALID empty reference
    ("spell_cat_upper", "cat", "CAT", 3),
    ("unicode_cafe", "café", "CAFÉ", 4),
    ("punct_yes", "yes", "Yes, indeed!", 5),
    ("padded_paris", "Paris", "  Paris  ", 4),
    ("verbose_unknown", "Paris", "I do not know.", 6),
]

# Corrected NINE-case fixture: the invalid empty-reference case removed.
NINE_CASE = [row for row in TEN_CASE if row[0] != "say_nothing"]
# Independently calculated expectations (0.5 per 1k tokens).
NINE_TOKENS = 37
NINE_COST = 0.0185


class ScriptedClient:
    def __init__(self, mapping: dict[str, tuple[str, int | None]]) -> None:
        self._mapping = mapping

    async def complete(self, model: str, prompt: str, max_tokens: int = 256) -> Completion:
        output, tokens = self._mapping[prompt]
        note = "usage omitted" if tokens is None else None
        return Completion(text=output, tokens=tokens, usage_note=note)


class RawTokensClient:
    """Returns a fixed (possibly invalid) ``tokens`` value for one case."""

    def __init__(self, text: str, tokens: object) -> None:
        self._text = text
        self._tokens = tokens

    async def complete(self, model: str, prompt: str, max_tokens: int = 256) -> Completion:
        return Completion(text=self._text, tokens=self._tokens)  # type: ignore[arg-type]


def _mapping(rows: list[tuple[str, str, str, int]]) -> dict[str, tuple[str, int | None]]:
    return {prompt: (output, tokens) for prompt, _expected, output, tokens in rows}


def _definition(rows: list[tuple[str, str, str, int]], scoring: str, cost: float = 0.5) -> dict[str, Any]:
    return {
        "cases": [{"prompt": prompt, "expected": expected} for prompt, expected, _o, _t in rows],
        "scoring": scoring,
        "cost_per_1k_tokens": cost,
    }


def _single(prompt: str = "p", expected: str = "x", scoring: str = "contains", cost: float = 0.5) -> dict[str, Any]:
    return {"cases": [{"prompt": prompt, "expected": expected}], "scoring": scoring, "cost_per_1k_tokens": cost}


# --- Oracle: historical ten-case rejection and corrected nine-case metrics -----


@pytest.mark.asyncio
async def test_ten_case_historical_fixture_is_rejected() -> None:
    with pytest.raises(InvalidBenchmarkDefinition):
        await run_benchmark(_definition(TEN_CASE, "contains"), "m", ScriptedClient(_mapping(TEN_CASE)))


@pytest.mark.asyncio
async def test_corrected_nine_case_contains_metrics() -> None:
    metrics, raw = await run_benchmark(_definition(NINE_CASE, "contains"), "m", ScriptedClient(_mapping(NINE_CASE)))
    assert metrics.tokens == NINE_TOKENS
    assert metrics.accuracy == pytest.approx(8 / 9)
    assert metrics.cost == pytest.approx(NINE_COST, abs=1e-12)
    assert sum(1 for row in raw if row["correct"]) == 8


@pytest.mark.asyncio
async def test_corrected_nine_case_exact_metrics() -> None:
    metrics, raw = await run_benchmark(_definition(NINE_CASE, "exact"), "m", ScriptedClient(_mapping(NINE_CASE)))
    assert metrics.tokens == NINE_TOKENS
    assert metrics.accuracy == pytest.approx(4 / 9)
    assert metrics.cost == pytest.approx(NINE_COST, abs=1e-12)
    assert sum(1 for row in raw if row["correct"]) == 4


@pytest.mark.asyncio
async def test_nine_case_one_omitted_usage_keeps_accuracy_nulls_aggregate() -> None:
    """Second controlled oracle: omit usage for one case -> identical accuracy, null agg."""
    mapping = _mapping(NINE_CASE)
    mapping["sky_color"] = (mapping["sky_color"][0], None)  # omit usage for one correct case
    metrics, raw = await run_benchmark(_definition(NINE_CASE, "contains"), "m", ScriptedClient(mapping))
    assert metrics.accuracy == pytest.approx(8 / 9)
    assert sum(1 for row in raw if row["correct"]) == 8
    assert metrics.tokens is None
    assert metrics.cost is None
    assert isinstance(metrics.time, float) and metrics.time >= 0.0


@pytest.mark.asyncio
async def test_nine_case_all_omitted_usage_keeps_accuracy_nulls_aggregate() -> None:
    mapping = {prompt: (output, None) for prompt, _e, output, _t in NINE_CASE}
    metrics, raw = await run_benchmark(_definition(NINE_CASE, "contains"), "m", ScriptedClient(mapping))
    assert metrics.accuracy == pytest.approx(8 / 9)
    assert sum(1 for row in raw if row["correct"]) == 8
    assert metrics.tokens is None
    assert metrics.cost is None


# --- Nullable token/cost contract (per-case) ----------------------------------


def test_scoring_semantics_preserved() -> None:
    assert _score("  Paris  ", "Paris", "exact") is True
    assert _score("CAT", "cat", "exact") is True
    assert _score("CAFÉ", "café", "exact") is True
    assert _score("Paris.", "Paris", "exact") is False
    assert _score("The sky is blue", "blue", "contains") is True
    # documented substring limitation: expected "4" matches output "14"
    assert _score("14", "4", "contains") is True


@pytest.mark.asyncio
async def test_empty_reference_rejected_at_execution() -> None:
    with pytest.raises(InvalidBenchmarkDefinition):
        await run_benchmark(
            _definition([("p", "", "anything", 1)], "contains"), "m", ScriptedClient({"p": ("anything", 1)})
        )


@pytest.mark.asyncio
async def test_complete_valid_usage_reports_tokens_and_cost() -> None:
    metrics, _ = await run_benchmark(_single(cost=0.5), "m", ScriptedClient({"p": ("x", 10)}))
    assert metrics.tokens == 10
    assert metrics.cost == pytest.approx(10 / 1000 * 0.5)


@pytest.mark.asyncio
async def test_usage_omitted_yields_null_metrics() -> None:
    metrics, _ = await run_benchmark(_single(), "m", ScriptedClient({"p": ("x", None)}))
    assert metrics.tokens is None
    assert metrics.cost is None
    assert metrics.accuracy == 1.0


@pytest.mark.asyncio
async def test_usage_explicitly_null_yields_null_metrics() -> None:
    # Explicit usage object with null total is modelled as tokens=None.
    metrics, _ = await run_benchmark(_single(), "m", ScriptedClient({"p": ("x", None)}))
    assert metrics.tokens is None and metrics.cost is None


@pytest.mark.asyncio
async def test_missing_total_token_count_yields_null_metrics() -> None:
    metrics, _ = await run_benchmark(_single(), "m", ScriptedClient({"p": ("x", None)}))
    assert metrics.tokens is None


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", ["not-an-int", True, False, 3.5, -5, -1, float("inf")])
async def test_malformed_or_invalid_token_counts_are_unavailable(bad: object) -> None:
    metrics, _ = await run_benchmark(_single(), "m", RawTokensClient("x", bad))
    assert metrics.tokens is None
    assert metrics.cost is None


@pytest.mark.asyncio
async def test_genuine_zero_tokens_is_valid_and_aggregated() -> None:
    metrics, _ = await run_benchmark(_single(cost=0.5), "m", ScriptedClient({"p": ("x", 0)}))
    assert metrics.tokens == 0
    assert metrics.cost == 0.0


@pytest.mark.asyncio
async def test_zero_tokens_case_does_not_make_aggregate_unavailable() -> None:
    definition = {
        "cases": [{"prompt": "a", "expected": "x"}, {"prompt": "b", "expected": "x"}],
        "scoring": "contains",
        "cost_per_1k_tokens": 2.0,
    }
    metrics, _ = await run_benchmark(definition, "m", ScriptedClient({"a": ("x", 0), "b": ("x", 5)}))
    assert metrics.tokens == 5
    assert metrics.cost == pytest.approx(5 / 1000 * 2.0)


@pytest.mark.asyncio
async def test_zero_price_with_available_usage_is_zero_cost() -> None:
    metrics, _ = await run_benchmark(_single(cost=0.0), "m", ScriptedClient({"p": ("x", 10)}))
    assert metrics.tokens == 10
    assert metrics.cost == 0.0


@pytest.mark.asyncio
async def test_zero_price_with_unavailable_usage_is_null_cost() -> None:
    metrics, _ = await run_benchmark(_single(cost=0.0), "m", ScriptedClient({"p": ("x", None)}))
    assert metrics.tokens is None
    assert metrics.cost is None  # unavailable, NOT zero, even with zero price


@pytest.mark.asyncio
async def test_missing_usage_one_case_among_several_nulls_aggregate() -> None:
    definition = {
        "cases": [{"prompt": "a", "expected": "x"}, {"prompt": "b", "expected": "x"}],
        "scoring": "contains",
        "cost_per_1k_tokens": 0.5,
    }
    metrics, raw = await run_benchmark(definition, "m", ScriptedClient({"a": ("x", 4), "b": ("x", None)}))
    assert metrics.tokens is None and metrics.cost is None
    assert metrics.accuracy == 1.0  # accuracy preserved
    assert [row["tokens"] for row in raw] == [4, None]


@pytest.mark.asyncio
async def test_duration_preserved_despite_unavailable_usage() -> None:
    metrics, _ = await run_benchmark(_single(), "m", ScriptedClient({"p": ("x", None)}))
    assert isinstance(metrics.time, float)
    assert metrics.time >= 0.0


# --- Failure handling ---------------------------------------------------------


class _NullContent:
    async def complete(self, model: str, prompt: str, max_tokens: int = 256) -> Completion:
        return Completion(text=None, tokens=5)  # type: ignore[arg-type]


class _FailAfter:
    def __init__(self, limit: int) -> None:
        self._limit = limit
        self._calls = 0

    async def complete(self, model: str, prompt: str, max_tokens: int = 256) -> Completion:
        self._calls += 1
        if self._calls > self._limit:
            raise RuntimeError("model error after partial success")
        return Completion(text="x", tokens=1)


@pytest.mark.asyncio
async def test_null_model_content_raises() -> None:
    with pytest.raises(ModelResponseError):
        await run_benchmark(_single(), "m", _NullContent())


@pytest.mark.asyncio
async def test_failure_aborts_run_without_partial_metrics() -> None:
    definition = {"cases": [{"prompt": f"p{i}", "expected": "x"} for i in range(4)]}
    with pytest.raises(RuntimeError):
        await run_benchmark(definition, "m", _FailAfter(limit=2))


@pytest.mark.asyncio
async def test_repeated_run_is_deterministic() -> None:
    definition = _single()
    first, _ = await run_benchmark(definition, "m", ScriptedClient({"p": ("x", 7)}))
    second, _ = await run_benchmark(definition, "m", ScriptedClient({"p": ("x", 7)}))
    assert first.model_dump(exclude={"time"}) == second.model_dump(exclude={"time"})


# --- Non-finite / unrepresentable accounting (PR2 consolidated corrections) ---


@pytest.mark.asyncio
async def test_extreme_price_marks_cost_unavailable_but_keeps_tokens() -> None:
    # tokens 4000, price 1e308: 4000/1000 * 1e308 overflows float64 to inf, so
    # the estimate must become null while the reliable token total survives.
    definition = {
        "cases": [{"prompt": f"p{i}", "expected": "x"} for i in range(2)],
        "scoring": "contains",
        "cost_per_1k_tokens": 1e308,
    }
    client = ScriptedClient({"p0": ("x", 2000), "p1": ("x", 2000)})
    metrics, _ = await run_benchmark(definition, "m", client)
    assert metrics.tokens == 4000
    assert metrics.cost is None
    assert math.isfinite(metrics.accuracy)
    assert math.isfinite(metrics.time)


@pytest.mark.asyncio
async def test_token_aggregate_beyond_int4_is_entirely_unavailable() -> None:
    # Each case is individually valid, but the aggregate exceeds PostgreSQL's
    # integer column; the whole aggregate (tokens and derived cost) is null.
    definition = {
        "cases": [{"prompt": f"p{i}", "expected": "x"} for i in range(2)],
        "scoring": "contains",
        "cost_per_1k_tokens": 0.5,
    }
    client = ScriptedClient({"p0": ("x", 2_000_000_000), "p1": ("x", 2_000_000_000)})
    metrics, _ = await run_benchmark(definition, "m", client)
    assert metrics.tokens is None
    assert metrics.cost is None
    assert math.isfinite(metrics.accuracy)


@pytest.mark.asyncio
async def test_metrics_never_serialise_non_finite_cost() -> None:
    # Backstop at the Metrics boundary: inf/nan can never leave the API.
    with pytest.raises(ValidationError):
        Metrics(accuracy=0.5, tokens=1, cost=float("inf"), time=1.0)
    with pytest.raises(ValidationError):
        Metrics(accuracy=0.5, tokens=1, cost=float("nan"), time=1.0)
    with pytest.raises(ValidationError):
        Metrics(accuracy=0.5, tokens=1, cost=0.0, time=float("inf"))


def test_metrics_model_accepts_null_accounting() -> None:
    metrics = Metrics(accuracy=0.75, tokens=None, cost=None, time=1.25)
    assert metrics.tokens is None and metrics.cost is None
    assert metrics.model_dump()["tokens"] is None
