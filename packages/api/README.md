# custom-benchmark-eval-api

FastAPI backend for the custom-benchmark-eval AI Quickstart. It exposes endpoints
to author custom benchmark definitions, submit evaluation runs (each launched as a
Kubernetes Job that evaluates an on-cluster vLLM model), and view a results
leaderboard. This package contains scaffold/boilerplate only; benchmark scoring,
persistence, and Job orchestration are stubbed. Uses dummy data only — no secrets
or private data.
