# Evaluate AI Models on Benchmarks You Define

**Issue:** rh-ai-quickstart/ai-quickstart-contrib#84 (original issue title: "Evaluate AI Agents on Benchmarks You Define" — retitled to "Models" to match the agreed model-evaluation scope)
**Slug:** custom-benchmark-eval
**Date:** 2026-11-30

## Use case summary

Teams are under pressure to adopt AI models, but adopting one responsibly means having **defensible, reproducible evidence** about how it performs on *your* work — not on a generic public benchmark. This quickstart is, above all, about **building a custom benchmark**: it gives a platform engineer a working path to author an evaluation benchmark from their own domain and backlog, run it against a model they serve themselves, and get grounded, comparable metrics before scaling the model into production.

The hero experience is the **authoring** step — defining the benchmark. An open-weight model served on-cluster with vLLM, a job queue that runs any evaluation expressible as a command, and a leaderboard that compares runs are all the supporting scaffolding around that core. The narrative use case is a public-sector ("Government") platform engineer who builds a benchmark from their own modernization backlog so they have real evidence before pointing a model at legacy code — but the pattern applies to any team that wants to measure a model on their own terms.

## User flows

**Persona:** A platform engineer (narrative: public-sector / Government) who serves and evaluates models on OpenShift and needs evidence before scaling one.

### Primary flow — author and run a custom benchmark (the hero flow)
1. User **authors a custom benchmark**: defines the tasks, provides (dummy) data, and specifies how outputs are scored and which metrics are collected — starting from a shipped, fully worked example they clone and adapt.
2. User submits the benchmark as an evaluation job through the web UI.
3. The system runs the benchmark against the served model via the job queue, capturing outputs and metrics (accuracy, tokens, cost, time) under a defined results contract.
4. User views the run on the **leaderboard** and compares it against other runs/models.
5. User has grounded, reproducible evidence to decide whether to scale the model.

### Secondary flow — extend with other evaluation types
- Because any evaluation expressible as a command runs through the same job queue and results contract, a user can plug in an `lm-eval` task, a LightEval suite, or a plain script using the same mechanism — the shipped example demonstrates authoring; these are the extensibility path.

## Data model

- **Input data:** User-authored benchmark/task definitions and their datasets. All shipped example data is **synthetic/dummy** — the quickstart ships no real or private data, and users adapt the template to their own data.
- **Outputs & metrics:** Model outputs per run, plus metrics (accuracy, tokens, cost, time) captured under a defined **results contract** (a JSON schema per run: model, benchmark, metrics, timestamp).
- **Storage (approved direction; architect finalizes concrete backends/schema):**
  - S3-compatible **object storage** for raw run outputs and logs.
  - A small **database** for structured leaderboard entries.
- **Lifecycle:** Author benchmark → enqueue job → run against served model → persist outputs + metrics → surface on leaderboard for comparison.

## AI touchpoints

- **Capability:** Model **evaluation & benchmarking** — the central AI capability. (Agent / tool-use evaluation is explicitly out of scope; this is model-eval only.)
  - **Why:** The entire value proposition is producing defensible evidence about a model's behavior on a user-defined benchmark before it is scaled.
- **Capability:** On-cluster **model serving** of an open-weight model (via vLLM) as the model-under-test.
  - **Why:** Users need a model they control to evaluate; serving it on-cluster also keeps the default path key-free (no remote endpoint, no secret).
- **Model considerations:** An open-weight model sized to run for someone with OpenShift and **a few GPUs** (an 8B-class instruct model is a reasonable envelope; exact model is an architecture decision). For local dev, the model-under-test is a configurable endpoint the user supplies.

## Deploy target

- **Primary:** OpenShift AI (required).
- **Secondary:** Local dev with podman/compose — supported for the eval harness, job queue, and UI. Caveat: local dev requires the user to **serve or reach a model-under-test endpoint** themselves (a locally served open-weight model or an existing reachable endpoint), since the on-cluster vLLM serving isn't present locally.
- **GPU:** **Required** for the on-cluster path — but modest. The target is a user with OpenShift and a few GPUs; the served model must fit that envelope rather than demanding a large cluster.
- **Scale:** Modest demo scale by default. Evaluation is **batch** via the job queue; there is no real-time requirement beyond serving the model under test. (Concurrency/queue sizing is an open, low-priority item — see below.)

## Constraints and non-goals

**Hard constraints (user-stated):**
- **No secrets or anything private** created or required by the quickstart. The default on-cluster, in-cluster serving path is key-free. (Note: the org-template chart ships `chart/templates/test-model-access.yaml` with an `Authorization: Bearer {{ .Values.model.api_key }}` pattern; no secret is stored and it doesn't render by default — to be kept inert / reconciled in `rh-qs-secure`/`rh-qs-deploy`.)
- **No real data — dummy data only.** All shipped examples use synthetic data; the quickstart is a template users adapt to their own data.

**Non-goals:**
- No **agent / tool-use evaluation** — model evaluation only.
- No **automated remediation** of legacy code — the quickstart produces evidence, it does not act on it.
- No **production multi-tenant scale** — modest demo scale.
- **Government** is a **narrative use case only** — no hard compliance (FIPS, air-gapped install, FedRAMP) in scope.
- The issue's "maintenance plan owned by the original developer" is **contribution-process metadata**, not a quickstart feature.

## Open questions

- [ ] How many concurrent eval jobs / what job-queue scale should the quickstart target? (affects: Deploy target) — low priority; defaulting to modest demo scale unless specified.
- [ ] Which benchmarking tool backs the harness — the user has used **Harbor**; it's a candidate for `rh-qs-architect` to weigh against `lm-eval` / LightEval / plain-script runners. (affects: AI touchpoints / Data model) — a tech decision deferred to architecture, noted here so it isn't lost.
