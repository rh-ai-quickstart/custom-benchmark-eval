import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ApiError, apiPost } from './client';

/**
 * These payloads are copied verbatim from the API's real 4xx bodies
 * (captured with curl against a local uvicorn + PostgreSQL instance), so the
 * formatting under test is the formatting a customer actually receives.
 */

// POST /api/runs for a stored benchmark that predates validation.
const LEGACY_INVALID_RUN_DETAIL =
  "Benchmark 'legacy-bench-with-empty-reference' is invalid and cannot be evaluated: " +
  "cases.0.expected: Value error, 'expected' must be a non-empty string " +
  '(empty reference answers are not allowed)';

// POST /api/benchmarks with an empty reference answer.
const CREATE_INVALID_DEFINITION_DETAIL =
  'Invalid benchmark definition: cases.0.expected: Value error, ' +
  "'expected' must be a non-empty string (empty reference answers are not allowed)";

// POST /api/benchmarks with a misspelled definition field (no pydantic prefix).
const CREATE_UNKNOWN_FIELD_DETAIL =
  'Invalid benchmark definition: scoring_method: Extra inputs are not permitted';

function response(body: unknown, status = 422): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Unprocessable Content',
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** Send a raw body through apiPost and return the ApiError it raises. */
async function errorFor(body: unknown, status = 422): Promise<ApiError> {
  fetchMock.mockResolvedValueOnce(response(body, status));
  try {
    await apiPost('/benchmarks', {});
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected apiPost to reject');
}

describe('validation error formatting (string details)', () => {
  it('rewords the legacy-invalid-benchmark run error without framework jargon', async () => {
    const error = await errorFor({ detail: LEGACY_INVALID_RUN_DETAIL });

    expect(error.status).toBe(422);
    expect(error.message).toBe(
      "Benchmark 'legacy-bench-with-empty-reference' is invalid and cannot be evaluated: " +
        "Case 1 expected answer: 'expected' must be a non-empty string " +
        '(empty reference answers are not allowed)',
    );
    // The sentence keeps the actionable guidance...
    expect(error.message).toContain('empty reference answers are not allowed');
    // ...and never shows pydantic's prefix.
    expect(error.message).not.toMatch(/value\s*error/i);
  });

  it('rewords the create-time invalid-definition error', async () => {
    const error = await errorFor({ detail: CREATE_INVALID_DEFINITION_DETAIL });

    expect(error.message).toBe(
      'The benchmark definition is invalid: Case 1 expected answer: ' +
        "'expected' must be a non-empty string (empty reference answers are not allowed)",
    );
    expect(error.message).not.toMatch(/value\s*error/i);
  });

  it('leaves a message that needs no rewriting untouched', async () => {
    const error = await errorFor({ detail: CREATE_UNKNOWN_FIELD_DETAIL });

    expect(error.message).toBe(
      'The benchmark definition is invalid: scoring_method: Extra inputs are not permitted',
    );
  });
});

describe('validation error formatting (array details)', () => {
  it('maps a missing name to a plain sentence and a field error', async () => {
    const error = await errorFor({
      detail: [
        {
          type: 'missing',
          loc: ['body', 'name'],
          msg: 'Field required',
          input: { definition: { cases: [{ prompt: 'q', expected: 'a' }] } },
        },
      ],
    });

    expect(error.message).toBe('Benchmark name is required.');
    expect(error.fieldErrors).toEqual([{ field: 'name', message: 'Benchmark name is required.' }]);
  });

  it('renders the API blank-name rejection as a customer sentence', async () => {
    // The API rejects blank/whitespace names with this exact body.
    const error = await errorFor({
      detail: [
        {
          type: 'value_error',
          loc: ['body', 'name'],
          msg: 'Value error, must not be empty or only spaces',
          input: '   ',
          ctx: { error: {} },
        },
      ],
    });

    expect(error.message).toBe('Benchmark name: must not be empty or only spaces');
    expect(error.fieldErrors).toEqual([
      { field: 'name', message: 'Benchmark name: must not be empty or only spaces' },
    ]);
  });
});
