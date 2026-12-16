"""Legacy-aware database initialization and upgrade.

Entry point (console script, preferred)::

    db-upgrade

or, from a source checkout:

    uv run python -m custom_benchmark_eval_db.upgrade

This module is the supported, documented way to initialise a fresh database or
upgrade an existing one to the current schema. It exists because existing
installations created their schema with ``Base.metadata.create_all`` (via the
chart's ``AUTO_CREATE_TABLES`` setting) and therefore have **no**
``alembic_version`` table. Running ``alembic upgrade head`` against such a
database would fail on ``0001_initial`` ("relation benchmarks already
exists"), and would otherwise leave the nullable-metrics migration
(``0002_nullable_metrics``) unapplied.

Behaviour (repeatable and safe to run again):

* **Empty database** (no application tables) → ``alembic upgrade head``.
* **Alembic-managed database at 0001_initial** → normal ``alembic upgrade head``.
* **Database already at 0002_nullable_metrics** → nothing to do (verified).
* **Unversioned legacy database** (no ``alembic_version``) whose schema matches
  the historical ``0001_initial`` schema, including NOT NULL constraints and
  keys → stamp ``0001_initial``, then upgrade to head.
* **Unversioned current-schema database** (tokens/cost already nullable) →
  verify compatibility, stamp ``0002_nullable_metrics``. No DDL is applied.
* **Anything else** (partial schema, wrong types, key mismatch, unexpected or
  mixed migration history, schema/history disagreement) → stop with an
  actionable diagnostic. Nothing is dropped, recreated, rewritten or stamped.

The historical migration ``0001_initial`` is never modified, application
tables are never dropped, customer records are never deleted, and unknown
metrics are never coerced to zero.
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import pathlib
from dataclasses import dataclass, field
from typing import TypedDict

from sqlalchemy import inspect, text
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncEngine

logger = logging.getLogger(__name__)

BASE_REVISION = "0001_initial"
HEAD_REVISION = "0002_nullable_metrics"
KNOWN_REVISIONS = {BASE_REVISION, HEAD_REVISION}


class _TableSpec(TypedDict):
    columns: dict[str, str]
    nullable: set[str]
    pk: list[str]
    fks: dict[str, tuple[str, str]]
    unique_columns: list[tuple[str, ...]]


# Expected schema (identical for 0001 and 0002 except the two nullable-metric
# discriminator columns). Type families: int / float / str / ts / json.
_REQUIRED_TABLES: dict[str, _TableSpec] = {
    "benchmarks": {
        "columns": {"id": "int", "name": "str", "description": "str", "definition": "json", "created_at": "ts"},
        "nullable": {"description"},  # everything else NOT NULL
        "pk": ["id"],
        "fks": {},
        "unique_columns": [("name",)],
    },
    "eval_runs": {
        "columns": {
            "id": "int",
            "benchmark_id": "int",
            "model_name": "str",
            "status": "str",
            "created_at": "ts",
        },
        "nullable": set(),
        "pk": ["id"],
        "fks": {"benchmark_id": ("benchmarks", "id")},
        "unique_columns": [],
    },
    "leaderboard_entries": {
        "columns": {
            "id": "int",
            "run_id": "int",
            "model_name": "str",
            "benchmark_name": "str",
            "accuracy": "float",
            "tokens": "int",
            "cost_usd": "float",
            "duration_seconds": "float",
            "created_at": "ts",
        },
        "nullable": set(),  # tokens/cost_usd are the revision discriminator; everything else is NOT NULL
        "pk": ["id"],
        "fks": {"run_id": ("eval_runs", "id")},
        "unique_columns": [],
    },
}
# The two nullable-metrics discriminator columns; their expected nullability depends on
# the revision being verified (0001: NOT NULL, 0002: nullable).
_DISCRIMINATOR = ("tokens", "cost_usd")


@dataclass
class SchemaSnapshot:
    """A portable snapshot of the application-relevant schema."""

    tables: set[str] = field(default_factory=set)
    columns: dict[str, dict[str, tuple[str, bool]]] = field(default_factory=dict)
    pks: dict[str, list[str]] = field(default_factory=dict)
    fks: dict[str, dict[str, tuple[str, str]]] = field(default_factory=dict)
    unique_columns: dict[str, list[tuple[str, ...]]] = field(default_factory=dict)
    alembic_version: list[str] | None = None  # None => table absent


def _type_family(col_type: object) -> str:
    name = type(col_type).__name__.upper().replace(" ", "_")
    if name in {"INTEGER", "INT", "BIGINT", "SMALLINT", "SERIAL", "BIGSERIAL"}:
        return "int"
    if any(token in name for token in ("FLOAT", "DOUBLE", "REAL", "NUMERIC", "DECIMAL")):
        return "float"
    if "TIMESTAMP" in name or "DATETIME" in name or name == "DATE":
        return "ts"
    if "JSON" in name:
        return "json"
    if any(token in name for token in ("VARCHAR", "CHAR", "TEXT", "NAME")):
        return "str"
    return name.lower()


def _inspect(connection: Connection) -> SchemaSnapshot:
    insp = inspect(connection)
    snap = SchemaSnapshot(tables=set(insp.get_table_names()))
    for table in _REQUIRED_TABLES:
        if table not in snap.tables:
            continue
        snap.columns[table] = {
            col["name"]: (_type_family(col["type"]), bool(col["nullable"])) for col in insp.get_columns(table)
        }
        snap.pks[table] = list(insp.get_pk_constraint(table).get("constrained_columns") or [])
        snap.fks[table] = {
            fk["constrained_columns"][0]: (fk["referred_table"], fk["referred_columns"][0])
            for fk in insp.get_foreign_keys(table)
            if fk.get("constrained_columns") and fk.get("referred_table") and fk.get("referred_columns")
        }
        snap.unique_columns[table] = sorted(
            {tuple(ix["column_names"]) for ix in insp.get_indexes(table) if ix.get("unique") and ix.get("column_names")}
        )
    if "alembic_version" in snap.tables:
        rows = connection.execute(text("SELECT version_num FROM alembic_version")).all()
        snap.alembic_version = [row[0] for row in rows]
    return snap


def _verify_schema(snap: SchemaSnapshot) -> list[str]:
    """Revision-invariant schema checks. Returns problems.

    Covers the parts of the schema that must hold regardless of which side of
    the 0001/0002 boundary the database is on: table set, column presence, type
    families, primary keys, foreign keys, the unique index on benchmarks.name,
    and NOT NULL constraints for every non-discriminator column. The
    discriminator columns (tokens/cost_usd) are type-checked here but their
    nullability is verified by the caller against the expected revision.
    """
    problems: list[str] = []
    for table, spec in _REQUIRED_TABLES.items():
        columns = snap.columns.get(table, {})
        for col, family in spec["columns"].items():
            if col not in columns:
                problems.append(f"{table}.{col}: missing column")
                continue
            actual_family, nullable = columns[col]
            if actual_family != family:
                problems.append(f"{table}.{col}: type family '{actual_family}' does not match expected '{family}'")
            if table == "leaderboard_entries" and col in _DISCRIMINATOR:
                continue  # nullability is revision-dependent; checked by the caller
            must_be_nullable = col in spec["nullable"]
            if must_be_nullable and not nullable:
                problems.append(f"{table}.{col}: expected nullable column")
            elif not must_be_nullable and nullable:
                problems.append(f"{table}.{col}: expected NOT NULL constraint")
        if sorted(snap.pks.get(table, [])) != sorted(spec["pk"]):
            problems.append(f"{table}: primary key {snap.pks.get(table)} does not match expected {spec['pk']}")
        actual_fks = snap.fks.get(table, {})
        for col, (ref_table, ref_col) in spec["fks"].items():
            if actual_fks.get(col) != (ref_table, ref_col):
                problems.append(
                    f"{table}.{col}: foreign key ({actual_fks.get(col)}) does not reference {ref_table}.{ref_col}"
                )
        for cols in spec["unique_columns"]:
            if cols not in snap.unique_columns.get(table, []):
                problems.append(f"{table}: missing unique index on {', '.join(cols)}")
    return problems


def classify(snap: SchemaSnapshot) -> tuple[str, list[str]]:
    """Classify the database.

    Returns ``(state, problems)`` where ``state`` is one of ``empty``,
    ``managed_at_0001``, ``at_head``, ``legacy_unversioned``,
    ``current_unversioned``, ``incomplete``, ``incompatible`` or
    ``unexpected_history``. ``problems`` is non-empty only for the rejection
    states.
    """
    present = [t for t in _REQUIRED_TABLES if t in snap.tables]
    if not present:
        return "empty", []
    if len(present) != len(_REQUIRED_TABLES):
        missing = [t for t in _REQUIRED_TABLES if t not in snap.tables]
        return "incomplete", [f"partial application schema: missing table(s): {', '.join(missing)}"]

    problems = _verify_schema(snap)
    tokens_null, cost_null = (snap.columns["leaderboard_entries"][col][1] for col in _DISCRIMINATOR)

    history = snap.alembic_version
    if history:
        if len(history) != 1 or history[0] not in KNOWN_REVISIONS:
            return "unexpected_history", [f"alembic_version contains unsupported value(s): {history}"]
        if history[0] == BASE_REVISION:
            if tokens_null or cost_null:
                problems.append(
                    "alembic_version is 0001_initial but tokens/cost_usd are already nullable "
                    "(schema and migration history disagree)"
                )
                return "incompatible", problems
            if problems:
                return "incompatible", problems
            return "managed_at_0001", []
        # history[0] == HEAD_REVISION
        if not tokens_null or not cost_null:
            problems.append(
                "alembic_version is 0002_nullable_metrics but tokens/cost_usd are NOT NULL "
                "(schema and migration history disagree)"
            )
            return "incompatible", problems
        if problems:
            return "incompatible", problems
        return "at_head", []

    # No alembic history (table absent or empty): classify by schema.
    if problems:
        return "incompatible", problems
    if tokens_null and cost_null:
        return "current_unversioned", []
    if not tokens_null and not cost_null:
        return "legacy_unversioned", []
    return "incompatible", [
        f"leaderboard_entries: mixed nullability (tokens nullable={tokens_null}, "
        f"cost_usd nullable={cost_null}) — refusing to classify the schema"
    ]


def schema_supports_nullable_metrics(state: str) -> bool:
    """True only for states whose schema enforces the nullable-metrics contract."""
    return state in {"current_unversioned", "at_head"}


async def inspect_schema(engine: AsyncEngine) -> SchemaSnapshot:
    """Public helper: introspect the database behind ``engine``."""

    async with engine.begin() as conn:
        return await conn.run_sync(_inspect)


async def ensure_metrics_schema_compatible(engine: AsyncEngine) -> None:
    """Fail fast at startup when the database cannot honour the nullable contract.

    Raises :class:`RuntimeError` with an actionable, operator-facing message
    when the application tables exist but the schema/migration state is not
    compatible with the nullable-metrics contract. An empty database is
    tolerated (a warning is logged); the supported initialisation path is
    ``db-upgrade`` (or ``python -m custom_benchmark_eval_db.upgrade`` from a checkout).
    """

    snap = await inspect_schema(engine)
    state, problems = classify(snap)
    if state == "empty":
        logger.warning(
            "No application tables found. Initialise the database with `db-upgrade` "
            "(see docs: database initialization and upgrades)."
        )
        return
    if schema_supports_nullable_metrics(state):
        return
    detail = "; ".join(problems) if problems else f"database state '{state}' predates the nullable-metrics contract"
    raise RuntimeError(
        "Database schema is incompatible with the nullable-metrics contract: "
        f"{detail}. Refusing to start so evaluation cannot silently mis-record metrics. "
        "Upgrade the database with `db-upgrade` (or `uv run python -m custom_benchmark_eval_db.upgrade` "
        "from a checkout); see docs: database initialization and upgrades. Then start the application again."
    )


def _alembic_config(alembic_ini: pathlib.Path):  # type: ignore[no-untyped-def]
    from alembic.config import Config

    db_dir = alembic_ini.parent
    cfg = Config(str(alembic_ini))
    cfg.set_main_option("script_location", str(db_dir / "alembic"))
    return cfg


def _find_alembic_ini(explicit: str | None) -> pathlib.Path:
    if explicit:
        path = pathlib.Path(explicit).expanduser().resolve()
        if not path.is_file():
            raise SystemExit(f"error: --alembic-ini {path} does not exist")
        return path
    here = pathlib.Path(__file__).resolve()
    candidates = [
        here.parents[2] / "alembic.ini",  # <pkg>/src/custom_benchmark_eval_db/upgrade.py → packages/db
        pathlib.Path.cwd() / "packages" / "db" / "alembic.ini",
        pathlib.Path.cwd() / "alembic.ini",
    ]
    for candidate in candidates:
        if candidate.is_file() and (candidate.parent / "alembic" / "env.py").is_file():
            return candidate
    raise SystemExit(
        "error: could not locate packages/db/alembic.ini from this working directory. "
        "Run from the repository root (or packages/db), or pass --alembic-ini PATH."
    )


def _diagnose(state: str, problems: list[str]) -> str:
    if state == "incomplete":
        hint = "the application schema is only partially present; refusing to guess how to assemble it"
    elif state == "unexpected_history":
        hint = "unclassifiable migration history; stamp or repair it explicitly with alembic"
    else:
        hint = "the schema does not match any supported state"
    if problems:
        return f"{'; '.join(problems)} ({hint}). No changes were made."
    return f"{hint}. No changes were made."


def run(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Initialise or upgrade the application database (legacy-aware).")
    parser.add_argument(
        "--alembic-ini", default=None, help="Path to packages/db/alembic.ini (auto-detected by default)"
    )
    args = parser.parse_args(argv)

    from alembic import command
    from custom_benchmark_eval_db.session import create_engine

    alembic_ini = _find_alembic_ini(args.alembic_ini)
    cfg = _alembic_config(alembic_ini)

    async def _classify() -> tuple[str, list[str]]:
        engine = create_engine()
        try:
            snap = await inspect_schema(engine)
        finally:
            await engine.dispose()
        return classify(snap)

    state, problems = asyncio.run(_classify())
    print(f"schema classification: {state}")

    if state in {"incomplete", "incompatible", "unexpected_history"}:
        raise SystemExit(f"error: {_diagnose(state, problems)}")

    if state == "empty":
        print("empty database: running full migration initialisation (alembic upgrade head)")
        command.upgrade(cfg, "head")
    elif state == "managed_at_0001":
        print("alembic-managed database at 0001_initial: running alembic upgrade head")
        command.upgrade(cfg, "head")
    elif state == "legacy_unversioned":
        print("unversioned database matching the historical 0001_initial schema: verifying and stamping")
        command.stamp(cfg, BASE_REVISION)
        print(f"stamped {BASE_REVISION}; applying 0002_nullable_metrics")
        command.upgrade(cfg, "head")
    elif state == "current_unversioned":
        print("unversioned database already matching the current schema: stamping head revision (no DDL applied)")
        command.stamp(cfg, HEAD_REVISION)
    elif state == "at_head":
        print(f"database already at {HEAD_REVISION}: nothing to do")
    else:  # pragma: no cover - classify() is exhaustive
        raise SystemExit(f"error: unhandled schema state '{state}'")

    async def _verify() -> None:
        engine = create_engine()
        try:
            snap = await inspect_schema(engine)
        finally:
            await engine.dispose()
        final_state, final_problems = classify(snap)
        if final_state != "at_head":
            detail = "; ".join(final_problems) if final_problems else final_state
            raise SystemExit(
                f"error: post-upgrade verification failed (expected 'at_head', found '{detail}'). "
                "No further action will be taken; inspect the database before retrying."
            )

    asyncio.run(_verify())
    print(f"database is at revision {HEAD_REVISION}; nullable-metrics contract is satisfied")
    return 0


def main() -> None:
    raise SystemExit(run())


if __name__ == "__main__":
    main()
