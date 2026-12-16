# custom-benchmark-eval-db

SQLAlchemy 2 (async) models and Alembic migrations for the custom-benchmark-eval AI Quickstart.
Defines the `Benchmark`, `EvalRun`, and `LeaderboardEntry` tables, an async engine/session factory
driven by the `DATABASE_URL` environment variable, an async-aware Alembic environment, and the
supported, legacy-aware database initialization/upgrade entry point.

## Migrations

Revisions live in `alembic/versions/`:

- `0001_initial` — benchmarks, eval_runs, leaderboard_entries (initial schema).
- `0002_nullable_metrics` — `leaderboard_entries.tokens` and `cost_usd` become nullable.
  NULL means *unavailable* (e.g. the model endpoint omitted `usage`); it is never a genuine zero,
  and downgrade refuses to coerce NULLs to zero while such rows exist.

## Initialise or upgrade an existing database

Use the supported entry point (safe to re-run; never drops tables or deletes customer data):

```bash
make db-upgrade        # from the repository root; equivalent to: uv run python -m custom_benchmark_eval_db.upgrade
db-upgrade             # or run the console script directly with the project venv on PATH
```

Inside the API container the non-interactive shell cannot import the module via bare `python`
(the S2I activate script shadows it with the system interpreter), so use the console script
or the venv explicitly: `podman exec <api> db-upgrade` or `/app/.venv/bin/python -m custom_benchmark_eval_db.upgrade`.

The console script and `python -m custom_benchmark_eval_db.upgrade` are equivalent. It classifies the database and acts accordingly:

| Database state | Action |
|---|---|
| Empty (no application tables) | `alembic upgrade head` (fresh initialisation) |
| Alembic-managed at `0001_initial` | `alembic upgrade head` |
| `alembic_version` = `0002_nullable_metrics` | nothing to do; schema is verified |
| Unversioned legacy schema matching `0001_initial` (tables, columns, types, NOT NULL constraints, primary keys, foreign keys, the unique index on `benchmarks.name`) | verifies, stamps `0001_initial`, then applies `0002_nullable_metrics` |
| Unversioned schema already matching the current nullable-metrics contract | verifies, stamps `0002_nullable_metrics` (no DDL applied) |
| Partial schema / wrong types / key or constraint mismatch / unknown `alembic_version` / schema-history disagreement | stops with an actionable diagnostic; **no changes are made** |

The command works from the repository root and from `packages/db` (it locates `alembic.ini`
automatically; override with `--alembic-ini PATH`). `DATABASE_URL` (or the `POSTGRES_*` components) is read from the
environment, like everywhere else in the project.

**After upgrading an existing install, restart the API.** Startup re-checks the schema and fails
fast with an actionable message if it is incompatible with nullable metrics, instead of serving
runs that would fail at insert time.

## Alembic from the command line

Alembic resolves `script_location` relative to the current directory, so the CLI must run from
`packages/db`:

```bash
cd packages/db
alembic current
alembic upgrade head
alembic downgrade 0001_initial
```

In most cases you should prefer `make db-upgrade`, which handles both fresh and legacy databases.

## Running the migration tests

```bash
INTEGRATION_DATABASE_URL=postgresql+asyncpg://postgres:postgres@127.0.0.1:55432/cbe_it \
    uv run pytest tests/integration/test_migration.py tests/integration/test_legacy_upgrade.py
```

Tests treat the named database as disposable and drop/recreate its tables. Never point them at a
shared or production database.
