"""initial schema: benchmarks, eval_runs, leaderboard_entries

Revision ID: 0001_initial
Revises:
Create Date: 2026-11-30

"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "benchmarks",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("description", sa.String(), nullable=True),
        sa.Column("definition", postgresql.JSONB(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_benchmarks_name", "benchmarks", ["name"], unique=True)

    op.create_table(
        "eval_runs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("benchmark_id", sa.Integer(), sa.ForeignKey("benchmarks.id"), nullable=False),
        sa.Column("model_name", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False, server_default="pending"),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_eval_runs_model_name", "eval_runs", ["model_name"])

    op.create_table(
        "leaderboard_entries",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("run_id", sa.Integer(), sa.ForeignKey("eval_runs.id"), nullable=False),
        sa.Column("model_name", sa.String(), nullable=False),
        sa.Column("benchmark_name", sa.String(), nullable=False),
        sa.Column("accuracy", sa.Float(), nullable=False),
        sa.Column("tokens", sa.Integer(), nullable=False),
        sa.Column("cost_usd", sa.Float(), nullable=False),
        sa.Column("duration_seconds", sa.Float(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_leaderboard_entries_model_name", "leaderboard_entries", ["model_name"])
    op.create_index("ix_leaderboard_entries_benchmark_name", "leaderboard_entries", ["benchmark_name"])


def downgrade() -> None:
    op.drop_table("leaderboard_entries")
    op.drop_table("eval_runs")
    op.drop_index("ix_benchmarks_name", table_name="benchmarks")
    op.drop_table("benchmarks")
