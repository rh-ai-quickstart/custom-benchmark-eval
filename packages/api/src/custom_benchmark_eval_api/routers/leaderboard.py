"""Leaderboard endpoints."""

from custom_benchmark_eval_db.models import EvalRun
from custom_benchmark_eval_db.models import LeaderboardEntry as LeaderboardRow
from fastapi import APIRouter
from sqlalchemy import select

from custom_benchmark_eval_api.db_session import SessionDep
from custom_benchmark_eval_api.schemas import LeaderboardEntry, Metrics

router = APIRouter(prefix="/leaderboard", tags=["leaderboard"])


@router.get("", response_model=list[LeaderboardEntry])
async def list_leaderboard(session: SessionDep) -> list[LeaderboardEntry]:
    """List leaderboard entries, highest accuracy first."""
    result = await session.execute(
        select(LeaderboardRow, EvalRun.benchmark_id)
        .join(EvalRun, LeaderboardRow.run_id == EvalRun.id)
        .order_by(
            LeaderboardRow.accuracy.desc(),
            LeaderboardRow.created_at.desc(),
        )
    )
    return [
        LeaderboardEntry(
            model_name=row.model_name,
            benchmark_id=benchmark_id,
            benchmark_name=row.benchmark_name,
            metrics=Metrics(
                accuracy=row.accuracy,
                tokens=row.tokens,
                cost=row.cost_usd,
                time=row.duration_seconds,
            ),
            timestamp=row.created_at,
        )
        for row, benchmark_id in result.all()
    ]
