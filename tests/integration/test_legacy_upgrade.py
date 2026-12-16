"""Legacy pre-Alembic database upgrade scenarios (PR2 correction C01).

These tests exercise the supported initialization/upgrade entry point
(``python -m custom_benchmark_eval_db.upgrade``) against disposable, isolated
PostgreSQL databases. They reproduce and pin down the blocking defect found by
Reviewer A: existing deployments created their schema with
``Base.metadata.create_all`` and therefore have no ``alembic_version`` table.

Skipped unless ``INTEGRATION_DATABASE_URL`` is set to a throwaway database,
e.g.::

    INTEGRATION_DATABASE_URL=postgresql+asyncpg://postgres:postgres@127.0.0.1:55432/cbe_it \
        uv run pytest tests/integration/test_legacy_upgrade.py

The database named by the URL is disposable: its tables are dropped and
recreated by every scenario. Never point this at a shared or production
database.
"""

from __future__ import annotations

import asyncio
import os
import pathlib
import subprocess
import sys

import asyncpg
import pytest

alembic_command = pytest.importorskip("alembic.command")  # noqa: E402
from alembic.config import Config  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[2]
UPGRADE_CMD = [sys.executable, "-m", "custom_benchmark_eval_db.upgrade"]


def _dsn(url: str) -> str:
    return url.replace("postgresql+asyncpg://", "postgresql://")


def _cfg() -> Config:
    cfg = Config(str(ROOT / "packages" / "db" / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "packages" / "db" / "alembic"))
    cfg.set_main_option("prepend_sys_path", str(ROOT / "packages" / "db" / "src"))
    return cfg


