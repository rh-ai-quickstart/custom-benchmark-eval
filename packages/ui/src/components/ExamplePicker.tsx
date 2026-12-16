import { EXAMPLES, type ExampleBenchmark } from '../lib/examples';

interface ExamplePickerProps {
  /** Load the selected example into the editor (guarded by the caller). */
  onSelect: (example: ExampleBenchmark) => void;
  /** Clear the editor back to an empty benchmark (guarded by the caller). */
  onStartFromScratch: () => void;
}

/**
 * The first thing a new customer sees: three small, synthetic benchmarks.
 *
 * Selecting one only fills the editor — nothing is saved, evaluated or sent to
 * the API until the customer creates the benchmark themselves. The examples are
 * imported from `examples/*.json`, so this list cannot drift from the files the
 * documentation and the API tests use.
 */
export default function ExamplePicker({ onSelect, onStartFromScratch }: ExamplePickerProps) {
  return (
    <section className="onboarding" aria-labelledby="examples-heading">
      <h3 id="examples-heading">Start from an example</h3>
      <p className="field-help">
        Each example is a small set of questions with expected answers, using made-up information.
        Open one to see how a benchmark works, then change the questions to match your own work.
      </p>
      <ul className="picker-list">
        {EXAMPLES.map((example) => (
          <li key={example.key} className="picker-card">
            <div className="picker-card-text">
              <h4>{example.name}</h4>
              <p>{example.description}</p>
            </div>
            <button
              type="button"
              className="button button-secondary"
              aria-label={`Load example: ${example.name}`}
              onClick={() => onSelect(example)}
            >
              Open this example
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="button button-link" onClick={onStartFromScratch}>
        Start from scratch instead
      </button>
    </section>
  );
}
