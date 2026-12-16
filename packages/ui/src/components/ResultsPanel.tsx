import type { EvalRunStatus } from '../api/client';
import { formatAccuracy, formatCost, formatDuration, formatTokens } from '../lib/format';

interface ResultsPanelProps {
  /** The evaluation result returned by the API. */
  result: EvalRunStatus;
}

/**
 * Present a single evaluation result in customer-friendly terms.
 *
 * Trust rules (preserved from PR2):
 * - A failed or in-flight run is never shown as a successful result.
 * - Unavailable tokens/cost render as N/A and are explained — never as 0.
 * - Genuine zero values stay visible as zero.
 * - Estimated cost is described as an estimate, not an invoice.
 */
export default function ResultsPanel({ result }: ResultsPanelProps) {
  const benchmarkName = result.benchmark_name || 'Unknown benchmark';
  // Show the immutable identifier when the backend provides it, so a result is
  // never attributable to a merely same-named-but-different benchmark.
  const benchmarkLabel =
    result.benchmark_id != null ? `${benchmarkName} (benchmark ID ${result.benchmark_id})` : benchmarkName;

  if (result.status === 'failed') {
    return (
      <section className="results results-failed" aria-labelledby="result-heading">
        <h3 id="result-heading">Evaluation result</h3>
        <p className="status-badge status-failed" role="alert">
          <strong>Evaluation failed.</strong> This run did not produce a trustworthy result, so no
          accuracy or leaderboard entry is shown.
        </p>
        <dl className="result-meta">
          <dt>Benchmark</dt>
          <dd>{benchmarkLabel}</dd>
          <dt>Model</dt>
          <dd>{result.model_name}</dd>
        </dl>
      </section>
    );
  }

  if (result.status === 'pending' || result.status === 'running') {
    return (
      <section className="results" aria-labelledby="result-heading">
        <h3 id="result-heading">Evaluation result</h3>
        <p className="status-badge" role="status">
          Evaluation is {result.status === 'pending' ? 'queued' : 'running'}. Results will appear
          when it completes.
        </p>
      </section>
    );
  }

  const metrics = result.metrics;
  if (!metrics) {
    return (
      <section className="results results-failed" aria-labelledby="result-heading">
        <h3 id="result-heading">Evaluation result</h3>
        <p className="status-badge status-failed" role="alert">
          <strong>No metrics returned.</strong> This run completed without usable measurements, so
          it is not shown as a successful result.
        </p>
      </section>
    );
  }

  const accountingUnavailable = metrics.tokens === null || metrics.cost === null;

  return (
    <section className="results results-succeeded" aria-labelledby="result-heading">
      <h3 id="result-heading">Evaluation result</h3>
      <p className="status-badge status-succeeded" role="status">
        <strong>Evaluation succeeded.</strong>
      </p>

      <dl className="result-meta">
        <dt>Benchmark</dt>
        <dd>{benchmarkLabel}</dd>
        <dt>Model</dt>
        <dd>{result.model_name}</dd>
      </dl>

      <dl className="metrics">
        <dt>Accuracy</dt>
        <dd>
          <span className="metric-value">{formatAccuracy(metrics.accuracy)}</span>
          <span className="metric-help">
            Share of evaluation cases classified as correct under the selected scoring method.
          </span>
        </dd>

        <dt>Duration</dt>
        <dd>
          <span className="metric-value">{formatDuration(metrics.time)}</span>
          <span className="metric-help">Elapsed time for the evaluation.</span>
        </dd>

        <dt>Tokens</dt>
        <dd>
          <span className="metric-value">{formatTokens(metrics.tokens)}</span>
          <span className="metric-help">
            Total token usage reported by the model across all cases.
          </span>
        </dd>

        <dt>Estimated cost</dt>
        <dd>
          <span className="metric-value">{formatCost(metrics.cost)}</span>
          <span className="metric-help">
            Estimated in US dollars from reported tokens × price per 1,000 tokens. This is an
            estimate, not a provider invoice.
          </span>
        </dd>
      </dl>

      {accountingUnavailable && (
        <p className="accounting-note" role="note">
          Token and cost accounting is shown as <abbr title="not available">N/A</abbr> because the
          model endpoint did not return reliable usage data, or the measurement could not be
          represented. Unavailable is not the same as zero — do not read this as a free result.
          Accuracy and duration remain valid.
        </p>
      )}
    </section>
  );
}
