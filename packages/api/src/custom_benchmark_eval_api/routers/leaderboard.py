"""Leaderboard endpoints (stub)."""

from fastapi import APIRouter

from custom_benchmark_eval_api.schemas import LeaderboardEntry

router = APIRouter(prefix="/leaderboard", tags=["leaderboard"])


@router.get("", response_model=list[LeaderboardEntry])
async def list_leaderboard() -> list[LeaderboardEntry]:
    """List leaderboard entries ordered by score.

    Stub: returns an empty list until persistence is wired in.
    """
    return []
