"""Core evaluation logic.

Runs a user-authored benchmark against a model and produces the results
contract (Metrics). This is shared logic: the inline API path calls it today,
and the on-cluster Kubernetes Job entrypoint can call the same function.

PR2 guarantees:

* the definition is validated authoritatively before any model call
  (:mod:`custom_benchmark_eval_api.benchmark_spec`);
* scoring semantics are unchanged (``exact`` / ``contains``, trimmed and
  case-folded);
* a malformed *answer* (missing/non-string content) or a failed model request
  raises :class:`ModelResponseError` and aborts the run, so a partially
  evaluated run can never be reported as a successful, inflated-accuracy result;
* token usage and estimated cost are *nullable*: when any case lacks reliable
  usage the aggregate is reported as unavailable (``None``), never as zero and
  never as a partial sum masquerading as a complete total.
"""

import math
import time
from typing import Any

from custom_benchmark_eval_api.benchmark_spec import validate_definition
from custom_benchmark_eval_api.errors import ModelResponseError
from custom_benchmark_eval_api.model_client import ModelClient
from custom_benchmark_eval_api.schemas import Metrics

# PostgreSQL integer column capacity; aggregates beyond it cannot be persisted.
_PG_INTEGER_MAX = 2**31 - 1


def _score(output: str, expected: str, scoring: str) -> bool:
    """Score one answer. Semantics intentionally unchanged from the original.

    * ``exact``     — trimmed, case-folded equality.
    * ``contains``  — the (trimmed, case-folded) reference appears anywhere in
      the (trimmed, case-folded) output.

    Note: ``contains`` is a substring match and can yield false positives (e.g.
    expected ``"4"`` matches output ``"14"``). That limitation is preserved and
    documented rather than changed; benchmarks should prefer ``exact`` where a
    substring match would be misleading.
    """
    actual = output.strip().lower()
    want = expected.strip().lower()
    if scoring == "exact":
        return actual == want
    return want in actual


def _valid_token_count(value: object) -> int | None:
    """Return a reliable non-negative token count, or ``None`` if unreliable.

    Rejects booleans, negatives, floats/non-finite values and other non-integer
    representations. A genuine integer zero is a valid measurement.
    """
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    if value < 0:
        return None
    return value


async def run_benchmark(
    definition: dict[str, Any],
    model_name: str,
    client: ModelClient,
) -> tuple[Metrics, list[dict[str, Any]]]:
    """Execute every case in a benchmark definition and aggregate metrics.

    The definition is validated first; an invalid definition raises
    :class:`InvalidBenchmarkDefinition`. A malformed answer raises
    :class:`ModelResponseError`. Missing/unreliable token usage does *not* fail
    the run: accuracy and duration are preserved and the token/cost aggregate is
    reported as ``None`` (unavailable).
    """
    spec = validate_definition(definition)

    start = time.perf_counter()
    total_tokens = 0
    tokens_complete = True
    correct = 0
    raw_outputs: list[dict[str, Any]] = []

    for case in spec.cases:
        completion = await client.complete(model_name, case.prompt)

        if not isinstance(completion.text, str):
            raise ModelResponseError("model response content was not a string")

        case_tokens = _valid_token_count(completion.tokens)
        if case_tokens is None:
            tokens_complete = False
        else:
            total_tokens += case_tokens

        is_correct = _score(completion.text, case.expected, spec.scoring)
        correct += int(is_correct)
        raw_outputs.append(
            {
                "prompt": case.prompt,
                "expected": case.expected,
                "output": completion.text,
                "correct": is_correct,
                "tokens": case_tokens,
            }
        )

    elapsed = time.perf_counter() - start
    accuracy = correct / len(spec.cases)
    if tokens_complete:
        if total_tokens > _PG_INTEGER_MAX:
            # The aggregate cannot be stored in PostgreSQL's integer column;
            # treat the whole accounting aggregate as unavailable rather than
            # persisting a truncated or overflowing value.
            tokens_value: int | None = None
            cost_value: float | None = None
        else:
            tokens_value = total_tokens
            cost_value = (total_tokens / 1000.0) * spec.cost_per_1k_tokens
            if not math.isfinite(cost_value):
                # Overflowed to inf/-inf: keep the reliable token total, mark
                # only the estimate unavailable. Never store a non-finite value.
                cost_value = None
    else:
        # Any missing/unreliable usage makes the aggregate unavailable. Never
        # expose a partial sum as a full total, and never substitute zero.
        tokens_value = None
        cost_value = None
    metrics = Metrics(accuracy=accuracy, tokens=tokens_value, cost=cost_value, time=elapsed)
    return metrics, raw_outputs
