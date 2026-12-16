import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  apiPost,
  ApiError,
  type Benchmark,
  type EvalRunStatus,
  type SavedBenchmark,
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
import { displayBenchmarkName } from '../lib/format';
import type { ExampleBenchmark } from '../lib/examples';
import CaseEditor from './CaseEditor';
import ExamplePicker from './ExamplePicker';
import ResultsPanel from './ResultsPanel';
import SavedBenchmarkPicker from './SavedBenchmarkPicker';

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
 * Build a comparable snapshot of a benchmark. Two snapshots are equal only when
 * the meaning is identical, so a representation-only form<->JSON transition does
 * not count as a change.
 */
function snapshotOfForm(fields: {
  name: string;
  description: string;
  cases: { prompt: string; expected: string }[];
  scoring: ScoringMethod;
  cost: number | string;
}): string {
  return JSON.stringify({
    name: fields.name.trim(),
    description: fields.description.trim(),
    cases: fields.cases.map((evaluationCase) => ({
      prompt: evaluationCase.prompt,
      expected: evaluationCase.expected,
    })),
    scoring: fields.scoring,
    cost_per_1k_tokens: fields.cost,
  });
}

/**
 * Snapshot of "the benchmark the customer believes is saved" (name, description
 * and the normalized definition).
 */
function buildSnapshot(name: string, description: string, definition: NormalizedDefinition): string {
  return snapshotOfForm({
    name,
    description,
    cases: definition.cases,
    scoring: definition.scoring,
    cost: definition.cost_per_1k_tokens,
  });
}

/** Snapshot of the pristine "start from scratch" form. */
function blankFormSnapshot(): string {
  return snapshotOfForm({
    name: '',
    description: '',
    cases: [{ prompt: '', expected: '' }],
    scoring: 'contains',
    cost: 0,
  });
}

function snapshotFromGuidedForm(
  name: string,
  description: string,
  cases: BenchmarkCaseInput[],
  scoring: ScoringMethod,
  costText: string,
): string {
  const price = parsePrice(costText);
  return snapshotOfForm({
    name,
    description,
    cases,
    scoring,
    cost: typeof price === 'number' ? price : `invalid:${costText}`,
  });
}

function snapshotFromJsonText(name: string, description: string, jsonText: string): string {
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
  return snapshotOfForm({
    name,
    description,
    cases: normalizedCases,
    scoring: scoringValue,
    cost: costValue,
  });
}

/** Name for a customized copy, chosen so it does not silently replace the original. */
function copyName(name: string): string {
  const trimmed = name.trim();
  return trimmed === '' ? 'Untitled benchmark copy' : `${trimmed} (copy)`;
}

/**
 * What the customer asked to load into the editor, plus a phrase for the
 * "this would discard your changes" confirmation.
 */
