const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api';

export type BenchmarkDefinition = Record<string, unknown>;

export interface Benchmark {
  name: string;
  description?: string;
  definition: BenchmarkDefinition;
}

/**
 * A saved benchmark as returned by `GET /benchmarks`. `id` is the immutable
 * database identity that runs and leaderboard rows are attributed to; it is
 * additive and absent from create responses.
 */
export interface SavedBenchmark extends Benchmark {
  id: number;
}

export type RunStatus = 'pending' | 'running' | 'succeeded' | 'failed';

export interface Metrics {
  accuracy: number;
  // null means "unavailable" (usage not reported) — never the same as 0.
  tokens: number | null;
  cost: number | null;
  time: number;
}

export interface EvalRunStatus {
  run_id: string;
  // Immutable benchmark identity (database primary key), absent/null when
  // reported by older backends. Narrow before comparing.
  benchmark_id?: number | null;
  benchmark_name: string;
  model_name: string;
  status: RunStatus;
  metrics?: Metrics;
}

export interface LeaderboardEntry {
  model_name: string;
  // Immutable benchmark identity (PR2 additive field). Absent/null for legacy
  // rows produced before identity was recorded.
  benchmark_id?: number | null;
  benchmark_name: string;
  metrics: Metrics;
  timestamp: string;
}

/** A single field-level problem reported by the API for an invalid request. */
export interface ApiFieldError {
  field: string;
  message: string;
}

/**
 * A user-safe API error. `message` is always suitable to show to a customer;
 * raw response bodies, stack traces and internal details are never included.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly fieldErrors: ApiFieldError[];

  constructor(message: string, status: number, fieldErrors: ApiFieldError[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

const FIELD_LABELS: Record<string, string> = {
  name: 'Benchmark name',
  description: 'Description',
  model_name: 'Model name',
  benchmark_name: 'Benchmark',
  definition: 'Benchmark definition',
  'definition.cases': 'Evaluation cases',
  'definition.scoring': 'Scoring method',
  'definition.cost_per_1k_tokens': 'Price per 1,000 tokens',
};

function friendlyFieldName(field: string): string {
  const direct = FIELD_LABELS[field];
  if (direct) {
    return direct;
  }
  // e.g. definition.cases.0.prompt  ->  "Case 1 Question"
  const match = field.match(/^definition\.cases\.(\d+)\.(.+)$/);
  if (match) {
    const index = Number(match[1]) + 1;
    const part = match[2];
    const label = part === 'prompt' ? 'question' : part === 'expected' ? 'expected answer' : part;
    return `Case ${index} ${label}`;
  }
  return field;
}

function humanizeValidationMessage(field: string, type: unknown, msg: unknown): string {
  const label = friendlyFieldName(field);
  if (type === 'missing') {
    return `${label} is required.`;
  }
  if (type === 'literal_error' || type === 'enum') {
    return `${label} must be one of the allowed choices.`;
  }
  const raw = typeof msg === 'string' ? msg.trim() : '';
  const cleaned = raw.replace(/^value error,\s*/i, '').trim();
  if (!cleaned) {
    return `${label} is not valid.`;
  }
  return `${label}: ${cleaned}`;
}

/** Lightly reword a string-shaped validation detail into plain language. */
function humanizeStringDetail(detail: string): string {
  let text = detail.replace(/^invalid benchmark definition:\s*/i, 'The benchmark definition is invalid: ');
  // Pydantic prefixes the validator's own message with "Value error, ". Drop
  // that label wherever it appears in a multi-field detail, keeping the message.
  text = text.replace(/\bvalue error,\s*/gi, '');
  text = text.replace(/cases\.(\d+)\.(\w+)/g, (_match, index: string, field: string) => {
    const caseNumber = Number(index) + 1;
    const label = field === 'prompt' ? 'question' : field === 'expected' ? 'expected answer' : field;
    return `Case ${caseNumber} ${label}`;
  });
  return text;
}

function parseDetail(detail: unknown): { message: string; fieldErrors: ApiFieldError[] } {
  // FastAPI request-validation style: detail is an array of {loc, msg, type}.
  if (Array.isArray(detail)) {
    const fieldErrors: ApiFieldError[] = [];
    for (const item of detail) {
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        const locParts = Array.isArray(record.loc)
          ? record.loc.filter((part) => part !== 'body' && part !== 'query').map(String)
          : [];
        const field = locParts.join('.') || 'request';
        const message = humanizeValidationMessage(field, record.type, record.msg);
        fieldErrors.push({ field, message });
      }
    }
    const message = fieldErrors[0]?.message ?? 'The request was invalid.';
    return { message, fieldErrors };
  }
  if (typeof detail === 'string' && detail.trim()) {
    return { message: humanizeStringDetail(detail), fieldErrors: [] };
  }
  return { message: 'The request was invalid.', fieldErrors: [] };
}

async function toApiError(response: Response): Promise<ApiError> {
  const raw = await response.text();
  let parsed: unknown = raw;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = raw;
  }
  const detail =
    parsed && typeof parsed === 'object' && 'detail' in (parsed as Record<string, unknown>)
      ? (parsed as Record<string, unknown>).detail
      : parsed;
  const { message, fieldErrors } = parseDetail(detail);
  // Never surface raw internal details for server errors (5xx).
  const safeMessage =
    response.status >= 500
      ? 'The server ran into a problem processing the request. Please try again; if it keeps happening, check the server logs.'
      : message;
  return new ApiError(safeMessage, response.status, fieldErrors);
}

async function handle<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw await toApiError(response);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export async function apiGet<T>(path: string): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`);
  return handle<T>(response);
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return handle<T>(response);
}
