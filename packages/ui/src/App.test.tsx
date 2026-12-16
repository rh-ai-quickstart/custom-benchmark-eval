import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, within, waitFor, type RenderResult } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { formatDuration, formatTimestamp, UNAVAILABLE } from './lib/format';

function renderApp(): RenderResult {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>,
  );
}

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

type Stub = () => Response | Promise<Response>;

let fetchMock: ReturnType<typeof vi.fn>;
// Data the fake backend answers GETs with. The app reads the saved benchmark
// list on mount, so GETs are routed by URL instead of consuming a response
// queue; only POSTs (create / run) consume queued responses.
let savedBenchmarks: unknown[];
let leaderboardRows: unknown[];
let leaderboardFailure: Error | null;
// Queued POST responses, one per request the customer triggers.
let postResponses: Stub[];

beforeEach(() => {
  savedBenchmarks = [];
  leaderboardRows = [];
  leaderboardFailure = null;
  postResponses = [];
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'POST') {
      const next = postResponses.shift();
      if (!next) {
        throw new Error(`Unexpected POST ${url}`);
      }
      return next();
    }
    if (url === '/api/benchmarks') {
      return response(savedBenchmarks);
    }
    if (url === '/api/leaderboard') {
      if (leaderboardFailure) {
        throw leaderboardFailure;
      }
      return response(leaderboardRows);
    }
    throw new Error(`Unexpected GET ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** Queue one response for the next POST (create benchmark or run). */
function queuePost(stub: Stub) {
  postResponses.push(stub);
}

function queuePostResponse(body: unknown, status = 200) {
  queuePost(() => response(body, status));
}

function postedRequests(): Array<{ url: string; init: RequestInit }> {
  return fetchMock.mock.calls
    .filter(
      ([, init]) =>
        ((init as RequestInit | undefined)?.method ?? 'GET').toUpperCase() === 'POST',
    )
    .map(([input, init]) => ({ url: String(input), init: (init ?? {}) as RequestInit }));
}

/** The request the customer's last action sent (background GETs are ignored). */
function lastRequest(): { url: string; init: RequestInit } {
  const request = postedRequests().at(-1);
  if (!request) {
    throw new Error('expected at least one POST request');
  }
  return request;
}

function tableBody(): HTMLElement {
  const body = screen.getByRole('table').querySelector('tbody');
  if (!body) {
    throw new Error('table body not found');
  }
  return body as HTMLElement;
}

function rowOf(model: string): HTMLElement {
  const row = screen.getByText(model).closest('tr');
  if (!row) {
    throw new Error(`row for ${model} not found`);
  }
  return row as HTMLElement;
}

function fillName(value = 'My benchmark') {
  fireEvent.change(screen.getByLabelText(/benchmark name/i), { target: { value } });
}

function fillCase(index = 0, prompt = '2+2=?', expected = '4') {
  fireEvent.change(screen.getAllByLabelText('Question or instruction')[index], {
    target: { value: prompt },
  });
  fireEvent.change(screen.getAllByLabelText('Expected answer')[index], {
    target: { value: expected },
  });
}

function clickCreate() {
  fireEvent.click(screen.getByRole('button', { name: /create benchmark/i }));
}

describe('App shell', () => {
  it('renders the heading and main navigation', () => {
    renderApp();
    expect(screen.getByRole('heading', { name: /custom benchmark eval/i })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: /main/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /author benchmark/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /leaderboard/i })).toBeInTheDocument();
  });

  it('shows the leaderboard empty state when there are no runs', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /^leaderboard$/i }));
    expect(await screen.findByText(/no runs yet/i)).toBeInTheDocument();
  });
});

describe('Guided benchmark authoring', () => {
  it('is available without JSON editing by default', () => {
    renderApp();
    expect(screen.getByLabelText(/benchmark name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/price per 1,000 tokens/i)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /scoring method/i })).toBeInTheDocument();
    expect(screen.getAllByLabelText('Question or instruction')).toHaveLength(1);
    // The raw JSON editor is not shown until "Advanced" is chosen.
    expect(screen.queryByLabelText(/benchmark definition \(json\)/i)).not.toBeInTheDocument();
  });

  it('creates a valid benchmark through the form and posts a normalized definition', async () => {
    queuePostResponse({ name: 'Arithmetic', definition: {} }, 201);
    renderApp();
    fillName('  Arithmetic  ');
    fillCase(0, '2+2=?', '4');
    clickCreate();

    expect(await screen.findByText(/benchmark .* created/i)).toBeInTheDocument();
    const { url, init } = lastRequest();
    expect(url).toBe('/api/benchmarks');
    expect(init.method).toBe('POST');
    const body = JSON.parse(String(init.body));
    expect(body.name).toBe('Arithmetic');
    expect(body.definition).toEqual({
      cases: [{ prompt: '2+2=?', expected: '4' }],
      scoring: 'contains',
      cost_per_1k_tokens: 0,
    });
  });

  it('adds and independently edits evaluation cases', () => {
    renderApp();
    fillCase(0, 'First question', 'First answer');
    fireEvent.click(screen.getByRole('button', { name: /add evaluation case/i }));

    const prompts = screen.getAllByLabelText('Question or instruction');
    expect(prompts).toHaveLength(2);
    fireEvent.change(prompts[1], { target: { value: 'Second question' } });
    fireEvent.change(screen.getAllByLabelText('Expected answer')[1], {
      target: { value: 'Second answer' },
    });

    expect((screen.getAllByLabelText('Question or instruction')[0] as HTMLTextAreaElement).value).toBe(
      'First question',
    );
    expect((screen.getAllByLabelText('Question or instruction')[1] as HTMLTextAreaElement).value).toBe(
      'Second question',
    );
  });

  it('removes an evaluation case without touching the others', () => {
    renderApp();
    fillCase(0, 'Keep me', 'keep');
    fireEvent.click(screen.getByRole('button', { name: /add evaluation case/i }));
    fillCase(1, 'Remove me', 'remove');

    fireEvent.click(screen.getByRole('button', { name: /remove case 2/i }));
    expect(screen.getAllByLabelText('Question or instruction')).toHaveLength(1);
    expect((screen.getByLabelText('Question or instruction') as HTMLTextAreaElement).value).toBe(
      'Keep me',
    );
  });

  it('rejects an empty case collection without submitting', () => {
    renderApp();
    fillName('Empty');
    fireEvent.click(screen.getByRole('button', { name: /remove case 1/i }));
    clickCreate();

    expect(screen.getByText(/add at least one evaluation case/i)).toBeInTheDocument();
    expect(postedRequests()).toHaveLength(0);
  });

  it('validates a blank prompt', () => {
    renderApp();
    fillName('Blank prompt');
    fireEvent.change(screen.getAllByLabelText('Expected answer')[0], { target: { value: '4' } });
    clickCreate();
    expect(screen.getByText(/enter a question or instruction/i)).toBeInTheDocument();
    expect(postedRequests()).toHaveLength(0);
  });

  it('validates a blank expected answer', () => {
    renderApp();
    fillName('Blank answer');
    fireEvent.change(screen.getAllByLabelText('Question or instruction')[0], {
      target: { value: '2+2=?' },
    });
    clickCreate();
    expect(screen.getByText(/enter the expected answer/i)).toBeInTheDocument();
    expect(postedRequests()).toHaveLength(0);
  });

  it('selects the exact scoring method and explains the example', async () => {
    queuePostResponse({ name: 'Exact bench', definition: {} }, 201);
    renderApp();
    fillName('Exact bench');
    fillCase(0, '2+2=?', '4');
    const exact = screen.getByLabelText(/exact match/i);
    fireEvent.click(exact);
    expect(exact).toBeChecked();
    // The required scoring example is shown.
    expect(screen.getByText(/exact → incorrect · contains → correct/i)).toBeInTheDocument();

    clickCreate();
    await screen.findByText(/benchmark .* created/i);
    const body = JSON.parse(String(lastRequest().init.body));
    expect(body.definition.scoring).toBe('exact');
  });

  it('validates non-numeric and negative pricing', () => {
    renderApp();
    fillName('Priced');
    fillCase();
    const cost = screen.getByLabelText(/price per 1,000 tokens/i);
    fireEvent.change(cost, { target: { value: 'abc' } });
    clickCreate();
    expect(screen.getByText(/enter a plain number/i)).toBeInTheDocument();

    fireEvent.change(cost, { target: { value: '-1' } });
    clickCreate();
    expect(screen.getByText(/price cannot be negative/i)).toBeInTheDocument();
    expect(postedRequests()).toHaveLength(0);
  });

  it('shows a submission-in-progress state and disables the button', async () => {
    let resolveFetch: (value: Response) => void = () => {};
    queuePost(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    renderApp();
    fillName('Slow');
    fillCase();
    clickCreate();

    const button = screen.getByRole('button', { name: /creating benchmark/i });
    expect(button).toBeDisabled();
    resolveFetch(response({ name: 'Slow', definition: {} }, 201));
    expect(await screen.findByText(/benchmark .* created/i)).toBeInTheDocument();
  });

  it('surfaces backend validation errors in plain language', async () => {
    queuePostResponse(
      { detail: "Invalid benchmark definition: cases.0.prompt: ValueError, 'prompt' must be a non-empty string" },
      422,
    );
    renderApp();
    fillName('Server rejects');
    fillCase();
    clickCreate();
    expect(await screen.findByText(/prompt.*must be a non-empty string/i)).toBeInTheDocument();
  });

  it('never leaks raw server-error details to the customer', async () => {
    queuePostResponse({ detail: 'Traceback SUPER_SECRET db://user:pass@host' }, 500);
    renderApp();
    fillName('Boom');
    fillCase();
    clickCreate();
    expect(await screen.findByText(/the server ran into a problem/i)).toBeInTheDocument();
    expect(screen.queryByText(/SUPER_SECRET/)).not.toBeInTheDocument();
  });

  it('exposes accessible names for the form controls', () => {
    renderApp();
    expect(screen.getByRole('group', { name: /scoring method/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /remove case 1/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add evaluation case/i })).toBeInTheDocument();
  });
});

describe('Advanced JSON editing', () => {
  it('serializes the current form into JSON and back', () => {
    renderApp();
    fillCase(0, 'Capital of France?', 'Paris');
    fireEvent.click(screen.getByRole('button', { name: /advanced: edit as json/i }));

    const jsonArea = screen.getByLabelText(/benchmark definition \(json\)/i) as HTMLTextAreaElement;
    expect(jsonArea.value).toContain('Capital of France?');
    expect(jsonArea.value).toContain('"scoring"');

    fireEvent.click(screen.getByRole('button', { name: /use the guided form/i }));
    expect((screen.getByLabelText('Question or instruction') as HTMLTextAreaElement).value).toBe(
      'Capital of France?',
    );
    expect((screen.getByLabelText('Expected answer') as HTMLTextAreaElement).value).toBe('Paris');
  });

  it('preserves malformed JSON for correction instead of discarding it', () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /advanced: edit as json/i }));
    const jsonArea = screen.getByLabelText(/benchmark definition \(json\)/i) as HTMLTextAreaElement;
    fireEvent.change(jsonArea, { target: { value: '{ "cases": [' } });
    fireEvent.click(screen.getByRole('button', { name: /use the guided form/i }));

    expect(screen.getByText(/not valid json/i)).toBeInTheDocument();
    expect(
      (screen.getByLabelText(/benchmark definition \(json\)/i) as HTMLTextAreaElement).value,
    ).toBe('{ "cases": [');
  });

  it('rejects unknown fields in advanced JSON rather than dropping them', () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /advanced: edit as json/i }));
    const jsonArea = screen.getByLabelText(/benchmark definition \(json\)/i);
    fireEvent.change(jsonArea, {
      target: {
        value: JSON.stringify({ cases: [{ prompt: 'q', expected: 'a' }], scoring_method: 'exact' }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /use the guided form/i }));
    expect(screen.getByText(/unsupported field/i)).toBeInTheDocument();
  });
});

async function createBenchmarkThenRun(runResponse: unknown) {
  queuePostResponse({ name: 'Arithmetic', definition: {} }, 201);
  queuePostResponse(runResponse);
  renderApp();
  fillName('Arithmetic');
  fillCase(0, '2+2=?', '4');
  clickCreate();
  await screen.findByText(/benchmark .* created/i);
  fireEvent.click(screen.getByRole('button', { name: /run evaluation/i }));
}

describe('Evaluation results presentation', () => {
  it('presents a successful evaluation with understandable metrics', async () => {
    await createBenchmarkThenRun({
      run_id: '1',
      benchmark_id: 7,
      benchmark_name: 'Arithmetic',
      model_name: 'granite-3.1-8b-instruct',
      status: 'succeeded',
      metrics: { accuracy: 0.8888, tokens: 37, cost: 0.0185, time: 1.23 },
    });

    expect(await screen.findByText(/evaluation succeeded/i)).toBeInTheDocument();
    expect(screen.getByText('88.9%')).toBeInTheDocument();
    expect(screen.getByText('37')).toBeInTheDocument();
    expect(screen.getByText('$0.0185')).toBeInTheDocument();
    expect(screen.getByText('1.23 s')).toBeInTheDocument();
  });

  it('never presents a failed evaluation as a success', async () => {
    await createBenchmarkThenRun({
      run_id: '2',
      benchmark_name: 'Arithmetic',
      model_name: 'granite-3.1-8b-instruct',
      status: 'failed',
    });
    expect(await screen.findByText(/evaluation failed/i)).toBeInTheDocument();
    expect(screen.queryByText(/evaluation succeeded/i)).not.toBeInTheDocument();
    // No accuracy metric row is rendered for a failed run.
    expect(screen.queryByText('Accuracy')).not.toBeInTheDocument();
  });

  it('renders genuine zero metrics as zero, not unavailable', async () => {
    await createBenchmarkThenRun({
      run_id: '3',
      benchmark_name: 'Arithmetic',
      model_name: 'granite-3.1-8b-instruct',
      status: 'succeeded',
      metrics: { accuracy: 0, tokens: 0, cost: 0, time: 0.5 },
    });
    await screen.findByText(/evaluation succeeded/i);
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.getByText('$0.00')).toBeInTheDocument();
    expect(screen.queryByText('N/A')).not.toBeInTheDocument();
  });

  it('renders unavailable accounting as N/A with an explanation', async () => {
    await createBenchmarkThenRun({
      run_id: '4',
      benchmark_name: 'Arithmetic',
      model_name: 'granite-3.1-8b-instruct',
      status: 'succeeded',
      metrics: { accuracy: 0.75, tokens: null, cost: null, time: 0.8 },
    });
    await screen.findByText(/evaluation succeeded/i);
    expect(screen.getAllByText('N/A').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/unavailable is not the same as zero/i)).toBeInTheDocument();
    expect(screen.getByText('75%')).toBeInTheDocument();
  });

  it('does not round a small non-zero cost down to zero', async () => {
    await createBenchmarkThenRun({
      run_id: '5',
      benchmark_name: 'Arithmetic',
      model_name: 'granite-3.1-8b-instruct',
      status: 'succeeded',
      metrics: { accuracy: 1, tokens: 3, cost: 0.0000015, time: 0.2 },
    });
    await screen.findByText(/evaluation succeeded/i);
    expect(screen.getByText('$0.000002')).toBeInTheDocument();
  });
});

const LEADERBOARD_ROWS = [
  {
    model_name: 'Alpha',
    benchmark_id: 1,
    benchmark_name: 'Arithmetic',
    metrics: { accuracy: 0.9, tokens: 100, cost: 0.0123, time: 1.0 },
    timestamp: '2026-01-01T00:00:00',
  },
  {
    model_name: 'Beta',
    benchmark_id: 1,
    benchmark_name: 'Arithmetic',
    metrics: { accuracy: 0.8, tokens: null, cost: null, time: 1.1 },
    timestamp: '2026-01-01T00:00:01',
  },
  {
    model_name: 'Gamma',
    benchmark_id: 2,
    benchmark_name: 'Arithmetic',
    metrics: { accuracy: 0.7, tokens: 0, cost: 0, time: 1.2 },
    timestamp: '2026-01-01T00:00:02',
  },
  {
    model_name: 'Legacy',
    benchmark_id: null,
    benchmark_name: 'Arithmetic',
    metrics: { accuracy: 0.6, tokens: 50, cost: 0.005, time: 1.3 },
    timestamp: '2026-01-01T00:00:03',
  },
];

async function openLeaderboard(rows: unknown) {
  leaderboardRows = rows as unknown[];
  renderApp();
  fireEvent.click(screen.getByRole('button', { name: /^leaderboard$/i }));
  await screen.findByRole('table');
}

describe('Leaderboard identity and comparison', () => {
  it('filters strictly by benchmark identity, not display name', async () => {
    await openLeaderboard(LEADERBOARD_ROWS);
    fireEvent.change(screen.getByLabelText(/show results for/i), { target: { value: 'id:1' } });

    const body = tableBody();
    expect(within(body).getByText('Alpha')).toBeInTheDocument();
    expect(within(body).getByText('Beta')).toBeInTheDocument();
    // Gamma shares the display name "Arithmetic" but has a different identity.
    expect(within(body).queryByText('Gamma')).not.toBeInTheDocument();
    expect(within(body).queryByText('Legacy')).not.toBeInTheDocument();
  });

  it('keeps legacy rows without a benchmark id in a separate group', async () => {
    await openLeaderboard(LEADERBOARD_ROWS);
    fireEvent.change(screen.getByLabelText(/show results for/i), { target: { value: 'legacy' } });

    const body = tableBody();
    expect(within(body).getByText('Legacy')).toBeInTheDocument();
    expect(within(body).queryByText('Alpha')).not.toBeInTheDocument();
    expect(screen.getAllByText(/no benchmark id/i).length).toBeGreaterThan(0);
  });

  it('warns when rows span multiple benchmark identities', async () => {
    await openLeaderboard(LEADERBOARD_ROWS);
    expect(screen.getByText(/span more than one benchmark identity/i)).toBeInTheDocument();
  });

  it('renders unavailable accounting as N/A in the table', async () => {
    await openLeaderboard(LEADERBOARD_ROWS);
    const betaRow = rowOf('Beta');
    expect(within(betaRow).getAllByText('N/A')).toHaveLength(2);
    // Genuine zero is shown as zero / $0.00, not N/A.
    const gammaRow = rowOf('Gamma');
    expect(within(gammaRow).getByText('0')).toBeInTheDocument();
    expect(within(gammaRow).getByText('$0.00')).toBeInTheDocument();
  });

  it('sorts unavailable values last so they never look most favorable', async () => {
    await openLeaderboard(LEADERBOARD_ROWS);
    const costHeader = screen.getByRole('button', { name: /estimated cost/i });
    fireEvent.click(costHeader); // desc
    fireEvent.click(costHeader); // asc
    await waitFor(() => {
      const rows = screen.getByRole('table').querySelectorAll('tbody tr');
      expect(rows[rows.length - 1].textContent).toContain('Beta');
    });
  });

  it('reflects the initial accuracy-descending order in aria-sort', async () => {
    await openLeaderboard(LEADERBOARD_ROWS);
    const accuracyHeader = screen.getByRole('columnheader', { name: /accuracy/i });
    expect(accuracyHeader).toHaveAttribute('aria-sort', 'descending');
    // Highest accuracy first (Alpha 0.9).
    const firstRow = screen.getByRole('table').querySelector('tbody tr');
    expect(firstRow?.textContent).toContain('Alpha');
  });

  it('makes the horizontally scrollable results region keyboard-focusable and named', async () => {
    await openLeaderboard(LEADERBOARD_ROWS);
    const region = screen.getByRole('region', { name: /model results table/i });
    expect(region).toHaveAttribute('tabindex', '0');
  });

  it('shows a friendly message when the leaderboard cannot be loaded', async () => {
    leaderboardFailure = new TypeError('Failed to fetch');
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /^leaderboard$/i }));
    expect(
      await screen.findByText(/could not load the leaderboard.*check your connection/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/failed to fetch/i)).not.toBeInTheDocument();
  });
});

describe('Saved benchmark vs unsaved definition', () => {
  it('invalidates the runnable selection when the definition changes after creation', async () => {
    queuePostResponse({ name: 'Arithmetic', definition: {} }, 201);
    renderApp();
    fillName('Arithmetic');
    fillCase(0, '2+2=?', '4');
    clickCreate();
    await screen.findByText(/benchmark .* created/i);
    expect(screen.getByRole('button', { name: /run evaluation/i })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Expected answer'), { target: { value: '999' } });

    // The runnable selection is gone and the change is explained; content is kept.
    expect(screen.queryByRole('button', { name: /run evaluation/i })).not.toBeInTheDocument();
    expect(screen.getByText(/you have changed this benchmark since it was saved/i)).toBeInTheDocument();
    expect((screen.getByLabelText('Expected answer') as HTMLTextAreaElement).value).toBe('999');
  });

  it('does not invalidate a saved benchmark on a representation-only mode switch', async () => {
    queuePostResponse({ name: 'Arithmetic', definition: {} }, 201);
    renderApp();
    fillName('Arithmetic');
    fillCase(0, '2+2=?', '4');
    clickCreate();
    await screen.findByText(/benchmark .* created/i);

    fireEvent.click(screen.getByRole('button', { name: /advanced: edit as json/i }));
    fireEvent.click(screen.getByRole('button', { name: /use the guided form/i }));

    expect(screen.getByRole('button', { name: /run evaluation/i })).toBeInTheDocument();
    expect(screen.queryByText(/you have changed this benchmark/i)).not.toBeInTheDocument();
  });

  it('shows the immutable benchmark identifier in results when provided', async () => {
    await createBenchmarkThenRun({
      run_id: '9',
      benchmark_id: 42,
      benchmark_name: 'Arithmetic',
      model_name: 'granite-3.1-8b-instruct',
      status: 'succeeded',
      metrics: { accuracy: 1, tokens: 5, cost: 0.001, time: 1.0 },
    });
    await screen.findByText(/evaluation succeeded/i);
    expect(screen.getByText(/benchmark id 42/i)).toBeInTheDocument();
  });
});

describe('Validation error humanization', () => {
  it('maps array-shaped FastAPI missing-field errors to a plain sentence', async () => {
    queuePostResponse(
      { detail: [{ loc: ['body', 'name'], msg: 'Field required', type: 'missing' }] },
      422,
    );
    renderApp();
    fillName('Dup');
    fillCase();
    clickCreate();
    expect(await screen.findByText(/benchmark name is required/i)).toBeInTheDocument();
  });

  it('preserves the case number in array-shaped definition errors', async () => {
    queuePostResponse(
      {
        detail: [
          {
            loc: ['body', 'definition', 'cases', 0, 'expected'],
            msg: "Value error, 'expected' must be a non-empty string",
            type: 'value_error',
          },
        ],
      },
      422,
    );
    renderApp();
    fillName('Bad');
    fillCase();
    clickCreate();
    expect(
      await screen.findByText(/case 1 expected answer.*must be a non-empty string/i),
    ).toBeInTheDocument();
  });
});

describe('Advanced JSON state consistency', () => {
  it('explains why advanced JSON cannot open with an invalid price', () => {
    renderApp();
    fireEvent.change(screen.getByLabelText(/price per 1,000 tokens/i), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: /advanced: edit as json/i }));
    expect(screen.getByText(/correct the token price before switching to advanced json/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/benchmark definition \(json\)/i)).not.toBeInTheDocument();
  });

  it('renders the advanced help sentence with correct spacing', () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /advanced: edit as json/i }));
    const help = screen.getByText(
      (_content, element) =>
        element?.tagName === 'P' && (element.textContent ?? '').startsWith('Supported fields:'),
    );
    const text = help.textContent ?? '';
    expect(text).toMatch(/\),\s*scoring/);
    expect(text).toMatch(/and\s+cost_per_1k_tokens/);
  });

  it('clears stale advanced-JSON errors when the content is corrected', () => {
    queuePostResponse({ name: 'X', definition: {} }, 201);
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /advanced: edit as json/i }));
    const jsonArea = screen.getByLabelText(/benchmark definition \(json\)/i);
    fireEvent.change(jsonArea, {
      target: { value: JSON.stringify({ cases: [], scoring: 'exact', cost_per_1k_tokens: 0 }) },
    });
    fillName('X');
    clickCreate();
    expect(screen.getByText(/add at least one evaluation case/i)).toBeInTheDocument();

    fireEvent.change(jsonArea, {
      target: {
        value: JSON.stringify({ cases: [{ prompt: 'q', expected: 'a' }], scoring: 'exact', cost_per_1k_tokens: 0 }),
      },
    });
    expect(screen.queryByText(/add at least one evaluation case/i)).not.toBeInTheDocument();
    expect(jsonArea).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('associates scoring and case guidance with their controls', () => {
    renderApp();
    expect(screen.getByLabelText(/exact match/i)).toHaveAttribute('aria-describedby', 'scoring-help');
    const prompts = screen.getAllByLabelText('Question or instruction');
    expect(prompts[0]).toHaveAttribute('aria-describedby', 'cases-help');
  });
});

describe('Formatting helpers', () => {
  it('normalizes naive UTC timestamps before local formatting (no offset shift)', () => {
    const naive = '2026-12-15T23:19:03';
    expect(formatTimestamp(naive)).toBe(new Date(`${naive}Z`).toLocaleString());
  });

  it('leaves explicit-zone timestamps unchanged', () => {
    const utc = '2026-12-15T23:19:03Z';
    expect(formatTimestamp(utc)).toBe(new Date(utc).toLocaleString());
    const offset = '2026-12-15T23:19:03+01:00';
    expect(formatTimestamp(offset)).toBe(new Date(offset).toLocaleString());
  });

  it('renders invalid timestamps as unavailable', () => {
    expect(formatTimestamp('not-a-date')).toBe(UNAVAILABLE);
    expect(formatTimestamp('')).toBe(UNAVAILABLE);
    expect(formatTimestamp(null)).toBe(UNAVAILABLE);
  });

  it('formats durations without collapsing small non-zero values to zero', () => {
    expect(formatDuration(0)).toBe('0.00 s');
    expect(formatDuration(1.23)).toBe('1.23 s');
    expect(formatDuration(0.0042)).toBe('0.004 s');
    expect(formatDuration(0.0005)).toBe('<0.001 s');
    expect(formatDuration(Number.NaN)).toBe(UNAVAILABLE);
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe(UNAVAILABLE);
    expect(formatDuration(-1)).toBe(UNAVAILABLE);
  });
});
