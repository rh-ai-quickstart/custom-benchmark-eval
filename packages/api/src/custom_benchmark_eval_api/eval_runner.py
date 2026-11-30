"""Core evaluation logic.

Runs a user-authored benchmark against a model and produces the results
contract (Metrics). This is shared logic: the inline API path calls it today,
and the on-cluster Kubernetes Job entrypoint can call the same function.
"""

import time
from typing import Any

from custom_benchmark_eval_api.model_client import ModelClient
from custom_benchmark_eval_api.schemas import Metrics


def _score(output: str, expected: str, scoring: str) -> bool:
    actual = output.strip().lower()
    want = expected.strip().lower()
    if scoring == "exact":
        return actual == want
    return want in actual  # default: "contains"


async def run_benchmark(
    definition: dict[str, Any],
    model_name: str,
    client: ModelClient,
) -> tuple[Metrics, list[dict[str, Any]]]:
    """Execute every case in a benchmark definition and aggregate metrics.

    A definition looks like::

        {"cases": [{"prompt": "...", "expected": "..."}], "scoring": "contains"}
    """
    cases: list[dict[str, Any]] = definition.get("cases", [])
    scoring: str = definition.get("scoring", "contains")
    cost_per_1k_tokens = float(definition.get("cost_per_1k_tokens", 0.0))

    start = time.perf_counter()
    total_tokens = 0
    correct = 0
    raw_outputs: list[dict[str, Any]] = []

    for case in cases:
        prompt = str(case.get("prompt", ""))
        expected = str(case.get("expected", ""))
        completion = await client.complete(model_name, prompt)
        is_correct = _score(completion.text, expected, scoring)
        correct += int(is_correct)
        total_tokens += completion.tokens
        raw_outputs.append(
            {
                "prompt": prompt,
                "expected": expected,
                "output": completion.text,
                "correct": is_correct,
                "tokens": completion.tokens,
            }
        )

    elapsed = time.perf_counter() - start
    accuracy = correct / len(cases) if cases else 0.0
    cost = (total_tokens / 1000.0) * cost_per_1k_tokens
    metrics = Metrics(accuracy=accuracy, tokens=total_tokens, cost=cost, time=elapsed)
    return metrics, raw_outputs
