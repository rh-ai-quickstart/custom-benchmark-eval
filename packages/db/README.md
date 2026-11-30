# custom-benchmark-eval-db

SQLAlchemy 2 (async) models and Alembic migration scaffolding for the
custom-benchmark-eval AI Quickstart. Defines the `Benchmark`, `EvalRun`, and
`LeaderboardEntry` tables, an async engine/session factory driven by the
`DATABASE_URL` environment variable, and an async-aware Alembic environment. No
migration revisions are included yet — generate them with `alembic revision`.
