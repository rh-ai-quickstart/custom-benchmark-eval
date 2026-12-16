import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  apiPost,
  ApiError,
  type Benchmark,
  type EvalRunStatus,
} from '../api/client';
import type {
  BenchmarkCaseInput,
  CaseFieldErrors,
  DefinitionErrors,
  NormalizedDefinition,
  ScoringMethod,
} from '../lib/validation';
import {
  emptyErrors,
  hasErrors,
  parseDefinitionForForm,
  parsePrice,
  serializeDefinition,
  validateDefinitionObject,
  validateFormInput,
} from '../lib/validation';
import CaseEditor from './CaseEditor';
import ResultsPanel from './ResultsPanel';

const DEFAULT_MODEL = 'granite-3.1-8b-instruct';

type Mode = 'guided' | 'advanced';
type SubmitState = 'idle' | 'submitting' | 'success' | 'error';

let caseSequence = 0;
function makeCase(prompt = '', expected = ''): BenchmarkCaseInput {
  caseSequence += 1;
  return { id: `case-${caseSequence}`, prompt, expected };
}

function definitionErrorMessages(errors: DefinitionErrors): string[] {
  const messages: string[] = [];
  if (errors.json) messages.push(errors.json);
  if (errors.cases) messages.push(errors.cases);
  if (errors.scoring) messages.push(errors.scoring);
  if (errors.cost) messages.push(errors.cost);
  for (const [key, caseErrors] of Object.entries(errors.caseErrors)) {
    const index = Number(key);
    const prefix = Number.isInteger(index) ? `Case ${index + 1} ` : '';
    if (caseErrors.prompt) messages.push(`${prefix}question: ${caseErrors.prompt}`);
    if (caseErrors.expected) messages.push(`${prefix}expected answer: ${caseErrors.expected}`);
  }
  return messages;
}

/**
 * Build a comparable snapshot of "the benchmark the customer believes is saved"
 * (name, description and the normalized definition). Two snapshots are equal
 * only when the meaning is identical, so a representation-only form<->JSON
 * transition does not count as a change.
 */
function buildSnapshot(name: string, description: string, definition: NormalizedDefinition): string {
  return JSON.stringify({
    name: name.trim(),
    description: description.trim(),
    cases: definition.cases.map((evaluationCase) => ({
      prompt: evaluationCase.prompt,
      expected: evaluationCase.expected,
    })),
    scoring: definition.scoring,
    cost_per_1k_tokens: definition.cost_per_1k_tokens,
  });
}

function omitKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next: Record<string, T> = {};
  for (const [entryKey, value] of Object.entries(record)) {
    if (entryKey !== key) {
      next[entryKey] = value;
    }
  }
  return next;
}

