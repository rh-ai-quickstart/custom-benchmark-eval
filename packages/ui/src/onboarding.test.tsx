import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, within, type RenderResult } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { EXAMPLES, type ExampleBenchmark } from './lib/examples';
import type { NormalizedDefinition } from './lib/validation';
import { validateDefinitionObject } from './lib/validation';

// ---------------------------------------------------------------------------
// A small fake backend: GETs are answered by URL (the app reads the saved
// benchmark list on mount), POSTs consume a queue so each test states exactly
// the requests its customer journey triggers.
// ---------------------------------------------------------------------------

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

let savedBenchmarks: unknown[];
let savedBenchmarksFailure: Error | null;
let postResponses: Stub[];

beforeEach(() => {
  savedBenchmarks = [];
  savedBenchmarksFailure = null;
  postResponses = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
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
      if (savedBenchmarksFailure) {
        throw savedBenchmarksFailure;
      }
      return response(savedBenchmarks);
    }
    if (url === '/api/leaderboard') {
      return response([]);
    }
    throw new Error(`Unexpected GET ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function queuePostResponse(body: unknown, status = 200) {
  postResponses.push(() => response(body, status));
}

function fetchMock(): ReturnType<typeof vi.fn> {
  return globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
}

function postedRequests(): Array<{ url: string; init: RequestInit }> {
  return fetchMock()
    .mock.calls.filter(
      ([, init]) => ((init as RequestInit | undefined)?.method ?? 'GET').toUpperCase() === 'POST',
    )
    .map(([input, init]) => ({ url: String(input), init: (init ?? {}) as RequestInit }));
}

function renderApp(): RenderResult {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>,
  );
}

/** The example definitions as the UI must interpret them (fails loudly if invalid). */
function exampleDefinition(example: ExampleBenchmark): NormalizedDefinition {
  const { definition } = validateDefinitionObject(example.definition);
  if (!definition) {
    throw new Error(`Example "${example.name}" is not valid`);
  }
  return definition;
}

const SAVED_DEFINITION = {
  cases: [
    { prompt: 'How long does a records request take?', expected: '5 working days' },
    { prompt: 'Where can a permit application be submitted?', expected: 'online or at the service counter' },
  ],
  scoring: 'contains',
  cost_per_1k_tokens: 0,
};

const SAVED_ROW = {
  id: 7,
  name: 'Fictional records requests',
  description: 'Answers questions about made-up records procedures.',
  definition: SAVED_DEFINITION,
};

function loadExampleButton(example: ExampleBenchmark): HTMLElement {
  return screen.getByRole('button', { name: `Load example: ${example.name}` });
}

function nameInput(): HTMLInputElement {
  return screen.getByLabelText(/benchmark name/i) as HTMLInputElement;
}

function prompts(): HTMLTextAreaElement[] {
  return screen.getAllByLabelText('Question or instruction') as HTMLTextAreaElement[];
}

describe('Example selection', () => {
  it('shows every example with its explanation and keeps a scratch start', () => {
    renderApp();
    expect(screen.getByRole('heading', { name: /start from an example/i })).toBeInTheDocument();
    for (const example of EXAMPLES) {
      expect(screen.getByRole('heading', { name: example.name })).toBeInTheDocument();
      expect(screen.getByText(example.description)).toBeInTheDocument();
      expect(loadExampleButton(example)).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: /start from scratch instead/i })).toBeInTheDocument();
  });

  it.each(EXAMPLES.map((example) => [example.name, example] as const))(
    'loads "%s" into the guided form without saving or evaluating it',
    (_name, example) => {
      renderApp();
      fireEvent.click(loadExampleButton(example));

      const definition = exampleDefinition(example);
      expect(nameInput().value).toBe(example.name);
      expect((screen.getByLabelText(/description/i) as HTMLInputElement).value).toBe(
        example.description,
      );
      expect(prompts()).toHaveLength(definition.cases.length);
      expect(prompts()[0].value).toBe(definition.cases[0].prompt);
      expect((screen.getAllByLabelText('Expected answer')[0] as HTMLTextAreaElement).value).toBe(
        definition.cases[0].expected,
      );
      expect(
        (screen.getByLabelText(definition.scoring === 'exact' ? /exact match/i : /contains/i) as HTMLInputElement)
          .checked,
      ).toBe(true);

      // Nothing was sent to the API: no persistence, no execution.
      expect(postedRequests()).toHaveLength(0);
      expect(screen.queryByRole('button', { name: /run evaluation/i })).not.toBeInTheDocument();
      expect(screen.getByText(/nothing has been saved or evaluated yet/i)).toBeInTheDocument();
    },
  );

  it('lets the customer customize a loaded example and create their own benchmark', async () => {
    const example = EXAMPLES[0];
    queuePostResponse(
      { name: 'Our permits triage', definition: exampleDefinition(example) },
      201,
    );
    renderApp();
    fireEvent.click(loadExampleButton(example));

    fireEvent.change(nameInput(), { target: { value: 'Our permits triage' } });
    fireEvent.change(prompts()[0], { target: { value: 'Our own first question?' } });
    fireEvent.change(screen.getAllByLabelText('Expected answer')[0], {
      target: { value: 'permits' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create benchmark/i }));

    expect(await screen.findByText(/benchmark .* created/i)).toBeInTheDocument();
    const [created] = postedRequests();
    expect(created.url).toBe('/api/benchmarks');
    const body = JSON.parse(String(created.init.body));
    expect(body.name).toBe('Our permits triage');
    expect(body.definition.cases[0]).toEqual({
      prompt: 'Our own first question?',
      expected: 'permits',
    });
    expect(body.definition.cases).toHaveLength(exampleDefinition(example).cases.length);
    expect(body.definition.scoring).toBe(exampleDefinition(example).scoring);

    // The shipped example itself is untouched.
    expect(exampleDefinition(example).cases[0].prompt).not.toBe('Our own first question?');
  });

  it('starts from scratch again after an example', () => {
    renderApp();
    fireEvent.click(loadExampleButton(EXAMPLES[1]));
    fireEvent.click(screen.getByRole('button', { name: /start from scratch instead/i }));

    expect(nameInput().value).toBe('');
    expect(prompts()).toHaveLength(1);
    expect(prompts()[0].value).toBe('');
    expect((screen.getByLabelText(/contains/i) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByLabelText(/price per 1,000 tokens/i)).toHaveValue('0');
  });

  it('keeps guided and advanced JSON in sync after loading an example', () => {
    const example = EXAMPLES[2];
    renderApp();
    fireEvent.click(loadExampleButton(example));

    fireEvent.click(screen.getByRole('button', { name: /advanced: edit as json/i }));
    const jsonArea = screen.getByLabelText(/benchmark definition \(json\)/i) as HTMLTextAreaElement;
    expect(jsonArea.value).toContain(exampleDefinition(example).cases[0].prompt);

    fireEvent.click(screen.getByRole('button', { name: /use the guided form/i }));
    expect(prompts()[0].value).toBe(exampleDefinition(example).cases[0].prompt);
  });

  it('never silently discards unsaved changes when another example is opened', () => {
    const [first, second] = EXAMPLES;
    renderApp();
    fireEvent.click(loadExampleButton(first));
    fireEvent.change(screen.getAllByLabelText('Expected answer')[0], {
      target: { value: 'my own answer' },
    });

    fireEvent.click(loadExampleButton(second));
    expect(
      screen.getByText(/will replace the changes you have not saved yet/i),
    ).toBeInTheDocument();
    expect(nameInput().value).toBe(first.name);

    fireEvent.click(screen.getByRole('button', { name: /keep my changes/i }));
    expect(screen.queryByText(/will replace the changes you have not saved yet/i)).not.toBeInTheDocument();
    expect(nameInput().value).toBe(first.name);
    expect((screen.getAllByLabelText('Expected answer')[0] as HTMLTextAreaElement).value).toBe(
      'my own answer',
    );

    fireEvent.click(loadExampleButton(second));
    fireEvent.click(screen.getByRole('button', { name: /replace my changes/i }));
    expect(nameInput().value).toBe(second.name);
    expect(prompts()[0].value).toBe(exampleDefinition(second).cases[0].prompt);
  });

  it('restores the original example content after editing it', () => {
    const example = EXAMPLES[0];
    renderApp();
    fireEvent.click(loadExampleButton(example));
    fireEvent.change(prompts()[0], { target: { value: 'edited in the editor' } });

    fireEvent.click(screen.getByRole('button', { name: /start from scratch instead/i }));
    fireEvent.click(screen.getByRole('button', { name: /replace my changes/i }));
    fireEvent.click(loadExampleButton(example));

    expect(prompts()[0].value).toBe(exampleDefinition(example).cases[0].prompt);
  });

  it('explains a benchmark name collision and suggests a different name', async () => {
    queuePostResponse({ detail: "Benchmark 'Arithmetic' already exists" }, 409);
    renderApp();
    fireEvent.click(loadExampleButton(EXAMPLES[0]));
    fireEvent.click(screen.getByRole('button', { name: /create benchmark/i }));

    expect(await screen.findByText(/already exists/i)).toBeInTheDocument();
    expect(screen.getByText(/choose a different name to save your own copy/i)).toBeInTheDocument();
  });

  it('drops a stale runnable benchmark when an example replaces it', async () => {
    queuePostResponse({ name: 'Earlier benchmark', definition: {} }, 201);
    renderApp();
    fireEvent.change(nameInput(), { target: { value: 'Earlier benchmark' } });
    fireEvent.change(prompts()[0], { target: { value: '2+2=?' } });
    fireEvent.change(screen.getAllByLabelText('Expected answer')[0], { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: /create benchmark/i }));
    await screen.findByRole('button', { name: /run evaluation/i });

    const example = EXAMPLES[1];
    fireEvent.click(loadExampleButton(example));

    expect(screen.queryByRole('button', { name: /run evaluation/i })).not.toBeInTheDocument();
    expect(nameInput().value).toBe(example.name);

    queuePostResponse({ name: example.name, definition: exampleDefinition(example) }, 201);
    fireEvent.click(screen.getByRole('button', { name: /create benchmark/i }));
    await screen.findByText(/benchmark .* created/i);

    const posted = postedRequests();
    expect(posted.map((request) => request.url)).toEqual(['/api/benchmarks', '/api/benchmarks']);
    expect(JSON.parse(String(posted[1].init.body)).name).toBe(example.name);
    expect(posted.some((request) => request.url === '/api/runs')).toBe(false);
  });
});

describe('Saved benchmark retrieval', () => {
  it('lists a saved benchmark after a page reload', async () => {
    savedBenchmarks = [SAVED_ROW];
    const first = renderApp();
    first.unmount();

    renderApp();
    expect(await screen.findByRole('heading', { name: SAVED_ROW.name })).toBeInTheDocument();
    expect(screen.getByText(/2 questions, contains scoring/i)).toBeInTheDocument();
    // The description is shown so the customer can recognise what they saved.
    expect(screen.getByText(SAVED_ROW.description)).toBeInTheDocument();
  });

  it('explains an empty saved list instead of showing nothing', async () => {
    renderApp();
    expect(await screen.findByText(/no benchmark has been saved yet/i)).toBeInTheDocument();
  });

  it('loads a saved benchmark and evaluates the persisted definition again', async () => {
    savedBenchmarks = [SAVED_ROW];
    queuePostResponse({
      run_id: 'run-7',
      benchmark_id: 7,
      benchmark_name: SAVED_ROW.name,
      model_name: 'granite-3.1-8b-instruct',
      status: 'succeeded',
      metrics: { accuracy: 0.5, tokens: 30, cost: 0.001, time: 1.5 },
    });
    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: `Load saved benchmark: ${SAVED_ROW.name}` }));

    expect(nameInput().value).toBe(SAVED_ROW.name);
    expect(prompts()).toHaveLength(2);
    expect(prompts()[0].value).toBe(SAVED_DEFINITION.cases[0].prompt);

    fireEvent.click(screen.getByRole('button', { name: /run evaluation/i }));
    expect(await screen.findByText(/evaluation succeeded/i)).toBeInTheDocument();

    const [run] = postedRequests();
    expect(run.url).toBe('/api/runs');
    expect(JSON.parse(String(run.init.body))).toEqual({
      benchmark_name: SAVED_ROW.name,
      model_name: 'granite-3.1-8b-instruct',
    });
    // The result is tied to the saved benchmark identity, not merely its name.
    const resultSection = screen.getByRole('heading', { name: /evaluation result/i }).closest('section');
    expect(resultSection).not.toBeNull();
    expect(within(resultSection as HTMLElement).getByText(/benchmark id 7/i)).toBeInTheDocument();
  });

  it('hides the run panel as soon as a loaded saved benchmark is edited', async () => {
    savedBenchmarks = [SAVED_ROW];
    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: `Load saved benchmark: ${SAVED_ROW.name}` }));
    expect(screen.getByRole('button', { name: /run evaluation/i })).toBeInTheDocument();

    fireEvent.change(screen.getAllByLabelText('Expected answer')[0], {
      target: { value: 'changed' },
    });

    expect(screen.queryByRole('button', { name: /run evaluation/i })).not.toBeInTheDocument();
    expect(
      screen.getByText(/you have changed this benchmark since it was saved/i),
    ).toBeInTheDocument();
  });

  it('customizes a copy without changing the original benchmark', async () => {
    savedBenchmarks = [SAVED_ROW];
    const original = JSON.stringify(SAVED_ROW);
    queuePostResponse({ name: `${SAVED_ROW.name} (copy)`, definition: SAVED_DEFINITION }, 201);
    renderApp();
    fireEvent.click(
      await screen.findByRole('button', { name: `Customize a copy of: ${SAVED_ROW.name}` }),
    );

    expect(nameInput().value).toBe(`${SAVED_ROW.name} (copy)`);
    // A copy is not yet saved, so it cannot be evaluated.
    expect(screen.queryByRole('button', { name: /run evaluation/i })).not.toBeInTheDocument();

    fireEvent.change(prompts()[0], { target: { value: 'Our own wording?' } });
    fireEvent.click(screen.getByRole('button', { name: /create benchmark/i }));
    await screen.findByText(/benchmark .* created/i);

    const [created] = postedRequests();
    const body = JSON.parse(String(created.init.body));
    expect(body.name).toBe(`${SAVED_ROW.name} (copy)`);
    expect(body.definition.cases[1]).toEqual(SAVED_DEFINITION.cases[1]);
    expect(body.definition.scoring).toBe(SAVED_DEFINITION.scoring);
    // The original row is untouched.
    expect(JSON.stringify(savedBenchmarks[0])).toBe(original);
  });

  it('handles a legacy saved definition that is no longer valid', async () => {
    savedBenchmarks = [
      {
        id: 9,
        name: 'Legacy blank answer',
        definition: { cases: [{ prompt: 'Question?', expected: '' }], scoring: 'contains' },
      },
    ];
    renderApp();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Load saved benchmark: Legacy blank answer' }),
    );

    expect(screen.getByText(/not valid now, so it cannot be evaluated/i)).toBeInTheDocument();
    expect(screen.getByText(/enter the expected answer/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /run evaluation/i })).not.toBeInTheDocument();
    // Content is preserved for correction rather than discarded.
    expect(prompts()[0].value).toBe('Question?');
  });

  it('opens a saved definition the guided form cannot represent in the JSON editor', async () => {
    savedBenchmarks = [
      {
        id: 10,
        name: 'Odd saved benchmark',
        definition: { cases: [{ prompt: 'q', expected: 'a' }], scoring: 'fuzzy-match' },
      },
    ];
    renderApp();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Load saved benchmark: Odd saved benchmark' }),
    );

    const jsonArea = screen.getByLabelText(/benchmark definition \(json\)/i) as HTMLTextAreaElement;
    expect(jsonArea.value).toContain('fuzzy-match');
    expect(
      screen.getByText(/scoring method must be 'exact' or 'contains'/i, { selector: 'li' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /run evaluation/i })).not.toBeInTheDocument();
  });

  it('labels a saved benchmark whose stored name is blank', async () => {
    savedBenchmarks = [{ id: 11, name: '   ', definition: SAVED_DEFINITION }];
    renderApp();
    expect(
      await screen.findByRole('button', { name: 'Load saved benchmark: (unnamed benchmark)' }),
    ).toBeInTheDocument();
  });

  it('explains a retrieval failure and offers a retry', async () => {
    savedBenchmarksFailure = new TypeError('Failed to fetch');
    renderApp();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/saved benchmarks could not be loaded/i);
    expect(alert).toHaveTextContent(/check your connection/i);
    expect(screen.queryByText(/failed to fetch/i)).not.toBeInTheDocument();

    savedBenchmarksFailure = null;
    savedBenchmarks = [SAVED_ROW];
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('heading', { name: SAVED_ROW.name })).toBeInTheDocument();
  });
});
