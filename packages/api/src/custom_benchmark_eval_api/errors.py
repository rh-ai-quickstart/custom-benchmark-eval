"""Domain error types for benchmark evaluation.

These exceptions separate *expected* methodology/model failures (which the API
maps to actionable, user-safe messages) from unexpected internal errors (which
must never leak their details to clients).
"""


class BenchmarkError(Exception):
    """Base class for expected benchmark-domain failures."""


class InvalidBenchmarkDefinition(BenchmarkError):
    """A benchmark definition is missing, empty, malformed or otherwise invalid.

    Raised both when a definition is authored (create boundary) and when an
    already-stored definition is evaluated (execution boundary), so legacy
    invalid data is rejected with an actionable message instead of silently
    producing misleading metrics.
    """


class ModelResponseError(BenchmarkError):
    """The model-under-test returned a response that cannot be scored safely.

    Examples: missing/empty choices or non-string content. Missing token usage
    is *not* an error: valid answers remain evaluable and the accounting
    metrics degrade to nullable ("unavailable") values. They are never
    silently coerced to zero.
    """
