import { useQuery } from '@tanstack/react-query';
import { apiGet, ApiError, type SavedBenchmark } from '../api/client';
import { displayBenchmarkName } from '../lib/format';
import { validateDefinitionObject } from '../lib/validation';

interface SavedBenchmarkPickerProps {
  /** Load the saved benchmark as-is, ready to evaluate again. */
  onLoad: (benchmark: SavedBenchmark) => void;
  /** Load the saved benchmark into the editor as a new, unsaved copy. */
  onCustomizeCopy: (benchmark: SavedBenchmark) => void;
}

/** One plain-language line describing what the customer would be running. */
function describeDefinition(definition: unknown): string {
  const { definition: normalized, errors } = validateDefinitionObject(definition);
  if (!normalized) {
    const reason = errors.json ?? errors.cases ?? errors.scoring ?? errors.cost;
    return reason
      ? `This saved definition is not valid by the current rules: ${reason}`
      : 'This saved definition is not valid by the current rules.';
  }
  const count = normalized.cases.length;
  const questions = `${count} ${count === 1 ? 'question' : 'questions'}`;
  const scoring = normalized.scoring === 'exact' ? 'exact-match scoring' : 'contains scoring';
  return `${questions}, ${scoring}`;
}

/**
 * The smallest useful "come back later" surface: list saved benchmarks, load one
 * to evaluate it again, or copy one to customize.
 *
 * It reuses the existing listing endpoint (no new API) and never mutates a saved
 * benchmark: everything happens in the editor, which is why editing a loaded
 * benchmark shows the existing "saved definition still applies" notice.
 */
export default function SavedBenchmarkPicker({ onLoad, onCustomizeCopy }: SavedBenchmarkPickerProps) {
  const savedQuery = useQuery<SavedBenchmark[], Error>({
    queryKey: ['benchmarks'],
    queryFn: () => apiGet<SavedBenchmark[]>('/benchmarks'),
  });

  return (
    <section className="onboarding" aria-labelledby="saved-heading">
      <h3 id="saved-heading">Or open a saved benchmark</h3>
      <p className="field-help">
        Saved benchmarks stay available after a page reload. Open one to evaluate the same questions
        again, or copy it to make changes without touching the original.
      </p>

      {savedQuery.isPending && (
        <p className="field-help" role="status">
          Loading saved benchmarks…
        </p>
      )}

      {savedQuery.isError && (
        <div className="field-error" role="alert">
          <p>
            {savedQuery.error instanceof ApiError
              ? `Saved benchmarks could not be loaded: ${savedQuery.error.message}`
              : 'Saved benchmarks could not be loaded. Check your connection and try again.'}
          </p>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => void savedQuery.refetch()}
          >
            Try again
          </button>
        </div>
      )}

      {savedQuery.isSuccess && savedQuery.data.length === 0 && (
        <p className="empty-hint">
          No benchmark has been saved yet. Start from an example above to create the first one.
        </p>
      )}

      {savedQuery.isSuccess && savedQuery.data.length > 0 && (
        <ul className="picker-list">
          {savedQuery.data.map((benchmark) => {
            const name = displayBenchmarkName(benchmark.name);
            return (
              <li key={benchmark.id} className="picker-card">
                <div className="picker-card-text">
                  <h4>{name}</h4>
                  {benchmark.description && <p>{benchmark.description}</p>}
                  <p className="picker-meta">{describeDefinition(benchmark.definition)}</p>
                </div>
                <div className="picker-actions">
                  <button
                    type="button"
                    className="button button-secondary"
                    aria-label={`Load saved benchmark: ${name}`}
                    onClick={() => onLoad(benchmark)}
                  >
                    Load to evaluate
                  </button>
                  <button
                    type="button"
                    className="button button-secondary"
                    aria-label={`Customize a copy of: ${name}`}
                    onClick={() => onCustomizeCopy(benchmark)}
                  >
                    Customize a copy
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
