"""Direct regression coverage for the model response usage parser.

The parser decides whether token accounting is a reliable measurement. Every
branch is exercised here; the values are synthetic.
"""

import pytest

from custom_benchmark_eval_api.model_client import _parse_total_tokens


@pytest.mark.parametrize(
    ("body", "expected_tokens", "expect_note"),
    [
        ({}, None, True),  # usage omitted entirely
        ({"usage": None}, None, True),  # usage explicitly null
        ({"usage": "weird"}, None, True),  # usage not an object
        ({"usage": []}, None, True),  # usage wrong container type
        ({"usage": {"prompt_tokens": 1}}, None, True),  # total_tokens omitted
        ({"usage": {"total_tokens": None}}, None, True),  # total_tokens null
        ({"usage": {"total_tokens": "37"}}, None, True),  # string, not an int
        ({"usage": {"total_tokens": 3.5}}, None, True),  # float, not an int
        ({"usage": {"total_tokens": True}}, None, True),  # boolean, never 1
        ({"usage": {"total_tokens": False}}, None, True),  # boolean, never 0
        ({"usage": {"total_tokens": -1}}, None, True),  # negative rejected
        ({"usage": {"total_tokens": 0}}, 0, False),  # genuine zero is valid
        ({"usage": {"total_tokens": 37}}, 37, False),  # typical positive count
    ],
)
def test_parse_total_tokens(body: dict[str, object], expected_tokens: int | None, expect_note: bool) -> None:
    tokens, note = _parse_total_tokens(body)
    assert tokens == expected_tokens
    assert (note is not None) == expect_note


def test_note_is_bounded_diagnostic_not_response_data() -> None:
    # Notes describe the failure mode only; they never echo the response body.
    _, note = _parse_total_tokens({"usage": {"total_tokens": "SECRET-CONTENTS"}})
    assert note is not None
    assert "SECRET-CONTENTS" not in note
