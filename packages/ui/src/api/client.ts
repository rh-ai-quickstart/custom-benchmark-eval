const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api';

export type BenchmarkDefinition = Record<string, unknown>;

export interface Benchmark {
  name: string;
  description?: string;
  definition: BenchmarkDefinition;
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
  benchmark_name: string;
  metrics: Metrics;
  timestamp: string;
}

async function handle<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || `Request failed: ${response.status} ${response.statusText}`);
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
