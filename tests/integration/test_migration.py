"""Scenario F — Alembic migration compatibility for nullable metrics.

Validates, against a real isolated PostgreSQL database:
  * upgrade 0001 -> 0002 preserves existing valid records unchanged;
  * a fresh database initializes cleanly through migrations;
  * NULL (unavailable) metrics can be persisted after 0002;
  * downgrade refuses to silently corrupt unavailable metrics into zero.

Run synchronously so Alembic's env.py can own the event loop. Skipped unless
``INTEGRATION_DATABASE_URL`` is set.
"""

from __future__ import annotations

import asyncio
import os
import pathlib

import asyncpg
import pytest

alembic_command = pytest.importorskip("alembic.command")
from alembic.config import Config  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[2]


def _dsn(url: str) -> str:
    return url.replace("postgresql+asyncpg://", "postgresql://")


async def _reset_db(dsn: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute("DROP TABLE IF EXISTS leaderboard_entries, eval_runs, benchmarks, alembic_version CASCADE")
    finally:
        await conn.close()


async def _seed_valid_record(dsn: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        bid = await conn.fetchval(
            "INSERT INTO benchmarks(name, definition) VALUES('mig-bench','{}'::jsonb) RETURNING id"
        )
        rid = await conn.fetchval(
            "INSERT INTO eval_runs(benchmark_id, model_name, status) VALUES($1,'m','succeeded') RETURNING id", bid
        )
        await conn.execute(
            "INSERT INTO leaderboard_entries"
            "(run_id, model_name, benchmark_name, accuracy, tokens, cost_usd, duration_seconds) "
            "VALUES($1,'m','mig-bench',0.9,100,0.5,1.5)",
            rid,
        )
    finally:
        await conn.close()


async def _read_valid_record(dsn: str) -> tuple[int, float]:
    conn = await asyncpg.connect(dsn)
    try:
        row = await conn.fetchrow("SELECT tokens, cost_usd FROM leaderboard_entries WHERE benchmark_name='mig-bench'")
        assert row is not None
        return int(row["tokens"]), float(row["cost_usd"])
    finally:
        await conn.close()


async def _insert_null_null_violation(dsn: str) -> bool:
    """Return True if a NULL-metrics insert is rejected (NOT NULL still enforced)."""
    conn = await asyncpg.connect(dsn)
    try:
        bid = await conn.fetchval(
            "INSERT INTO benchmarks(name, definition) VALUES('nullable-probe','{}'::jsonb) RETURNING id"
        )
        rid = await conn.fetchval(
            "INSERT INTO eval_runs(benchmark_id, model_name, status) VALUES($1,'m','succeeded') RETURNING id", bid
        )
        try:
            await conn.execute(
                "INSERT INTO leaderboard_entries"
                "(run_id, model_name, benchmark_name, accuracy, tokens, cost_usd, duration_seconds) "
                "VALUES($1,'m','nullable-probe',0.9,NULL,NULL,1.0)",
                rid,
            )
            return False  # insert succeeded when we expected a violation
        except asyncpg.exceptions.NotNullViolationError:
            return True
    finally:
        await conn.close()


async def _insert_null_ok(dsn: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        bid = await conn.fetchval(
            "INSERT INTO benchmarks(name, definition) VALUES('nullable-ok','{}'::jsonb) RETURNING id"
        )
        rid = await conn.fetchval(
            "INSERT INTO eval_runs(benchmark_id, model_name, status) VALUES($1,'m','succeeded') RETURNING id", bid
        )
        await conn.execute(
            "INSERT INTO leaderboard_entries"
            "(run_id, model_name, benchmark_name, accuracy, tokens, cost_usd, duration_seconds) "
            "VALUES($1,'m','nullable-ok',0.9,NULL,NULL,1.0)",
            rid,
        )
    finally:
        await conn.close()


async def _count_null_rows(dsn: str) -> int:
    conn = await asyncpg.connect(dsn)
    try:
        return int(
            await conn.fetchval("SELECT count(*) FROM leaderboard_entries WHERE tokens IS NULL OR cost_usd IS NULL")
        )
    finally:
        await conn.close()


async def _delete_null_rows(dsn: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute("DELETE FROM leaderboard_entries WHERE tokens IS NULL OR cost_usd IS NULL")
        await conn.execute(
            "DELETE FROM eval_runs WHERE model_name='m' AND benchmark_id IN (SELECT id FROM benchmarks WHERE name=$1)",
            "nullable-ok",
        )
        await conn.execute("DELETE FROM benchmarks WHERE name=$1", "nullable-ok")
    finally:
        await conn.close()


def _cfg() -> Config:
    cfg = Config(str(ROOT / "packages" / "db" / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "packages" / "db" / "alembic"))
    cfg.set_main_option("prepend_sys_path", str(ROOT / "packages" / "db" / "src"))
    return cfg


@pytest.mark.skipif(
    not os.environ.get("INTEGRATION_DATABASE_URL", "").strip(),
    reason="set INTEGRATION_DATABASE_URL to run migration integration tests",
)
def test_scenario_f_migration_compatibility() -> None:
    url = os.environ["INTEGRATION_DATABASE_URL"].strip()
    dsn = _dsn(url)
    prev = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = url
    cfg = _cfg()
    try:
        asyncio.run(_reset_db(dsn))

        # Bring an empty database to the prior (NOT NULL) schema.
        alembic_command.upgrade(cfg, "0001_initial")
        asyncio.run(_seed_valid_record(dsn))
        assert asyncio.run(_read_valid_record(dsn)) == (100, 0.5)
        # Prior schema rejects NULL metrics.
        assert asyncio.run(_insert_null_null_violation(dsn)) is True

        # Apply the authorized migration.
        alembic_command.upgrade(cfg, "head")
        # Existing valid records preserved unchanged.
        assert asyncio.run(_read_valid_record(dsn)) == (100, 0.5)
        # NULL (unavailable) metrics now persist.
        asyncio.run(_insert_null_ok(dsn))
        assert asyncio.run(_count_null_rows(dsn)) == 1

        # Downgrade must refuse while NULL metrics exist (no silent zero-fill).
        with pytest.raises(RuntimeError):
            alembic_command.downgrade(cfg, "0001_initial")

        # After removing the unavailable rows, downgrade succeeds.
        asyncio.run(_delete_null_rows(dsn))
        assert asyncio.run(_count_null_rows(dsn)) == 0
        alembic_command.downgrade(cfg, "0001_initial")
        # Return to base to leave the disposable DB clean.
        alembic_command.downgrade(cfg, "base")
    finally:
        if prev is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = prev
