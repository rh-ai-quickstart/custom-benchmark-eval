# Evaluate AI models on benchmarks you define

Author your own evaluation benchmarks and run them against an open-weight model on OpenShift AI, with reproducible metrics on a leaderboard.

## Table of Contents

- [Overview](#overview)
- [Detailed description](#detailed-description)
  - [Architecture diagrams](#architecture-diagrams)
- [Requirements](#requirements)
  - [Minimum hardware requirements](#minimum-hardware-requirements)
  - [Minimum software requirements](#minimum-software-requirements)
  - [Required user permissions](#required-user-permissions)
- [Deploy](#deploy)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Database initialization and upgrades](#database-initialization-and-upgrades)
  - [Validating the deployment](#validating-the-deployment)
  - [Delete](#delete)
- [Repository structure](#repository-structure)
- [References](#references)
- [Technical details](#technical-details)
- [Tags](#tags)

## Overview

Adopting an AI model responsibly means having **defensible, reproducible evidence** about how it performs on *your* work — not on a generic public benchmark. This quickstart lets you **build a custom evaluation benchmark** from your own domain, run it against an open-weight model you serve on OpenShift AI, and compare results on a leaderboard. It's aimed at platform engineers and teams (the narrative use case is a public-sector engineer evaluating a model before pointing it at legacy-code modernization) who need grounded numbers before scaling a model into production.

## Detailed description

Teams are under pressure to adopt AI, but "it looks good in a demo" is not evidence. The hero of this quickstart is the **authoring** step: you define a benchmark as a small JSON document — a set of cases (prompt + expected answer) and a scoring rule — starting from a shipped, synthetic-data example you clone and adapt.

When you run a benchmark, the application evaluates the served model case by case, scores the outputs, and records a **results contract** of metrics (accuracy, tokens, cost, time). Raw per-case outputs are written to S3-compatible object storage, and a row is added to the **leaderboard** so you can compare models and benchmark versions over time. The model under test is an open-weight model served on-cluster with vLLM (via KServe), so the default path is self-contained and key-free.

The quickstart is deliberately scoped to **model evaluation** (not agent/tool-use evaluation) and ships with **synthetic/dummy data only** — it is a template you adapt to your own data, never a store of real or private information. The "any evaluation expressible as a command" design means the same job + results contract can later wrap other evaluation tools (`lm-eval`, LightEval, or a plain script) as an extensibility path.

### Architecture diagrams

```mermaid
flowchart TB
  User -->|HTTP| Route[OpenShift Route]
  Route --> UI[Frontend<br/>React 19 + Vite]
  UI -->|REST /api| API[Backend API<br/>FastAPI]
  API -->|Jobs API create+watch| JOBS[Eval worker<br/>Kubernetes Job per run]
  JOBS -->|OpenAI HTTP /v1| LLM{{llm-service / vLLM<br/>Granite 3.1 8B}}
  JOBS -->|S3 PutObject| MINIO{{MinIO<br/>raw outputs}}
  JOBS -->|SQL metrics| DB{{PostgreSQL<br/>leaderboard}}
  API -->|SQL leaderboard read| DB
  API -->|S3 artifact read| MINIO
```

The UI and API are this quickstart's own code. Model serving (`llm-service`), object storage (`minio`), and the database (`pgvector`, used as plain PostgreSQL) come from [ai-architecture-charts](https://github.com/rh-ai-quickstart/ai-architecture-charts). The API creates one Kubernetes Job per eval run using a namespaced, least-privilege ServiceAccount.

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
- Permission to install Helm releases and create namespaced `Role`/`RoleBinding` (the API needs a namespaced Role to create eval Jobs)
- **No cluster-admin required** — all permissions are namespace-scoped

## Deploy

> Cluster installation is performed via the Makefile targets below (Helm only).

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

1. Confirm the release and run the bundled smoke test:
   ```bash
   make verify-deploy NAMESPACE=custom-benchmark-eval
   ```

2. Open the UI:
   ```bash
   echo "https://$(oc get route custom-benchmark-eval -n custom-benchmark-eval --template='{{.spec.host}}')"
   ```

3. In the UI, author the shipped example benchmark (see [`examples/`](./examples/)), run it against the model, and confirm a row appears on the leaderboard.

### Delete

```bash
make undeploy NAMESPACE=custom-benchmark-eval
```

PersistentVolumeClaims created by the subcharts may need manual deletion if you want to reclaim storage.

## Repository structure

```
.
├── packages/
│   ├── api/                  # FastAPI backend (benchmarks, runs, leaderboard, eval runner)
│   ├── ui/                   # React 19 + Vite frontend (authoring + leaderboard)
│   └── db/                   # SQLAlchemy models + Alembic migrations
├── chart/                    # Helm chart (app templates + ai-architecture-charts subcharts)
│   ├── Chart.yaml
│   ├── values.yaml
│   └── templates/
├── examples/                 # "Author your own benchmark" template (synthetic data)
├── tests/                    # integration + e2e (Playwright) scaffolding
├── compose.yml               # local dev stack (podman-compose)
├── Makefile                  # dev / lint / test / deploy / verify-deploy targets
└── README.md
```

## References

- [Red Hat OpenShift AI documentation](https://docs.redhat.com/en/documentation/red_hat_openshift_ai_self-managed)
- [ai-architecture-charts](https://github.com/rh-ai-quickstart/ai-architecture-charts) (llm-service, pgvector, minio)
- [vLLM](https://docs.vllm.ai/) · [KServe](https://kserve.github.io/website/)
- [IBM Granite models](https://www.ibm.com/granite)
- [lm-evaluation-harness](https://github.com/EleutherAI/lm-evaluation-harness) · [LightEval](https://github.com/huggingface/lighteval)
- Originating idea: [ai-quickstart-contrib#84](https://github.com/rh-ai-quickstart/ai-quickstart-contrib/issues/84)

## Technical details

- **Backend:** FastAPI (Python 3.12, Pydantic v2, async SQLAlchemy 2). Endpoints under `/api`: `GET/POST /benchmarks`, `POST /runs`, `GET /runs/{id}`, `GET /leaderboard`; health at `/healthz` and `/readyz`.
- **Eval loop:** for each benchmark case the runner calls the model's OpenAI-compatible `/v1/chat/completions`, scores the output (`contains` or `exact`), and aggregates metrics. The runner is shared logic; on-cluster it runs inside a Kubernetes Job created by the API.
- **Results contract (per run):** `{ model, benchmark, metrics: { accuracy, tokens, cost, time }, timestamp }`, persisted to PostgreSQL; raw per-case outputs go to MinIO.
- **Model serving:** Granite 3.1 8B Instruct via vLLM on KServe (RawDeployment), one GPU; swap the model by editing `llm-service.models` in `values.yaml`.
- **Security:** key-free in-cluster model path; DB/object-storage credentials are read from OpenShift Secrets via `secretKeyRef` (never committed); the API uses a namespaced, least-privilege ServiceAccount to manage eval Jobs.
- **Database note:** the `pgvector` chart is used purely as the PostgreSQL provider; the vector extension is unused (no RAG).

## Tags

**Title:** Evaluate AI models on benchmarks you define
**Description:** Author custom evaluation benchmarks and run them against an open-weight model on OpenShift AI, with reproducible metrics on a leaderboard
**Industry:** Public sector
**Product:** OpenShift AI
**Use case:** Model evaluation, benchmarking, MLOps
**Partner:** N/A
