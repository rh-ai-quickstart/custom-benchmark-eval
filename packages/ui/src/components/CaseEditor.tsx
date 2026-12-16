import type { BenchmarkCaseInput, CaseFieldErrors } from '../lib/validation';

interface CaseEditorProps {
  cases: BenchmarkCaseInput[];
  caseErrors: Record<string, CaseFieldErrors>;
  listError?: string;
  onChange: (id: string, field: 'prompt' | 'expected', value: string) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
}

export default function CaseEditor({
  cases,
  caseErrors,
  listError,
  onChange,
  onAdd,
  onRemove,
}: CaseEditorProps) {
  return (
    <fieldset className="case-editor">
      <legend>Evaluation cases</legend>
      <p className="field-help" id="cases-help">
        Each case is one question the model must answer, paired with the expected answer used to score it.
      </p>
      {listError && (
        <p className="field-error" role="alert">
          {listError}
        </p>
      )}

      {cases.length === 0 && !listError && (
        <p className="empty-hint" role="status">
          No cases yet. Use “Add evaluation case” to add one.
        </p>
      )}

      <ol className="case-list">
        {cases.map((evaluationCase, index) => {
          const caseNumber = index + 1;
          const errors = caseErrors[evaluationCase.id] ?? {};
          const promptId = `${evaluationCase.id}-prompt`;
          const expectedId = `${evaluationCase.id}-expected`;
          return (
            <li key={evaluationCase.id} className="case-item">
              <div className="case-item-header">
                <h3 className="case-title">Case {caseNumber}</h3>
                <button
                  type="button"
                  className="button button-secondary"
                  aria-label={`Remove case ${caseNumber}`}
                  onClick={() => onRemove(evaluationCase.id)}
                >
                  Remove
                </button>
              </div>

              <label htmlFor={promptId}>Question or instruction</label>
              <textarea
                id={promptId}
                name={promptId}
                rows={2}
                value={evaluationCase.prompt}
                aria-invalid={errors.prompt ? true : undefined}
                aria-describedby={errors.prompt ? `cases-help ${promptId}-error` : 'cases-help'}
                onChange={(event) => onChange(evaluationCase.id, 'prompt', event.target.value)}
              />
              {errors.prompt && (
                <p className="field-error" id={`${promptId}-error`} role="alert">
                  {errors.prompt}
                </p>
              )}

              <label htmlFor={expectedId}>Expected answer</label>
              <textarea
                id={expectedId}
                name={expectedId}
                rows={2}
                value={evaluationCase.expected}
                aria-invalid={errors.expected ? true : undefined}
                aria-describedby={errors.expected ? `cases-help ${expectedId}-error` : 'cases-help'}
                onChange={(event) => onChange(evaluationCase.id, 'expected', event.target.value)}
              />
              {errors.expected && (
                <p className="field-error" id={`${expectedId}-error`} role="alert">
                  {errors.expected}
                </p>
              )}
            </li>
          );
        })}
      </ol>

      <button type="button" className="button button-secondary" onClick={onAdd}>
        Add evaluation case
      </button>
    </fieldset>
  );
}