export default function BenchmarkAuthor() {
  const queryClient = useQueryClient();

  const [mode, setMode] = useState<Mode>('guided');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [cases, setCases] = useState<BenchmarkCaseInput[]>(() => [makeCase()]);
  const [scoring, setScoring] = useState<ScoringMethod>('contains');
  const [costText, setCostText] = useState('0');
  const [jsonText, setJsonText] = useState('');

  const [errors, setErrors] = useState<DefinitionErrors>(() => emptyErrors());
  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  const [createdBenchmark, setCreatedBenchmark] = useState<Benchmark | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const [modeNotice, setModeNotice] = useState<string | null>(null);
  const runHeadingRef = useRef<HTMLHeadingElement>(null);
  const justCreatedRef = useRef(false);

  const [modelName, setModelName] = useState(DEFAULT_MODEL);

  const submitting = submitState === 'submitting';

  function clearFieldError(field: 'name' | 'cost' | 'scoring' | 'cases' | 'json') {
    setErrors((previous) => {
      if (!previous[field]) return previous;
      return { ...previous, [field]: undefined };
    });
  }

  function updateCase(id: string, field: 'prompt' | 'expected', value: string) {
    setCases((previous) =>
      previous.map((evaluationCase) =>
        evaluationCase.id === id ? { ...evaluationCase, [field]: value } : evaluationCase,
      ),
    );
    setErrors((previous) => {
      const existing = previous.caseErrors[id];
      if (!existing || !existing[field]) return previous;
      const nextCase: CaseFieldErrors = {};
      if (field !== 'prompt' && existing.prompt) nextCase.prompt = existing.prompt;
      if (field !== 'expected' && existing.expected) nextCase.expected = existing.expected;
      if (Object.keys(nextCase).length === 0) {
        return { ...previous, caseErrors: omitKey(previous.caseErrors, id) };
      }
      return { ...previous, caseErrors: { ...previous.caseErrors, [id]: nextCase } };
    });
  }

  function addCase() {
    setCases((previous) => [...previous, makeCase()]);
    clearFieldError('cases');
  }

  function removeCase(id: string) {
    setCases((previous) => previous.filter((evaluationCase) => evaluationCase.id !== id));
    setErrors((previous) => {
      if (!(id in previous.caseErrors)) return previous;
      return { ...previous, caseErrors: omitKey(previous.caseErrors, id) };
    });
  }

  function buildFormDefinition(): NormalizedDefinition | null {
    const price = parsePrice(costText);
    if (typeof price === 'string') {
      return null;
    }
    return {
      cases: cases.map((evaluationCase) => ({
        prompt: evaluationCase.prompt,
        expected: evaluationCase.expected,
      })),
      scoring,
      cost_per_1k_tokens: price,
    };
  }

  function switchToAdvanced() {
    const definition = buildFormDefinition();
    if (!definition) {
      const price = parsePrice(costText);
      setErrors((previous) => ({
        ...previous,
        cost: typeof price === 'string' ? price : previous.cost,
      }));
      setModeNotice('Correct the token price before switching to advanced JSON.');
      return;
    }
    setModeNotice(null);
    setJsonText(serializeDefinition(definition));
    setErrors(emptyErrors());
    setMode('advanced');
  }

  function switchToGuided() {
    setModeNotice(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      setErrors({
        ...emptyErrors(),
        json: 'That is not valid JSON. Fix the syntax before switching to the guided form; your text is kept.',
      });
      return;
    }
    const result = parseDefinitionForForm(parsed);
    if (!result.definition) {
      setErrors({
        ...emptyErrors(),
        json: result.error ?? 'The guided form cannot represent this definition.',
      });
      return;
    }
    const nextCases = result.definition.cases.map((evaluationCase) =>
      makeCase(evaluationCase.prompt, evaluationCase.expected),
    );
    setCases(nextCases.length > 0 ? nextCases : []);
    setScoring(result.definition.scoring);
    setCostText(String(result.definition.cost_per_1k_tokens));
    setErrors(emptyErrors());
    setMode('guided');
  }

  function validateCurrent(): { errors: DefinitionErrors; definition?: NormalizedDefinition } {
    if (mode === 'guided') {
      return validateFormInput({ name, cases, scoring, costText });
    }

    const advancedErrors = emptyErrors();
    if (name.trim() === '') {
      advancedErrors.name = 'Enter a benchmark name.';
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      advancedErrors.json = 'That is not valid JSON. Fix the syntax and try again.';
      return { errors: advancedErrors };
    }
    const result = validateDefinitionObject(parsed);
    advancedErrors.cases = result.errors.cases;
    advancedErrors.scoring = result.errors.scoring;
    advancedErrors.cost = result.errors.cost;
    advancedErrors.json = result.errors.json;
    advancedErrors.caseErrors = result.errors.caseErrors;
    if (hasErrors(advancedErrors)) {
      return { errors: advancedErrors };
    }
    return { errors: advancedErrors, definition: result.definition };
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }
    setSubmitMessage(null);
    const { errors: nextErrors, definition } = validateCurrent();
    setErrors(nextErrors);
    if (!definition || hasErrors(nextErrors)) {
      setSubmitState('idle');
      return;
    }

    setSubmitState('submitting');
    try {
      const body = {
        name: name.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        definition,
      };
      const created = await apiPost<Benchmark>('/benchmarks', body);
      setCreatedBenchmark(created);
      setSavedSnapshot(buildSnapshot(name, description, definition));
      justCreatedRef.current = true;
      setSubmitState('success');
    } catch (error) {
      const message =
        error instanceof ApiError
          ? error.message
          : 'Could not create the benchmark. Please check your connection and try again.';
      setSubmitMessage(message);
      setSubmitState('error');
    }
  }

  const runMutation = useMutation<EvalRunStatus, Error, string>({
    mutationFn: (benchmarkName) =>
      apiPost<EvalRunStatus>('/runs', { benchmark_name: benchmarkName, model_name: modelName.trim() }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['leaderboard'] });
    },
  });

  function handleRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!createdBenchmark || runMutation.isPending || modelName.trim() === '') {
      return;
    }
    runMutation.mutate(createdBenchmark.name);
  }

  function currentSnapshot(): string {
    if (mode === 'guided') {
      const price = parsePrice(costText);
      return JSON.stringify({
        name: name.trim(),
        description: description.trim(),
        cases: cases.map((evaluationCase) => ({
          prompt: evaluationCase.prompt,
          expected: evaluationCase.expected,
        })),
        scoring,
        cost_per_1k_tokens: typeof price === 'number' ? price : `invalid:${costText}`,
      });
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      return JSON.stringify({ raw: jsonText });
    }
    const record =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    const rawCases = record && Array.isArray(record.cases) ? record.cases : [];
    const normalizedCases = rawCases.map((rawCase) => {
      if (rawCase && typeof rawCase === 'object' && !Array.isArray(rawCase)) {
        const caseRecord = rawCase as Record<string, unknown>;
        return {
          prompt: typeof caseRecord.prompt === 'string' ? caseRecord.prompt : '',
          expected: typeof caseRecord.expected === 'string' ? caseRecord.expected : '',
        };
      }
      return { prompt: '', expected: '' };
    });
    const scoringValue = (
      record && (record.scoring === 'exact' || record.scoring === 'contains') ? record.scoring : 'contains'
    ) as ScoringMethod;
    let costValue: number | string = 0;
    if (record && record.cost_per_1k_tokens !== undefined) {
      costValue =
        typeof record.cost_per_1k_tokens === 'number' && Number.isFinite(record.cost_per_1k_tokens)
          ? record.cost_per_1k_tokens
          : `invalid:${String(record.cost_per_1k_tokens)}`;
    }
    return JSON.stringify({
      name: name.trim(),
      description: description.trim(),
      cases: normalizedCases,
      scoring: scoringValue,
      cost_per_1k_tokens: costValue,
    });
  }

  // The saved benchmark is "stale" once the visible definition diverges from the
  // one that was actually created. A representation-only mode switch keeps the
  // normalized snapshot identical, so it does not trigger this.
  const dirty =
    createdBenchmark !== null && savedSnapshot !== null && currentSnapshot() !== savedSnapshot;
  const advancedMessages = definitionErrorMessages(errors);

  useEffect(() => {
    if (justCreatedRef.current && createdBenchmark && !dirty) {
      justCreatedRef.current = false;
      runHeadingRef.current?.focus();
    }
  }, [createdBenchmark, dirty]);

  return (
    <section aria-labelledby="author-heading" className="author">
      <h2 id="author-heading">Author your own benchmark</h2>
      <p className="section-intro">
        A benchmark is a set of questions with expected answers. You choose how answers are scored,
        then evaluate a model and compare results.
      </p>

      <form onSubmit={handleCreate} noValidate>
        <div className="field">
          <label htmlFor="benchmark-name">
            Benchmark name <span className="required">(required)</span>
          </label>
          <input
            id="benchmark-name"
            name="name"
            value={name}
            aria-required="true"
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? 'benchmark-name-error' : undefined}
            onChange={(event) => {
              setName(event.target.value);
              clearFieldError('name');
            }}
          />
          {errors.name && (
            <p className="field-error" id="benchmark-name-error" role="alert">
              {errors.name}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor="benchmark-description">
            Description <span className="optional">(optional)</span>
          </label>
          <input
            id="benchmark-description"
            name="description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <p className="field-help">A short note about what this benchmark measures.</p>
        </div>

        <div className="mode-switch" role="group" aria-label="Authoring mode">
          <button
            type="button"
            className="button button-link"
            aria-pressed={mode === 'advanced'}
            onClick={() => (mode === 'guided' ? switchToAdvanced() : switchToGuided())}
          >
            {mode === 'guided' ? 'Advanced: edit as JSON' : 'Use the guided form'}
          </button>
          <span className="mode-hint">
            {mode === 'guided'
              ? 'Prefer a form? You are already using it.'
              : 'Editing the raw benchmark definition. Switch back to return to the form.'}
          </span>
        </div>

        {modeNotice && (
          <p className="field-error" role="alert">
            {modeNotice}
          </p>
        )}

        {mode === 'guided' ? (
          <>
            <fieldset className="scoring">
              <legend>Scoring method</legend>
              <p className="field-help" id="scoring-help">
                How should a model answer be counted as correct?
              </p>
              <div className="option">
                <input
                  type="radio"
                  id="scoring-exact"
                  name="scoring"
                  value="exact"
                  checked={scoring === 'exact'}
                  aria-describedby={errors.scoring ? 'scoring-help scoring-error' : 'scoring-help'}
                  onChange={() => {
                    setScoring('exact');
                    clearFieldError('scoring');
                  }}
                />
                <label htmlFor="scoring-exact">
                  <strong>Exact match</strong> — the answer must match the expected answer exactly,
                  ignoring capitalization and surrounding spaces. Best when you expect one precise
                  answer.
                </label>
              </div>
              <div className="option">
                <input
                  type="radio"
                  id="scoring-contains"
                  name="scoring"
                  value="contains"
                  checked={scoring === 'contains'}
                  aria-describedby={errors.scoring ? 'scoring-help scoring-error' : 'scoring-help'}
                  onChange={() => {
                    setScoring('contains');
                    clearFieldError('scoring');
                  }}
                />
                <label htmlFor="scoring-contains">
                  <strong>Contains</strong> — the answer is counted correct if it contains the
                  expected answer anywhere. More lenient; it can accept answers that include extra
                  text.
                </label>
              </div>
              <div className="example-box" role="note" aria-label="Scoring example">
                <p className="example-title">Example</p>
                <p>
                  Expected answer: <code>4</code> · Model answer: <code>14</code>
                </p>
                <p>Exact → incorrect · Contains → correct</p>
                <p className="field-help">
                  Contains only checks whether the expected text appears in the answer; it does not
                  judge whether the overall answer is correct.
                </p>
              </div>
              {errors.scoring && (
                <p className="field-error" id="scoring-error" role="alert">
                  {errors.scoring}
                </p>
              )}
            </fieldset>

            <div className="field">
              <label htmlFor="benchmark-cost">Price per 1,000 tokens (USD)</label>
              <input
                id="benchmark-cost"
                name="cost_per_1k_tokens"
                inputMode="decimal"
                value={costText}
                aria-invalid={errors.cost ? true : undefined}
                aria-describedby={errors.cost ? 'benchmark-cost-error' : 'benchmark-cost-help'}
                onChange={(event) => {
                  setCostText(event.target.value);
                  clearFieldError('cost');
                  setModeNotice(null);
                }}
              />
              <p className="field-help" id="benchmark-cost-help">
                Used only to estimate cost. Enter 0 if you do not want a cost estimate.
              </p>
              {errors.cost && (
                <p className="field-error" id="benchmark-cost-error" role="alert">
                  {errors.cost}
                </p>
              )}
            </div>

            <CaseEditor
              cases={cases}
              caseErrors={errors.caseErrors}
              listError={errors.cases}
              onChange={updateCase}
              onAdd={addCase}
              onRemove={removeCase}
            />
          </>
        ) : (
          <div className="field">
            <label htmlFor="benchmark-json">Benchmark definition (JSON)</label>
            <textarea
              id="benchmark-json"
              name="definition"
              rows={14}
              spellCheck={false}
              value={jsonText}
              aria-invalid={advancedMessages.length > 0 ? true : undefined}
              onChange={(event) => {
                setJsonText(event.target.value);
                // Editing the JSON clears stale definition errors (keeping only a
                // still-relevant name error) so corrected content no longer shows
                // misleading field-level errors.
                setErrors((previous) => ({ caseErrors: {}, name: previous.name }));
              }}
              className="code"
            />
            <p className="field-help">
              Supported fields: <code>cases</code> (a list of{' '}
              <code>{'{ prompt, expected }'}</code>), <code>scoring</code> (<code>exact</code> or{' '}
              <code>contains</code>) and <code>cost_per_1k_tokens</code>. Unknown fields are
              rejected.
            </p>
            {advancedMessages.length > 0 && (
              <ul className="field-error" role="alert">
                {advancedMessages.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {submitMessage && (
          <p className="submit-error" role="alert">
            {submitMessage}
          </p>
        )}

        {submitState === 'success' && createdBenchmark && !dirty && (
          <p className="submit-success" role="status">
            Benchmark &ldquo;{createdBenchmark.name}&rdquo; created.
          </p>
        )}

        <button type="submit" className="button button-primary" disabled={submitting}>
          {submitting ? 'Creating benchmark…' : 'Create benchmark'}
        </button>
      </form>

      {createdBenchmark && dirty && (
        <p className="compare-note" role="status" id="changed-notice">
          You have changed this benchmark since it was saved. The saved benchmark &ldquo;
          {createdBenchmark.name}&rdquo; still uses its original definition, so unsaved edits are not
          included. To evaluate your updated cases, create a new benchmark with a new name &mdash;
          &ldquo;{createdBenchmark.name}&rdquo; cannot be reused.
        </p>
      )}

      {createdBenchmark && !dirty && (
        <section className="run-section" aria-labelledby="run-heading">
          <h3 id="run-heading" ref={runHeadingRef} tabIndex={-1}>
            Evaluate a model
          </h3>
          <p className="field-help">
            Runs the benchmark &ldquo;{createdBenchmark.name}&rdquo; against the model you name.
          </p>
          <form onSubmit={handleRun}>
            <div className="field">
              <label htmlFor="model-name">Model name</label>
              <input
                id="model-name"
                name="model_name"
                value={modelName}
                onChange={(event) => setModelName(event.target.value)}
              />
            </div>
            <button
              type="submit"
              className="button button-primary"
              disabled={runMutation.isPending || modelName.trim() === ''}
            >
              {runMutation.isPending ? 'Evaluating…' : 'Run evaluation'}
            </button>
          </form>

          {runMutation.error && (
            <p className="submit-error" role="alert">
              {runMutation.error instanceof ApiError
                ? runMutation.error.message
                : 'The evaluation could not be completed. Please try again.'}
            </p>
          )}

          {runMutation.data && <ResultsPanel result={runMutation.data} />}
        </section>
      )}
    </section>
  );
}