async def _reset_db(dsn: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute("DROP TABLE IF EXISTS leaderboard_entries, eval_runs, benchmarks, alembic_version CASCADE")
    finally:
        await conn.close()


async def _insert_legacy_record(dsn: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        bid = await conn.fetchval(
            "INSERT INTO benchmarks(name, description, definition) VALUES('legacy-bench', 'legacy',"
            " '{\"cases\": []}'::jsonb) RETURNING id"
        )
        rid = await conn.fetchval(
            "INSERT INTO eval_runs(benchmark_id, model_name, status) VALUES($1, 'm', 'succeeded') RETURNING id", bid
        )
        await conn.execute(
            "INSERT INTO leaderboard_entries"
            "(run_id, model_name, benchmark_name, accuracy, tokens, cost_usd, duration_seconds) "
            "VALUES($1, 'm', 'legacy-bench', 0.9, 100, 0.5, 1.5)",
            rid,
        )
    finally:
        await conn.close()


async def _legacy_record(dsn: str) -> tuple[int, float]:
    conn = await asyncpg.connect(dsn)
    try:
        row = await conn.fetchrow(
            "SELECT tokens, cost_usd FROM leaderboard_entries WHERE benchmark_name = 'legacy-bench'"
        )
        assert row is not None
        return int(row["tokens"]), float(row["cost_usd"])
    finally:
        await conn.close()


async def _nullability(dsn: str) -> tuple[bool, bool]:
    conn = await asyncpg.connect(dsn)
    try:
        rows = await conn.fetch(
            "SELECT column_name, is_nullable FROM information_schema.columns"
            " WHERE table_schema = 'public' AND table_name = 'leaderboard_entries'"
            " AND column_name IN ('tokens', 'cost_usd')"
        )
        mapping = {row["column_name"]: row["is_nullable"] == "YES" for row in rows}
        return mapping["tokens"], mapping["cost_usd"]
    finally:
        await conn.close()


async def _revision(dsn: str) -> str:
    conn = await asyncpg.connect(dsn)
    try:
        return str(await conn.fetchval("SELECT version_num FROM alembic_version"))
    except asyncpg.UndefinedTableError:
        return "<no alembic_version>"
    finally:
        await conn.close()


async def _schema_snapshot(dsn: str) -> dict[str, list[tuple]]:
    conn = await asyncpg.connect(dsn)
    try:
        columns = await conn.fetch(
            "SELECT table_name, column_name, data_type, is_nullable,"
            " coalesce(column_default, '<none>') FROM information_schema.columns"
            " WHERE table_schema = 'public'"
            " AND table_name = ANY($1::text[]) ORDER BY table_name, ordinal_position",
            ["benchmarks", "eval_runs", "leaderboard_entries"],
        )
        indexes = await conn.fetch(
            "SELECT tablename, indexname, indexdef FROM pg_indexes"
            " WHERE schemaname = 'public' AND tablename = ANY($1::text[]) ORDER BY tablename, indexname",
            ["benchmarks", "eval_runs", "leaderboard_entries"],
        )
        constraints = await conn.fetch(
            "SELECT cl.relname AS table_name, con.conname, con.contype, pg_get_constraintdef(con.oid)"
            " FROM pg_constraint con JOIN pg_class cl ON cl.oid = con.conrelid"
            " JOIN pg_namespace ns ON ns.oid = cl.relnamespace"
            " WHERE ns.nspname = 'public' AND cl.relname = ANY($1::text[])"
            " ORDER BY table_name, conname",
            ["benchmarks", "eval_runs", "leaderboard_entries"],
        )
        return {
            "columns": [tuple(row) for row in columns],
            "indexes": [tuple(row) for row in indexes],
            "constraints": [tuple(row) for row in constraints],
        }
    finally:
        await conn.close()


async def _count_rows(dsn: str, table: str) -> int:
    conn = await asyncpg.connect(dsn)
    try:
        return int(await conn.fetchval(f"SELECT count(*) FROM {table}"))  # noqa: S608 - fixed test table names
    finally:
        await conn.close()


def _run_upgrade(url: str, cwd: pathlib.Path) -> subprocess.CompletedProcess[str]:
    env = dict(os.environ)
    env["DATABASE_URL"] = url
    # UPGRADE_CMD is a fixed literal list; cwd is a test-controlled path.
    return subprocess.run(  # noqa: S603
        UPGRADE_CMD, cwd=cwd, env=env, capture_output=True, text=True, timeout=120
    )


def _drop_alembic_version(dsn: str) -> None:
    asyncio.run(_reset_alembic_version(dsn))


async def _reset_alembic_version(dsn: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute("DROP TABLE IF EXISTS alembic_version")
    finally:
        await conn.close()


def _make_pre_pr2_database(url: str, dsn: str) -> None:
    """Create the actual historical pre-PR2 schema (PR1 create_all equivalent).

    The 0001 migration is the historical schema; applying it and then dropping
    ``alembic_version`` reproduces byte-for-byte the schema a PR1 deployment
    obtains through ``AUTO_CREATE_TABLES``/``create_all``.
    """
    os.environ["DATABASE_URL"] = url
    alembic_command.upgrade(_cfg(), "0001_initial")
    _drop_alembic_version(dsn)


def _set_legacy_not_null(url: str, dsn: str) -> None:
    os.environ["DATABASE_URL"] = url
    alembic_command.upgrade(_cfg(), "0001_initial")


def _require_url() -> str:
    url = os.environ.get("INTEGRATION_DATABASE_URL", "").strip()
    if not url:
        pytest.skip("set INTEGRATION_DATABASE_URL to run legacy-upgrade integration tests")
    return url


# --- F1: fresh database -------------------------------------------------------


def test_f1_fresh_database_initialization() -> None:
    url = _require_url()
    dsn = _dsn(url)
    asyncio.run(_reset_db(dsn))

    result = _run_upgrade(url, ROOT)
    assert result.returncode == 0, result.stderr + result.stdout
    assert "empty database" in result.stdout
    assert asyncio.run(_revision(dsn)) == "0002_nullable_metrics"
    assert asyncio.run(_nullability(dsn)) == (True, True)

    # The initialised database must accept NULL metrics (current contract).
    asyncio.run(_insert_null_ok(dsn, "f1-null"))


# --- F2: existing Alembic-managed database ------------------------------------


def test_f2_managed_0001_upgrades() -> None:
    url = _require_url()
    dsn = _dsn(url)
    os.environ["DATABASE_URL"] = url
    asyncio.run(_reset_db(dsn))
    alembic_command.upgrade(_cfg(), "0001_initial")
    asyncio.run(_insert_legacy_record(dsn))
    assert asyncio.run(_legacy_record(dsn)) == (100, 0.5)

    result = _run_upgrade(url, ROOT)
    assert result.returncode == 0, result.stderr + result.stdout
    assert "managed database at 0001_initial" in result.stdout
    assert asyncio.run(_revision(dsn)) == "0002_nullable_metrics"
    assert asyncio.run(_nullability(dsn)) == (True, True)
    assert asyncio.run(_legacy_record(dsn)) == (100, 0.5)  # preserved


# --- F3 + F4: pre-Alembic legacy database, then a real omitted-usage run ------


def test_f3_f4_pre_alembic_upgrade_and_omitted_usage_evaluation() -> None:
    url = _require_url()
    dsn = _dsn(url)
    asyncio.run(_reset_db(dsn))
    _make_pre_pr2_database(url, dsn)
    # Unversioned legacy schema must be detected as such (not blindly stamped).
    assert asyncio.run(_revision(dsn)) == "<no alembic_version>"
    assert asyncio.run(_nullability(dsn)) == (False, False)
    asyncio.run(_insert_legacy_record(dsn))

    before = asyncio.run(_schema_snapshot(dsn))
    result = _run_upgrade(url, ROOT / "packages" / "db")  # also verifies the documented cwd
    assert result.returncode == 0, result.stderr + result.stdout
    assert "legacy_unversioned" in result.stdout

    # (a) no duplicate-table error, (b) correct revision, (c) records preserved,
    # (d) nullable columns, (e) no unrelated schema changes.
    assert asyncio.run(_revision(dsn)) == "0002_nullable_metrics"
    assert asyncio.run(_nullability(dsn)) == (True, True)
    assert asyncio.run(_legacy_record(dsn)) == (100, 0.5)
    after = asyncio.run(_schema_snapshot(dsn))
    _assert_only_expected_schema_delta(before, after)

    # F4: deterministic omitted-usage evaluation on the upgraded database must
    # reproduce the fixed blocking defect — success with null accounting metrics.
    _run_and_assert_omitted_usage(url)


def _assert_only_expected_schema_delta(before: dict[str, list[tuple]], after: dict[str, list[tuple]]) -> None:
    def as_map(rows: list[tuple]) -> dict[tuple, tuple]:
        return {(row[0], row[1]): row for row in rows}

    before_map = as_map(before["columns"])
    after_map = as_map(after["columns"])
    assert set(after_map) == set(before_map), "column set changed unexpectedly"
    changed = [key for key, row in before_map.items() if row != after_map[key]]
    assert {key[1] for key in changed} == {"tokens", "cost_usd"}, f"unexpected column changes: {changed}"
    for key in changed:
        assert before_map[key][3] == "NO" and after_map[key][3] == "YES", "only nullability may flip"
    assert before["indexes"] == after["indexes"], "index definitions changed unexpectedly"
    assert before["constraints"] == after["constraints"], "constraints changed unexpectedly"


async def _insert_null_ok(dsn: str, name: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        bid = await conn.fetchval("INSERT INTO benchmarks(name, definition) VALUES($1, '{}'::jsonb) RETURNING id", name)
        rid = await conn.fetchval(
            "INSERT INTO eval_runs(benchmark_id, model_name, status) VALUES($1, 'm', 'succeeded') RETURNING id", bid
        )
        await conn.execute(
            "INSERT INTO leaderboard_entries"
            "(run_id, model_name, benchmark_name, accuracy, tokens, cost_usd, duration_seconds) "
            "VALUES($1, 'm', $2, 0.5, NULL, NULL, 1.0)",
            rid,
            name,
        )
    finally:
        await conn.close()


def _run_and_assert_omitted_usage(url: str) -> None:
    import math

    from custom_benchmark_eval_api.db_session import get_session
    from custom_benchmark_eval_api.main import create_app
    from custom_benchmark_eval_api.model_client import ModelClient, get_model_client
    from model_stub import ModelStub
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    async def _exercise() -> None:
        engine = create_async_engine(url)
        factory = async_sessionmaker(engine, expire_on_commit=False)

        async def _get_session():  # type: ignore[no-untyped-def]
            async with factory() as session:
                yield session

        mapping = {"2+2": ("4", 3), "capital_france": ("Paris.", 4)}
        bench = {
            "name": "legacy-upgraded-omit",
            "definition": {
                "cases": [{"prompt": "2+2", "expected": "4"}, {"prompt": "capital_france", "expected": "Paris"}],
                "scoring": "contains",
                "cost_per_1k_tokens": 0.5,
            },
        }
        with ModelStub(mapping, omit_usage=("2+2",)) as stub:
            app = create_app()
            app.dependency_overrides[get_session] = _get_session
            app.dependency_overrides[get_model_client] = lambda: ModelClient(stub.endpoint)
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://it") as client:
                assert (await client.post("/api/benchmarks", json=bench)).status_code == 201
                run = await client.post("/api/runs", json={"benchmark_name": "legacy-upgraded-omit", "model_name": "m"})
                assert run.status_code == 202, run.text
                body = run.json()
                assert body["status"] == "succeeded"
                assert math.isclose(body["metrics"]["accuracy"], 1.0, abs_tol=1e-12)
                assert body["metrics"]["time"] >= 0.0
                # One case omitted usage -> aggregate unavailable, never partial.
                assert body["metrics"]["tokens"] is None
                assert body["metrics"]["cost"] is None

                status = (await client.get(f"/api/runs/{body['run_id']}")).json()
                assert status["status"] == "succeeded"
                assert status["metrics"]["tokens"] is None
                assert status["metrics"]["cost"] is None

                board = (await client.get("/api/leaderboard")).json()
                entry = next(e for e in board if e["benchmark_name"] == "legacy-upgraded-omit")
                assert entry["metrics"]["tokens"] is None
                assert entry["metrics"]["cost"] is None
                assert entry["benchmark_id"] is not None
        await engine.dispose()

    asyncio.run(_exercise())


# --- F5: repeatability ----------------------------------------------------------


def test_f5_upgrade_is_repeatable() -> None:
    url = _require_url()
    dsn = _dsn(url)
    asyncio.run(_reset_db(dsn))
    first = _run_upgrade(url, ROOT)
    assert first.returncode == 0, first.stderr
    rows_before = (
        asyncio.run(_count_rows(dsn, "benchmarks")),
        asyncio.run(_count_rows(dsn, "eval_runs")),
        asyncio.run(_count_rows(dsn, "leaderboard_entries")),
    )
    second = _run_upgrade(url, ROOT)
    assert second.returncode == 0, second.stderr
    assert "nothing to do" in second.stdout
    third = _run_upgrade(url, ROOT)
    assert third.returncode == 0, third.stderr
    assert asyncio.run(_count_rows(dsn, "benchmarks")) == rows_before[0]


# --- F6: incomplete / incompatible / unexpected databases are refused ----------


def test_f6_partial_database_is_rejected() -> None:
    url = _require_url()
    dsn = _dsn(url)
    asyncio.run(_reset_db(dsn))
    asyncio.run(_exec_setup_partial(dsn))
    result = _run_upgrade(url, ROOT)
    assert result.returncode != 0
    assert "missing table(s)" in result.stderr + result.stdout
    assert asyncio.run(_revision(dsn)) == "<no alembic_version>"  # no blind stamp
    assert asyncio.run(_count_rows(dsn, "benchmarks")) == 1  # untouched


async def _exec_setup_partial(dsn: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute("CREATE TABLE benchmarks(id serial PRIMARY KEY, name text NOT NULL)")
        await conn.execute("CREATE TABLE eval_runs(id serial PRIMARY KEY)")
        await conn.execute("INSERT INTO benchmarks(name) VALUES('partial-row')")
    finally:
        await conn.close()


def test_f6_wrong_column_type_is_rejected() -> None:
    url = _require_url()
    dsn = _dsn(url)
    os.environ["DATABASE_URL"] = url
    asyncio.run(_reset_db(dsn))
    _set_legacy_not_null(url, dsn)
    _drop_alembic_version(dsn)
    asyncio.run(_corrupt_accuracy_type(dsn))

    result = _run_upgrade(url, ROOT)
    assert result.returncode != 0
    assert "accuracy" in result.stderr + result.stdout
    # Database left unstamped and unmigrated.
    assert asyncio.run(_revision(dsn)) == "<no alembic_version>"


async def _corrupt_accuracy_type(dsn: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute("ALTER TABLE leaderboard_entries ALTER COLUMN accuracy TYPE text")
    finally:
        await conn.close()


def test_f6_unknown_migration_history_is_rejected() -> None:
    url = _require_url()
    dsn = _dsn(url)
    os.environ["DATABASE_URL"] = url
    asyncio.run(_reset_db(dsn))
    _set_legacy_not_null(url, dsn)
    asyncio.run(_insert_bogus_version(dsn))

    result = _run_upgrade(url, ROOT)
    assert result.returncode != 0
    assert "unsupported value" in result.stderr + result.stdout
    # No DDL was applied: metrics are still NOT NULL.
    assert asyncio.run(_nullability(dsn)) == (False, False)


async def _insert_bogus_version(dsn: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute("UPDATE alembic_version SET version_num = '9999_bogus_revision'")
    finally:
        await conn.close()


# --- F7: downgrade behaviour (see test_migration.py, preserved) ----------------
# The existing test_migration.py scenario F continues to guard: downgrade refuses
# while NULL rows exist, succeeds once they are removed. Not modified by the
# correction; run as part of the same suite.


# --- F8: current-schema unversioned database ----------------------------------


def test_f8_current_schema_unversioned_stamped_at_head() -> None:
    url = _require_url()
    dsn = _dsn(url)
    asyncio.run(_reset_db(dsn))
    asyncio.run(_create_current_schema(url))
    assert asyncio.run(_revision(dsn)) == "<no alembic_version>"
    assert asyncio.run(_nullability(dsn)) == (True, True)

    result = _run_upgrade(url, ROOT)
    assert result.returncode == 0, result.stderr + result.stdout
    assert "current_unversioned" in result.stdout
    assert asyncio.run(_revision(dsn)) == "0002_nullable_metrics"
    assert asyncio.run(_nullability(dsn)) == (True, True)
    # NULL metrics accepted.
    asyncio.run(_insert_null_ok(dsn, "f8-null"))
    # Re-running stays a safe no-op.
    rerun = _run_upgrade(url, ROOT)
    assert rerun.returncode == 0
    assert "nothing to do" in rerun.stdout


async def _create_current_schema(url: str) -> None:
    from custom_benchmark_eval_db.models import Base
    from sqlalchemy.ext.asyncio import create_async_engine

    engine = create_async_engine(url)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    await engine.dispose()


# --- Lifespan compatibility check ----------------------------------------------


def test_lifespan_fails_fast_on_legacy_schema(monkeypatch) -> None:
    url = _require_url()
    dsn = _dsn(url)
    asyncio.run(_reset_db(dsn))
    _make_pre_pr2_database(url, dsn)

    import custom_benchmark_eval_api.main as api_main
    from sqlalchemy.ext.asyncio import create_async_engine

    async def _run_lifespan() -> None:
        engine = create_async_engine(url)
        monkeypatch.setattr(api_main, "engine", engine)
        try:
            async with api_main.lifespan(api_main.create_app()):
                pass
        finally:
            await engine.dispose()

    with pytest.raises(RuntimeError, match="upgrade"):
        asyncio.run(_run_lifespan())


def test_lifespan_starts_on_current_schema(monkeypatch) -> None:
    url = _require_url()
    dsn = _dsn(url)
    asyncio.run(_reset_db(dsn))
    asyncio.run(_create_current_schema(url))

    import custom_benchmark_eval_api.main as api_main
    from sqlalchemy.ext.asyncio import create_async_engine

    async def _run_lifespan() -> None:
        engine = create_async_engine(url)
        monkeypatch.setattr(api_main, "engine", engine)
        try:
            async with api_main.lifespan(api_main.create_app()):
                pass
        finally:
            await engine.dispose()

    asyncio.run(_run_lifespan())  # must not raise
