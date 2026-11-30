"""Health endpoint tests."""

import httpx
import pytest

from custom_benchmark_eval_api.main import create_app


@pytest.mark.asyncio
async def test_healthz() -> None:
    """The /healthz endpoint returns an ok status."""
    app = create_app()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/healthz")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
