"""Environment-driven application settings.

All values are read from the environment only. No secret literals live here.
"""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration sourced from environment variables."""

    model_config = SettingsConfigDict(env_prefix="", env_file=".env", extra="ignore")

    # On-cluster vLLM model endpoint (OpenAI-compatible).
    MODEL_ENDPOINT: str = "http://vllm:8000/v1"

    # Async SQLAlchemy database URL.
    DATABASE_URL: str = "postgresql://localhost:5432/custom_benchmark_eval"

    # Object storage (S3-compatible) for raw eval outputs. Credentials come from
    # the environment (OpenShift Secrets on-cluster; dummy local values in dev).
    S3_ENDPOINT: str = "http://localhost:9000"
    S3_BUCKET: str = "custom-benchmark-eval"
    S3_ACCESS_KEY: str = ""
    S3_SECRET_KEY: str = ""

    # Kubernetes Job settings for on-cluster eval runs.
    JOB_NAMESPACE: str = "custom-benchmark-eval"
    JOB_IMAGE: str = "registry.access.redhat.com/ubi9/python-312"

    # Create tables on startup (convenient for local dev; teams may prefer the
    # Alembic migration in packages/db instead).
    AUTO_CREATE_TABLES: bool = True


def get_settings() -> Settings:
    """Return application settings instance."""
    return Settings()
