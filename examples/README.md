# Authoring your own benchmark

The hero of this quickstart is **building a custom benchmark**. A benchmark is a
JSON document with a list of cases and a scoring rule — start from
[`dummy-benchmark.json`](./dummy-benchmark.json), which uses **synthetic data
only**, and adapt it to your own domain.

## Format

```json
{
  "name": "my-benchmark",
  "description": "What this benchmark measures.",
  "definition": {
    "cases": [
      { "prompt": "<input sent to the model>", "expected": "<reference answer>" }
    ],
    "scoring": "contains",
    "cost_per_1k_tokens": 0.0
  }
}
```

- **`cases`** — each case sends `prompt` to the model and compares the output to `expected`.
- **`scoring`** — `contains` (expected appears in the output, case-insensitive) or `exact` (exact match after trim/lowercase).
- **`cost_per_1k_tokens`** — optional; used to estimate the cost metric.

## Run it

Author it in the UI (paste the `definition` object), or POST it to the API:

```bash
curl -s -X POST "$API/api/benchmarks" -H 'content-type: application/json' \
  --data-binary @examples/dummy-benchmark.json
curl -s -X POST "$API/api/runs" -H 'content-type: application/json' \
  -d '{"benchmark_name":"example-qa","model_name":"granite-3.1-8b-instruct"}'
```

Results (accuracy, tokens, cost, time) land on the leaderboard. Metrics are the
**results contract**; raw per-case outputs are written to object storage.

> **Extensibility:** any evaluation expressible as a command — an `lm-eval`
> task, a LightEval suite, or a plain script (e.g. via Harbor) — can be wired in
> behind the same job + results contract. This example is the authoring template;
> the command-runner path is added during implementation hardening.