type LoadRequest =
  | { kind: 'example'; example: ExampleBenchmark; label: string }
  | { kind: 'saved'; benchmark: SavedBenchmark; asCopy: boolean; label: string }
  | { kind: 'scratch'; label: string };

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
  /**
   * Snapshot of the form as the customer last received it (blank, an example or
   * a saved benchmark). Comparing the current form against it is how loading
   * something new avoids silently discarding typed changes.
   */
  const [formBaseline, setFormBaseline] = useState<string>(() => blankFormSnapshot());
  const [pendingLoad, setPendingLoad] = useState<LoadRequest | null>(null);
  const [loadNotice, setLoadNotice] = useState<string | null>(null);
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
      const snapshot = buildSnapshot(name, description, definition);
      setCreatedBenchmark(created);
      setSavedSnapshot(snapshot);
      // The form now matches what was saved; later edits are what make the saved
      // benchmark stale (and hide the run panel).
      setFormBaseline(snapshot);
      setLoadNotice(null);
      // A result from an earlier run belongs to a different benchmark: never show
      // it under the benchmark that was just created.
      runMutation.reset();
      justCreatedRef.current = true;
      setSubmitState('success');
      // The saved list is a live view of the database.
      void queryClient.invalidateQueries({ queryKey: ['benchmarks'] });
    } catch (error) {
      const message =
        error instanceof ApiError
          ? error.message
          : 'Could not create the benchmark. Please check your connection and try again.';
      setSubmitMessage(
        error instanceof ApiError && error.status === 409
          ? `${message} Choose a different name to save your own copy.`
          : message,
      );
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

  /**
   * Drop the "this benchmark is saved and runnable" state. Every load path calls
   * this, so loading an example or another saved benchmark can never evaluate a
   * previously selected benchmark by mistake, and no earlier run result is shown
   * under a benchmark it does not belong to.
   */
  function resetRunIdentity() {
    setCreatedBenchmark(null);
    setSavedSnapshot(null);
    runMutation.reset();
  }

  /** Fill the guided form from a structurally valid definition. */
  function applyGuidedDefinition(definition: NormalizedDefinition): BenchmarkCaseInput[] {
    const nextCases = definition.cases.map((evaluationCase) =>
      makeCase(evaluationCase.prompt, evaluationCase.expected),
    );
    setCases(nextCases);
    setScoring(definition.scoring);
    setCostText(String(definition.cost_per_1k_tokens));
    return nextCases;
  }

  /** Definition errors are keyed by case index; the guided form keys cases by id. */
  function remapCaseErrors(errors: DefinitionErrors, nextCases: BenchmarkCaseInput[]): DefinitionErrors {
    const caseErrors: Record<string, CaseFieldErrors> = {};
    for (const [index, fieldErrors] of Object.entries(errors.caseErrors)) {
      const evaluationCase = nextCases[Number(index)];
      if (evaluationCase) {
        caseErrors[evaluationCase.id] = fieldErrors;
      }
    }
    return { ...errors, caseErrors };
  }

  function clearSubmitState() {
    setSubmitMessage(null);
    setSubmitState('idle');
    setModeNotice(null);
  }

  /** Load a shipped example. Nothing is saved, and nothing is evaluated. */
  function loadExample(example: ExampleBenchmark) {
    clearSubmitState();
    resetRunIdentity();
    setName(example.name);
    setDescription(example.description);

    const parsed = parseDefinitionForForm(example.definition);
    if (!parsed.definition) {
      // The shipped examples are covered by the API contract test. If one is ever
      // broken, fall back to the JSON editor rather than loading a partial form.
      const text = JSON.stringify(example.definition, null, 2);
      setJsonText(text);
      setMode('advanced');
      setErrors({
        ...emptyErrors(),
        json: parsed.error ?? 'This example cannot be shown in the guided form.',
      });
      setFormBaseline(snapshotFromJsonText(example.name, example.description, text));
      setLoadNotice(
        `Opened the example \u201c${example.name}\u201d in the JSON editor, because the guided form cannot represent it.`,
      );
      return;
    }

    const nextCases = applyGuidedDefinition(parsed.definition);
    setMode('guided');
    setErrors(emptyErrors());
    setFormBaseline(
      snapshotFromGuidedForm(
        example.name,
        example.description,
        nextCases,
        parsed.definition.scoring,
        String(parsed.definition.cost_per_1k_tokens),
      ),
    );
    setLoadNotice(
      `Loaded the example \u201c${example.name}\u201d. Change any question or expected answer, then create your own benchmark \u2014 nothing has been saved or evaluated yet.`,
    );
  }

  /**
   * Load a saved benchmark: either runnable as-is (evaluating the persisted
   * definition) or as a new, unsaved copy with a distinct name.
   */
  function loadSaved(benchmark: SavedBenchmark, asCopy: boolean) {
    clearSubmitState();
    resetRunIdentity();

    const label = displayBenchmarkName(benchmark.name);
    const name = asCopy ? copyName(benchmark.name) : benchmark.name;
    const description = benchmark.description ?? '';
    setName(name);
    setDescription(description);

    const checked = validateDefinitionObject(benchmark.definition);
    if (checked.definition) {
      applyGuidedDefinition(checked.definition);
      setMode('guided');
      setErrors(emptyErrors());
      const snapshot = buildSnapshot(name, description, checked.definition);
      setFormBaseline(snapshot);
      if (asCopy) {
        setLoadNotice(
          `Copied \u201c${label}\u201d into the editor as \u201c${name}\u201d. Edit it and create it to save the copy; the original stays unchanged.`,
        );
      } else {
        // Unchanged and saved: runnable. Editing any field flips the existing
        // "saved definition still applies" notice on and hides the run panel.
        setCreatedBenchmark(benchmark);
        setSavedSnapshot(snapshot);
        setLoadNotice(
          `Loaded the saved benchmark \u201c${label}\u201d. You can evaluate it again, or edit it to make a new copy.`,
        );
      }
      return;
    }

    const structural = parseDefinitionForForm(benchmark.definition);
    if (structural.definition) {
      const nextCases = applyGuidedDefinition(structural.definition);
      setMode('guided');
      setErrors(remapCaseErrors(checked.errors, nextCases));
      setFormBaseline(
        snapshotFromGuidedForm(
          name,
          description,
          nextCases,
          structural.definition.scoring,
          String(structural.definition.cost_per_1k_tokens),
        ),
      );
      setLoadNotice(
        `\u201c${label}\u201d was saved under older or different rules and is not valid now, so it cannot be evaluated. The problem is shown below: correct it, then create a corrected copy with a new name.`,
      );
      return;
    }

    const text = JSON.stringify(benchmark.definition, null, 2);
    setJsonText(text);
    setMode('advanced');
    setErrors({
      ...emptyErrors(),
      json: structural.error ?? 'The guided form cannot represent this saved definition.',
    });
    setFormBaseline(snapshotFromJsonText(name, description, text));
    setLoadNotice(
      `\u201c${label}\u201d cannot be shown in the guided form, so it is open in the JSON editor. It cannot be evaluated as it is: correct the definition, then create a corrected copy with a new name.`,
    );
  }

  /** Return the editor to an empty benchmark. */
  function loadScratch() {
    clearSubmitState();
    resetRunIdentity();
    setMode('guided');
    setName('');
    setDescription('');
    setCases([makeCase()]);
    setScoring('contains');
    setCostText('0');
    setJsonText('');
    setErrors(emptyErrors());
    setLoadNotice(null);
    setFormBaseline(blankFormSnapshot());
  }

  function applyLoad(request: LoadRequest) {
    switch (request.kind) {
      case 'example':
        loadExample(request.example);
        break;
      case 'saved':
        loadSaved(request.benchmark, request.asCopy);
        break;
      case 'scratch':
        loadScratch();
        break;
    }
  }

  /**
   * Load only when it cannot discard work: if the form differs from the content
   * the customer last received, ask first (see the inline confirmation below).
   */
  function requestLoad(request: LoadRequest) {
    if (currentSnapshot() === formBaseline) {
      applyLoad(request);
      return;
    }
    setPendingLoad(request);
  }

  function currentSnapshot(): string {
    return mode === 'guided'
      ? snapshotFromGuidedForm(name, description, cases, scoring, costText)
      : snapshotFromJsonText(name, description, jsonText);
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

      <ExamplePicker
        onSelect={(example) =>
          requestLoad({ kind: 'example', example, label: `the example \u201c${example.name}\u201d` })
        }
        onStartFromScratch={() => requestLoad({ kind: 'scratch', label: 'a blank benchmark' })}
      />

      <SavedBenchmarkPicker
        onLoad={(benchmark) =>
          requestLoad({
            kind: 'saved',
            benchmark,
            asCopy: false,
            label: `the saved benchmark \u201c${displayBenchmarkName(benchmark.name)}\u201d`,
          })
        }
        onCustomizeCopy={(benchmark) =>
          requestLoad({
            kind: 'saved',
            benchmark,
            asCopy: true,
            label: `a copy of \u201c${displayBenchmarkName(benchmark.name)}\u201d`,
          })
        }
      />

      {pendingLoad && (
        <div className="confirm-load" role="alert">
          <p>
            Opening {pendingLoad.label} will replace the changes you have not saved yet.
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                const request = pendingLoad;
                setPendingLoad(null);
                applyLoad(request);
              }}
            >
              Replace my changes
            </button>
            <button type="button" className="button" onClick={() => setPendingLoad(null)}>
              Keep my changes
            </button>
          </div>
        </div>
      )}

      {loadNotice && (
        <p className="load-notice" role="status">
          {loadNotice}
        </p>
      )}

      <h3>Your benchmark</h3>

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
