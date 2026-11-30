"""Schema validation tests."""

from datetime import datetime

from custom_benchmark_eval_api.schemas import LeaderboardEntry, Metrics


def test_leaderboard_entry_roundtrip() -> None:
    """A LeaderboardEntry validates and exposes its metrics."""
    entry = LeaderboardEntry(
        model_name="granite-3.1-8b",
        benchmark_name="dummy-benchmark",
        metrics=Metrics(accuracy=0.9, tokens=100, cost=0.01, time=1.5),
        timestamp=datetime(2026, 1, 1),
    )
    assert entry.metrics.accuracy == 0.9
    assert entry.model_name == "granite-3.1-8b"
