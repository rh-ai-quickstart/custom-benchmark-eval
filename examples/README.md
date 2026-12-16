# Example benchmarks

These three files are the examples the quickstart offers on first visit. They are
the **single source of truth**: the UI imports them, the API contract test
(`packages/api/tests/test_examples.py`) posts them through the real API, and this
document describes them. There is no second copy to drift.

Every example uses **fictional, synthetic information only** — no citizen
records, personal identifiers, confidential details or real administrative
procedures.

| File | What it measures | Scoring |
|---|---|---|
| [`administrative-request-classification.json`](./administrative-request-classification.json) | Sorting a short resident request into one intake queue, where the answer must be exactly one label | `exact` |
| [`public-service-information-comprehension.json`](./public-service-information-comprehension.json) | Answering one question about a short demo notice, where a full sentence is natural | `contains` |
| [`administrative-information-extraction.json`](./administrative-information-extraction.json) | Pulling one detail (reference number, date, fee, email, name) out of a message | `contains` |

Each has five cases and a price of `0.5` USD per 1,000 tokens so the estimated
cost metric is visible. Change the price freely; it only affects the estimate.

## Format

Each file is a complete create request body — exactly what
`POST /api/benchmarks` accepts, with no extra envelope:

```json
{
  "name": "my-benchmark",
  "description": "What this benchmark measures.",
  "definition": {
    "cases": [
      { "prompt": "<input sent to the model>", "expected": "<reference answer>" }
    ],
    "scoring": "contains",
    "cost_per_1k_tokens": 0.5
  }
}
```

- **`name`** — unique, readable, non-blank. Creating a second benchmark with the
  same name is rejected with a clear message.
- **`cases`** — each case sends `prompt` to the model and compares the answer to
  `expected`. Both must be non-empty; unknown fields are rejected.
- **`scoring`** — `exact` (equal after trimming and lowercasing) or `contains`
  (the expected text appears anywhere in the answer, case-insensitively).
- **`cost_per_1k_tokens`** — optional, finite and `>= 0`; used only to estimate
  cost.

## Use them

### In the UI (no JSON required)

1. Open the application.
2. Under **Start from an example**, select **Open this example**.
3. Edit the questions, expected answers, name, scoring or price.
4. Select **Create benchmark**, then **Run evaluation**.

Loading an example does not save or evaluate anything. **Start from scratch
instead** clears the form.

### With curl

```bash
# Create the benchmark (verbatim file — it is already the request body)
curl -s -X POST "$API/api/benchmarks" -H 'content-type: application/json' \
  --data-binary @examples/administrative-request-classification.json

# Evaluate it by name
curl -s -X POST "$API/api/runs" -H 'content-type: application/json' \
  -d '{"benchmark_name":"Administrative request classification","model_name":"granite-3.1-8b-instruct"}'

# List saved benchmarks, including their immutable id
curl -s "$API/api/benchmarks"
```

Results (accuracy, tokens, cost, time) appear on the leaderboard, grouped by
benchmark identity. Tokens and cost are `null` when the model reports no usage —
`null` means unavailable, not zero.

## Adapt them to your own work

- Keep the scoring rule matched to the task: `exact` where one precise answer
  exists, `contains` where a sentence is natural.
- Keep expected answers specific. With `contains`, an expected `4` also accepts
  `14`; that is the trade-off of substring scoring.
- Add the cases your team actually argues about. Five is a starting point.
- Record what the benchmark is for in `description`; it is shown in the picker.

These examples demonstrate evaluation principles. They are not evidence of
governmental compliance or of a model's production suitability.
