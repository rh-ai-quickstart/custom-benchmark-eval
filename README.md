# Evaluate AI models on benchmarks you define

Build a small, understandable evaluation benchmark from your own work, run it against an open-weight model on OpenShift AI, and read the results in plain language.

This quickstart is written for people who are **not** machine-learning specialists: a public-sector team that needs evidence about whether an AI model is good enough for a specific administrative task. You start from a working example, change the questions to match your own work, and evaluate a model. No JSON editing is required.

## Table of Contents

- [What is a benchmark?](#what-is-a-benchmark)
- [The customer journey](#the-customer-journey)
  - [1. Understand what a benchmark is](#1-understand-what-a-benchmark-is)
  - [2. Start the quickstart](#2-start-the-quickstart)
  - [3. Choose an example](#3-choose-an-example)
  - [4. Customize questions and expected answers](#4-customize-questions-and-expected-answers)
  - [5. Evaluate an AI model](#5-evaluate-an-ai-model)
  - [6. Understand the results](#6-understand-the-results)
  - [7. Compare models using the same benchmark](#7-compare-models-using-the-same-benchmark)
  - [8. Reuse or extend the example](#8-reuse-or-extend-the-example)
  - [How answers are scored](#how-answers-are-scored)
- [Architecture](#architecture)
- [Requirements](#requirements)
- [Deploy (administrators)](#deploy-administrators)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Database initialization and upgrades](#database-initialization-and-upgrades)
  - [Validating the deployment](#validating-the-deployment)
  - [Delete](#delete)
- [Limitations and validation status](#limitations-and-validation-status)
- [Repository structure](#repository-structure)
- [Developer details](#developer-details)
- [References](#references)
- [Tags](#tags)

## What is a benchmark?

A **benchmark** is a fixed set of questions with the answers you expect, plus one rule for deciding whether a model's answer is correct.

```json
{
  "cases": [
    { "prompt": "Where can a permit application be submitted?", "expected": "online or at the service counter" }
  ],
  "scoring": "contains",
  "cost_per_1k_tokens": 0.5
}
```

You do not have to write that JSON by hand. The application gives you a form, and every example opens in that form.

Why a *custom* benchmark matters: a general public benchmark tells you how a model performs on someone else's questions. Your decisions need evidence about **your** questions — the wording, the expected values and the edge cases of your own administrative work. A small, honest benchmark of ten questions you understand is more useful than a large one you cannot interpret.

## The customer journey

### 1. Understand what a benchmark is

A benchmark has three parts:

| Part | What it means |
|---|---|
| **Questions** (`cases`) | What is sent to the model. Each case has a question and the expected answer. |
| **Scoring rule** | How an answer is judged correct — see [How answers are scored](#how-answers-are-scored). |
| **Price per 1,000 tokens** | Optional. Used only to estimate cost, not to score answers. |

Accuracy is computed only from the scoring rule. Everything else (tokens, duration, cost) describes the run, not the quality of the answers.

### 2. Start the quickstart

Open the application URL your administrator provides (see [Deploy](#deploy-administrators) for the operator view). The **Author Benchmark** view is shown first.

### 3. Choose an example

The first section, **Start from an example**, offers three small benchmarks built from fictional information:

| Example | What it measures | Scoring |
|---|---|---|
| Administrative request classification | Sorting a short resident request into the right intake queue | Exact match |
| Public service information comprehension | Answering questions about a short public notice | Contains |
| Administrative information extraction | Pulling one detail (a reference number, date, fee, email, name) out of a message | Contains |

Each example has five questions. Select **Open this example** to load it into the form. Loading an example does **not** save it and does **not** run anything — it only fills in the form so you can see how a benchmark is put together. **Start from scratch instead** clears the form if you prefer to begin empty.

The same files are in [`examples/`](./examples/) if you want to read or copy them directly.

### 4. Customize questions and expected answers

Edit anything you like:

- **Benchmark name** — must be unique; if the name already exists you are asked to choose another one.
- **Description** — a short note about what the benchmark measures.
- **Question or instruction** / **Expected answer** — one row per case. Add or remove cases as needed.
- **Scoring method** — exact match or contains.
- **Price per 1,000 tokens** — leave `0` if you do not want a cost estimate.

The optional **Advanced: edit as JSON** toggle shows the same content as JSON and keeps both views synchronized, for people who prefer it. It is never required.

Select **Create benchmark** to save. Saving stores the benchmark and its definition; it does not evaluate anything yet. If you edit the form after saving, the application tells you that the saved benchmark still uses its original definition and hides the run panel — so an older saved definition is never evaluated by accident. To evaluate the edited version, create it under a new name.

### 5. Evaluate an AI model

After a benchmark is created, the **Evaluate a model** panel appears. Enter the model name your deployment serves (the default matches the model the chart deploys) and select **Run evaluation**.

Every case is sent to the model, scored with your rule, and the run is recorded. You can also return later and re-run: the **Or open a saved benchmark** section lists saved benchmarks, and **Load to evaluate** makes one runnable again without retyping it. **Customize a copy** loads it as a new, unsaved copy.

### 6. Understand the results

A result reports four metrics:

| Metric | Meaning |
|---|---|
| **Accuracy** | The proportion of questions answered correctly *according to your scoring rule*. |
| **Tokens** | How many model tokens the run used, when the model reports usage. |
| **Duration** | How long the evaluation took. |
| **Estimated cost** | Tokens multiplied by the price you entered, when both are available. |

Two trust rules matter when reading a result:

- **Unknown is not zero.** If the model does not report token usage, tokens and cost are shown as `N/A`. A genuine `0` is shown as `0`.
- **Cost is an estimate, not a bill.** It is derived from the price you typed into the benchmark. Your provider's invoice is the authority.

Accuracy is only meaningful in context: ten questions about one intake queue say something about that queue, not about the model in general.

### 7. Compare models using the same benchmark

The **Leaderboard** groups results by benchmark identity, not just by name, so two different benchmarks that happen to share a name cannot be mixed. To compare models fairly:

- Run the **same benchmark** against each model.
- Remember that benchmark identity alone does not prove two experiments are equivalent — the model name, endpoint and serving configuration can still differ.
- Filter the leaderboard to the benchmark you care about before comparing accuracy, tokens, cost or duration.

### 8. Reuse or extend the example

- Re-run a saved benchmark: **Or open a saved benchmark → Load to evaluate**.
- Change it for a new purpose: **Customize a copy**, edit, create under a new name. The original is not modified.
- Add more cases: five is a starting point, not a limit. Add the cases your team argues about.
- Keep the files: the definitions in [`examples/`](./examples/) are plain JSON you can copy, review and keep under version control.

### How answers are scored

**Exact match** — the answer must equal the expected answer, ignoring capitalization and surrounding spaces. Extra words make it incorrect. Use it when there is one precise answer.

**Contains** — the answer is correct if the expected text appears anywhere in it, case-insensitively. Extra wording is allowed. Use it for extraction and short-answer tasks where a sentence is natural.

Contains can be misleading, and it is worth understanding why:

> Expected answer: `4` · Model answer: `14`
> Exact → **incorrect** · Contains → **correct**

`14` contains `4`, so substring scoring accepts an answer that is wrong. That is why contains is a deliberate trade-off (more natural answers accepted, some wrong answers accepted too) rather than a strictly better rule. Pick the rule that matches the task, and keep expected answers specific enough that a substring match is meaningful.

## Architecture

```mermaid
flowchart TB
  User -->|HTTP| Route[OpenShift Route]
  Route --> UI[Frontend<br/>React 19 + Vite]
  UI -->|REST /api| API[Backend API<br/>FastAPI]
  API -->|OpenAI HTTP /v1| LLM{{llm-service / vLLM<br/>Granite 3.1 8B}}
  API -->|S3 PutObject| MINIO{{MinIO<br/>raw outputs}}
  API -->|SQL metrics| DB{{PostgreSQL<br/>leaderboard}}
```

The UI and API are this quickstart's own code. Model serving (`llm-service`), object storage (`minio`) and the database (`pgvector`, used as plain PostgreSQL) come from [ai-architecture-charts](https://github.com/rh-ai-quickstart/ai-architecture-charts).

**How an evaluation actually runs:** submitting a run executes the benchmark **inline inside the API process**. For each case the API calls the model's OpenAI-compatible `/v1/chat/completions` endpoint, scores the answer, writes raw per-case outputs to object storage, and stores the aggregated metrics in PostgreSQL. There is no background queue and no separate worker: the HTTP request stays open until the run finishes, so a long benchmark is a long request.

**Not implemented:** the chart still contains a namespaced `Role`/`RoleBinding` for a future "one Kubernetes Job per run" design, and `packages/api/src/custom_benchmark_eval_api/k8s_jobs.py` is a documented placeholder that raises `NotImplementedError`. Job-per-run execution is planned, not delivered; the API does not create Jobs and the RBAC rules are currently unused. Nothing in the application depends on them.

## Requirements

### Minimum hardware requirements

**Application (api + ui + database + object storage):**
- CPU: ~2 vCPU (request) / ~4 vCPU (limit) total
- Memory: ~2 GiB (request) / ~4 GiB (limit) total
- Storage: 50 GiB each for the PostgreSQL and MinIO PVCs (adjust via subchart `volumeClaimTemplates`)

**Model under test (Granite 3.1 8B Instruct via vLLM):**
- CPU: 2 vCPU (request) / 4 vCPU (limit)
- Memory: 16 GiB (request) / 32 GiB (limit)
- GPU: **1 NVIDIA GPU** (A10, A100, L40S, or similar) — the quickstart targets "OpenShift + a few GPUs"

> **Note:** To use a model you already serve elsewhere instead of deploying one, set `llm-service.enabled=false` and point `app.config.modelEndpoint` at your OpenAI-compatible endpoint; GPU is then not required.

### Minimum software requirements

- Red Hat OpenShift 4.14 or later
- Red Hat OpenShift AI 2.16 or later, with **KServe** model serving enabled
- NVIDIA GPU Operator (for on-cluster model serving)
- `helm` 3.12+ and `oc` 4.14+ CLIs (for creating a project; installation itself is Helm-only via the Makefile)

### Required user permissions

Deployable by a user with:
- Permission to create a project/namespace (or an existing namespace you can deploy into)
- Permission to install Helm releases and create namespaced `Role`/`RoleBinding` (the chart still ships a reserved eval-Job Role; see [Architecture](#architecture))
- **No cluster-admin required** — all permissions are namespace-scoped

## Deploy (administrators)

> Cluster installation is performed via the Makefile targets below (Helm only).
>
> **Status of this contribution:** the Helm chart is an accepted MVP placeholder. A full OpenShift deployment has **not** been performed for this work, and static Helm validation is not equivalent to a successful deployment. See [Limitations and validation status](#limitations-and-validation-status).

### Prerequisites

Before deploying, ensure you have:
- Access to an OpenShift cluster with OpenShift AI (KServe) and at least one NVIDIA GPU
- `oc` (4.14+) installed and authenticated to the cluster
- `helm` (3.12+) installed
- Container images for the api and ui built and pushed to a registry your cluster can pull (set `app.api.image` / `app.ui.image`), or use the published images

### Installation

1. Clone the repository:
   ```bash
   git clone https://github.com/rh-ai-quickstart/custom-benchmark-eval.git
   cd custom-benchmark-eval
   ```

2. Install with the Makefile (wraps `helm dependency update` + `helm upgrade --install`):
   ```bash
   make deploy NAMESPACE=custom-benchmark-eval
   ```

   This deploys the api and ui, plus the `llm-service` (Granite 3.1 8B on GPU), `pgvector`, and `minio` subcharts.

3. **Production credentials (recommended):** the subcharts ship default demo credentials. For anything beyond a throwaway demo, supply your own via an overlay (the repo commits no secrets):
   ```bash
   make deploy NAMESPACE=custom-benchmark-eval HELM_ARGS="-f prod-values.yaml"
   ```
   where `prod-values.yaml` sets `pgvector.secret.password`, `minio.secret.user`, and `minio.secret.password` (or pre-create those Secrets).

> **Using your own model instead of deploying one:** add `--set llm-service.enabled=false --set app.config.modelEndpoint=<your-endpoint>/v1` to the Helm args.

### Database initialization and upgrades

Fresh installs create their schema automatically (the chart sets `app.config.autoCreateTables: "true"`,
so the API runs `create_all` on startup).

**Existing installations do not have an `alembic_version` table**, so they must be upgraded once,
explicitly, with the supported entry point (safe to re-run, never destructive):

```bash
make db-upgrade          # or: db-upgrade / uv run python -m custom_benchmark_eval_db.upgrade
```

It detects empty databases, Alembic-managed databases, unversioned legacy databases matching the
historical schema (verifying tables, columns, types, NOT NULL constraints, keys and the unique index
before stamping), and unversioned current-schema databases. Anything unrecognized stops with an
actionable diagnostic — it never blindly stamps, drops tables, or deletes customer data. See
[`packages/db/README.md`](./packages/db/README.md) for the full state table and for running Alembic
directly. The API also fails fast at startup if the schema cannot honour the nullable-metrics
contract instead of serving runs that would fail at insert time.

After upgrading, restart the API (`make deploy NAMESPACE=custom-benchmark-eval`) and validate:

```bash
make verify-deploy NAMESPACE=custom-benchmark-eval
```

### Validating the deployment

1. Render and lint the chart without a cluster (static checks only — they do not prove the
   deployment works):
   ```bash
   make helm-lint
   make helm-template
   ```

2. After installing, confirm the release and run the bundled smoke tests:
   ```bash
   make verify-deploy NAMESPACE=custom-benchmark-eval
   ```
   The chart's `helm test` hook is a small pod that calls the configured
   `app.config.modelEndpoint` with `app.config.modelName` and fails if the endpoint does not answer.
   It is rendered whenever those two values are set. **This hook has not been exercised against a
   live cluster as part of this contribution** — treat a green `helm test` as one signal among
   several, not as end-to-end proof.

3. Open the UI:
   ```bash
   echo "https://$(oc get route custom-benchmark-eval -n custom-benchmark-eval --template='{{.spec.host}}')"
   ```

4. In the UI, open one of the shipped examples (see [`examples/`](./examples/)), create it, run it
   against the model, and confirm a row appears on the leaderboard.

### Delete

```bash
make undeploy NAMESPACE=custom-benchmark-eval
```

PersistentVolumeClaims created by the subcharts may need manual deletion if you want to reclaim storage.

## Limitations and validation status

Stated plainly, so nothing here reads as more than it is:

- **Evaluation is synchronous and inline in the API pod.** A run holds one HTTP request for its whole
  duration; a long benchmark can exceed the Route timeout. Kubernetes Job-per-run execution is not
  implemented (`k8s_jobs.create_eval_job` raises `NotImplementedError`).
- **The Helm chart is an MVP placeholder.** Placeholders are acceptable for this scope. A full
  OpenShift deployment has not been performed for this contribution, and static Helm validation
  (`helm lint`, `helm template`) is not equivalent to a successful deployment.
- **Real MinIO and live vLLM behaviour remain unverified here.** The S3-compatible path and the model
  endpoint were validated against local/synthetic substitutes, not against a live cluster deployment.
- **The examples demonstrate evaluation principles, not governmental compliance or production
  suitability.** All example content is fictional; a benchmark of five questions is not an
  assessment of a model's fitness for a real administrative procedure.
- **No user accounts, permissions, benchmark versioning or deletion.** Benchmarks are shared by
  whoever can reach the application; treat it as a reference implementation, not a multi-tenant
  service.
- **The leaderboard compares runs, not experiments.** Same benchmark identity does not guarantee
  identical model configuration, so read comparisons with that in mind.

## Repository structure

```
.
├── packages/
│   ├── api/                  # FastAPI backend (benchmarks, runs, leaderboard, eval runner)
│   ├── ui/                   # React 19 + Vite frontend (onboarding, authoring, leaderboard)
│   └── db/                   # SQLAlchemy models + Alembic migrations
├── chart/                    # Helm chart (app templates + ai-architecture-charts subcharts)
│   ├── Chart.yaml
│   ├── values.yaml
│   └── templates/
├── examples/                 # Three synthetic example benchmarks (single source of truth)
├── tests/                    # integration (PostgreSQL) + e2e (Playwright) scaffolding
├── compose.yml               # local dev stack (podman-compose)
├── Makefile                  # dev / lint / test / deploy / verify-deploy targets
└── README.md
```

The UI imports `examples/*.json` directly, and `packages/api/tests/test_examples.py` posts every file
through the real API, so the examples the customer sees cannot drift from the examples that are
tested.

## Developer details

- **Local stack:** `make dev` runs the API, UI and PostgreSQL with `podman-compose` at
  <http://localhost:5173> (the UI proxies `/api` to the API).
- **Backend:** FastAPI (Python 3.12, Pydantic v2, async SQLAlchemy 2). Endpoints under `/api`:
  `GET/POST /benchmarks` (`GET` includes the immutable benchmark `id`), `POST /runs`,
  `GET /runs/{id}`, `GET /leaderboard`; health at `/healthz` and `/readyz`.
- **Eval loop:** for each benchmark case the runner calls the model's OpenAI-compatible
  `/v1/chat/completions`, scores the output (`contains` or `exact`), and aggregates metrics in
  `packages/api/src/custom_benchmark_eval_api/eval_runner.py`. It runs in the API process (see
  [Architecture](#architecture)).
- **Results contract (per run):** `{ model, benchmark, metrics: { accuracy, tokens, cost, time },
  timestamp }`, persisted to PostgreSQL; raw per-case outputs go to MinIO when configured. Tokens and
  cost are nullable: unknown usage is stored as `null`, never `0`.
- **Validation contract:** `benchmark_spec.py` is the single authority for what a valid benchmark
  definition is; the UI mirrors it for usability, and the API rejects invalid definitions (and blank
  names) at the boundary.
- **Model serving:** Granite 3.1 8B Instruct via vLLM on KServe (RawDeployment), one GPU; swap the
  model by editing `llm-service.models` in `values.yaml`.
- **Security:** key-free in-cluster model path; DB/object-storage credentials are read from
  OpenShift Secrets via `secretKeyRef` (never committed). The reserved eval-Job `Role` grants only
  namespaced `jobs`/`pods` access and is not used by the current inline execution.

## References

- [Red Hat OpenShift AI documentation](https://docs.redhat.com/en/documentation/red_hat_openshift_ai_self-managed)
- [ai-architecture-charts](https://github.com/rh-ai-quickstart/ai-architecture-charts) (llm-service, pgvector, minio)
- [vLLM](https://docs.vllm.ai/) · [KServe](https://kserve.github.io/website/)
- [IBM Granite models](https://www.ibm.com/granite)
- [lm-evaluation-harness](https://github.com/EleutherAI/lm-evaluation-harness) · [LightEval](https://github.com/huggingface/lighteval)
- Originating idea: [ai-quickstart-contrib#84](https://github.com/rh-ai-quickstart/ai-quickstart-contrib/issues/84)

## Tags

**Title:** Evaluate AI models on benchmarks you define
**Description:** Build a custom evaluation benchmark from an example, run it against an open-weight model on OpenShift AI, and understand the results
**Industry:** Public sector
**Product:** OpenShift AI
**Use case:** Model evaluation, benchmarking, MLOps
**Partner:** N/A
