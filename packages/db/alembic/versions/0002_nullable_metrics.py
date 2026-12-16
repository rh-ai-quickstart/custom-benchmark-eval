"""allow unavailable token/cost metrics on leaderboard_entries

Token consumption and estimated cost may be legitimately *unavailable* (e.g.
the model endpoint omitted usage). They are stored as NULL to mean "unknown" —
distinct from a genuine zero. Only these two columns become nullable; accuracy
and duration remain required for a completed run.

Revision ID: 0002_nullable_metrics
Revises: 0001_initial
Create Date: 2026-12-15

"""

import sqlalchemy as sa

from alembic import op

revision = "0002_nullable_metrics"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("leaderboard_entries", "tokens", existing_type=sa.Integer(), nullable=True)
    op.alter_column("leaderboard_entries", "cost_usd", existing_type=sa.Float(), nullable=True)


def downgrade() -> None:
    """Revert to NOT NULL, but never silently corrupt unavailable metrics.

    Once NULL metrics have been persisted, a nullable -> NOT NULL downgrade
    cannot preserve their meaning. Rather than coercing NULL to zero (or
    deleting rows), this refuses to run while such rows exist and instructs the
    operator to resolve them explicitly.
    """
    bind = op.get_bind()
    null_count = bind.execute(
        sa.text("SELECT count(*) FROM leaderboard_entries WHERE tokens IS NULL OR cost_usd IS NULL")
    ).scalar_one()
    if null_count:
        raise RuntimeError(
            f"Cannot downgrade 0002_nullable_metrics: {null_count} leaderboard row(s) have NULL "
            "tokens/cost recorded as unavailable. Refusing to coerce unavailable metrics to zero "
            "or delete data. Resolve or archive these rows explicitly, then retry the downgrade."
        )
    op.alter_column("leaderboard_entries", "cost_usd", existing_type=sa.Float(), nullable=False)
    op.alter_column("leaderboard_entries", "tokens", existing_type=sa.Integer(), nullable=False)
