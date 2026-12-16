import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  apiPost,
  type Benchmark,
  type BenchmarkDefinition,
  type EvalRunStatus,
  type Metrics,
} from '../api/client';

const DEFAULT_DEFINITION = JSON.stringify(
  {
    cases: [
      { prompt: '2+2=?', expected: '4' },
      { prompt: 'Capital of France?', expected: 'Paris' },
    ],
    scoring: 'contains',
  },
  null,
  2,
);

const DEFAULT_MODEL = 'granite-3.1-8b-instruct';

const fieldStyle = { display: 'block', width: '100%', marginBottom: '0.75rem' } as const;

function MetricsTable({ metrics }: { metrics: Metrics }) {
  return (
    <dl style={{ display: 'grid', gridTemplateColumns: 'auto auto', gap: '0.25rem 1rem' }}>
      <dt>Accuracy</dt>
      <dd>{metrics.accuracy}</dd>
      <dt>Tokens</dt>
      <dd>{metrics.tokens ?? 'N/A'}</dd>
      <dt>Cost</dt>
      <dd>{metrics.cost ?? 'N/A'}</dd>
      <dt>Time</dt>
      <dd>{metrics.time}</dd>
    </dl>
  );
}

export default function BenchmarkAuthor() {
  const queryClient = useQueryClient();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [definitionText, setDefinitionText] = useState(DEFAULT_DEFINITION);
  const [modelName, setModelName] = useState(DEFAULT_MODEL);

  const createMutation = useMutation<Benchmark, Error>({
    mutationFn: () => {
      let definition: BenchmarkDefinition;
      try {
        definition = JSON.parse(definitionText) as BenchmarkDefinition;
      } catch {
        throw new Error('Definition must be valid JSON.');
      }
      const body = {
        name,
        ...(description ? { description } : {}),
        definition,
      };
      return apiPost<Benchmark>('/benchmarks', body);
    },
  });

  const runMutation = useMutation<EvalRunStatus, Error, string>({
    mutationFn: (benchmarkName) =>
      apiPost<EvalRunStatus>('/runs', { benchmark_name: benchmarkName, model_name: modelName }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['leaderboard'] });
    },
  });

  const createdBenchmark = createMutation.data;

  function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    createMutation.mutate();
  }

  function handleRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!createdBenchmark) {
      return;
    }
    runMutation.mutate(createdBenchmark.name);
  }

  return (
    <section aria-labelledby="author-heading">
      <h2 id="author-heading">Author your own benchmark</h2>

      <form onSubmit={handleCreate}>
        <label htmlFor="benchmark-name">Name</label>
        <input
          id="benchmark-name"
          name="name"
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          style={fieldStyle}
        />

        <label htmlFor="benchmark-description">Description</label>
        <input
          id="benchmark-description"
          name="description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          style={fieldStyle}
        />

        <label htmlFor="benchmark-definition">Definition (JSON)</label>
        <textarea
          id="benchmark-definition"
          name="definition"
          rows={10}
          value={definitionText}
          onChange={(event) => setDefinitionText(event.target.value)}
          style={{ ...fieldStyle, fontFamily: 'monospace' }}
        />

        <button type="submit" disabled={createMutation.isPending || !name}>
          {createMutation.isPending ? 'Creating...' : 'Create benchmark'}
        </button>
      </form>

      {createMutation.error && <p role="alert">{createMutation.error.message}</p>}
      {createdBenchmark && (
        <p role="status">Benchmark &ldquo;{createdBenchmark.name}&rdquo; created.</p>
      )}

      {createdBenchmark && (
        <>
          <h3>Run benchmark</h3>
          <form onSubmit={handleRun}>
            <label htmlFor="model-name">Model name</label>
            <input
              id="model-name"
              name="model_name"
              value={modelName}
              onChange={(event) => setModelName(event.target.value)}
              style={fieldStyle}
            />
            <button type="submit" disabled={runMutation.isPending || !modelName}>
              {runMutation.isPending ? 'Running...' : 'Run benchmark'}
            </button>
          </form>

          {runMutation.error && <p role="alert">{runMutation.error.message}</p>}
          {runMutation.data && (
            <div role="status">
              <p>
                Status: <strong>{runMutation.data.status}</strong>
              </p>
              {runMutation.data.metrics && <MetricsTable metrics={runMutation.data.metrics} />}
            </div>
          )}
        </>
      )}
    </section>
  );
}
