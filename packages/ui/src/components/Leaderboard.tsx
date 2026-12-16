import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet, ApiError, type LeaderboardEntry } from '../api/client';
import { formatAccuracy, formatCost, formatDuration, formatTimestamp, formatTokens } from '../lib/format';

interface BenchmarkGroup {
  /** Stable grouping key: "legacy" or "id:<n>". */
  key: string;
  /** Immutable identity, or null for legacy rows that have no benchmark id. */
  id: number | null;
  name: string;
  count: number;
}

type SortKey = 'accuracy' | 'tokens' | 'cost' | 'time';
type SortDirection = 'asc' | 'desc';

function benchmarkGroupKey(entry: LeaderboardEntry): string {
  return entry.benchmark_id === null || entry.benchmark_id === undefined
    ? 'legacy'
    : `id:${entry.benchmark_id}`;
}

function benchmarkLabel(entry: LeaderboardEntry): string {
  if (entry.benchmark_id === null || entry.benchmark_id === undefined) {
    return `${entry.benchmark_name} (no benchmark ID)`;
  }
  return `${entry.benchmark_name} (benchmark ID ${entry.benchmark_id})`;
}

function numericValue(entry: LeaderboardEntry, key: SortKey): number | null {
  switch (key) {
    case 'accuracy':
      return entry.metrics.accuracy;
    case 'tokens':
      return entry.metrics.tokens;
    case 'cost':
      return entry.metrics.cost;
    case 'time':
      return entry.metrics.time;
  }
}

/**
 * Compare two entries by a numeric metric. Unavailable (null) values always
 * sort last regardless of direction, so a missing cost can never masquerade as
 * the cheapest (most favorable) result.
 */
function compareByMetric(
  a: LeaderboardEntry,
  b: LeaderboardEntry,
  key: SortKey,
  direction: SortDirection,
): number {
  const aValue = numericValue(a, key);
  const bValue = numericValue(b, key);
  if (aValue === null && bValue === null) return 0;
  if (aValue === null) return 1;
  if (bValue === null) return -1;
  const delta = aValue - bValue;
  return direction === 'asc' ? delta : -delta;
}

export default function Leaderboard() {
  const { data, isLoading, isError, error } = useQuery<LeaderboardEntry[], Error>({
    queryKey: ['leaderboard'],
    queryFn: () => apiGet<LeaderboardEntry[]>('/leaderboard'),
  });

  const [selectedKey, setSelectedKey] = useState<string>('all');
  // The API returns accuracy-descending; reflect that as the initial sort state
  // so the visible ordering and aria-sort agree from the first render.
  const [sortKey, setSortKey] = useState<SortKey>('accuracy');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  const rows = useMemo(() => data ?? [], [data]);

  const groups = useMemo<BenchmarkGroup[]>(() => {
    const byKey = new Map<string, BenchmarkGroup>();
    for (const entry of rows) {
      const key = benchmarkGroupKey(entry);
      const existing = byKey.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        byKey.set(key, {
          key,
          id: entry.benchmark_id ?? null,
          name: entry.benchmark_name,
          count: 1,
        });
      }
    }
    return [...byKey.values()];
  }, [rows]);

  const visibleRows = useMemo(() => {
    const filtered =
      selectedKey === 'all' ? rows : rows.filter((entry) => benchmarkGroupKey(entry) === selectedKey);
    return [...filtered].sort((a, b) => compareByMetric(a, b, sortKey, sortDirection));
  }, [rows, selectedKey, sortKey, sortDirection]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDirection((previous) => (previous === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDirection('desc');
    }
  }

  function ariaSort(key: SortKey): 'ascending' | 'descending' | 'none' {
    if (sortKey !== key) return 'none';
    return sortDirection === 'asc' ? 'ascending' : 'descending';
  }

  const distinctIdentities = new Set(visibleRows.map((entry) => benchmarkGroupKey(entry)));
  const hasLegacyRows = visibleRows.some(
    (entry) => entry.benchmark_id === null || entry.benchmark_id === undefined,
  );
  const hasUnavailableAccounting = visibleRows.some(
    (entry) => entry.metrics.tokens === null || entry.metrics.cost === null,
  );

  return (
    <section aria-labelledby="leaderboard-heading" className="leaderboard">
      <h2 id="leaderboard-heading">Leaderboard</h2>
      <p className="section-intro">
        Results from completed evaluations. Compare models against the same benchmark identity for a
        fair comparison.
      </p>

      {isLoading && <p role="status">Loading leaderboard…</p>}

      {isError && (
        <p className="submit-error" role="alert">
          {error instanceof ApiError
            ? error.message
            : 'Could not load the leaderboard. Please check your connection and try again.'}
        </p>
      )}

      {!isLoading && !isError && rows.length === 0 && (
        <p role="status" className="empty-hint">
          No runs yet — author and run a benchmark to populate the leaderboard.
        </p>
      )}

      {!isLoading && !isError && rows.length > 0 && (
        <>
          <div className="field leaderboard-filter">
            <label htmlFor="benchmark-filter">Show results for</label>
            <select
              id="benchmark-filter"
              value={selectedKey}
              onChange={(event) => setSelectedKey(event.target.value)}
            >
              <option value="all">All benchmarks</option>
              {groups.map((group) => {
                const label =
                  group.id === null
                    ? `Legacy results — no benchmark ID (${group.count})`
                    : `${group.name} — benchmark ID ${group.id} (${group.count})`;
                return (
                  <option key={group.key} value={group.key}>
                    {label}
                  </option>
                );
              })}
            </select>
          </div>

          {distinctIdentities.size > 1 && (
            <p className="compare-note" role="note">
              These rows span more than one benchmark identity. Accuracy is only directly comparable
              within the same benchmark; benchmarks that share a display name but have different
              IDs are not the same benchmark.
            </p>
          )}

          {hasLegacyRows && (
            <p className="compare-note" role="note">
              Some results have no benchmark ID (legacy runs). They are shown separately and are not
              treated as the same benchmark as newer results, even if the names match.
            </p>
          )}

          {hasUnavailableAccounting && (
            <p className="compare-note" role="note">
              Some rows show N/A for tokens or cost because accounting was unavailable. Unavailable
              is not zero and is not treated as more favorable when sorting.
            </p>
          )}

          <p className="compare-note" role="note">
            Estimated cost depends on the price per 1,000 tokens configured for each benchmark, so
            costs may not be directly comparable between different benchmarks. Compare accuracy and
            cost as separate trade-offs rather than a single combined score.
          </p>

          <div
            className="table-wrapper"
            role="region"
            aria-label="Model results table (scroll horizontally)"
            tabIndex={0}
          >
            <table>
              <caption className="sr-only">Model results by benchmark</caption>
              <thead>
                <tr>
                  <th scope="col">Model</th>
                  <th scope="col">Benchmark</th>
                  <th scope="col" aria-sort={ariaSort('accuracy')}>
                    <button type="button" className="sort-button" onClick={() => toggleSort('accuracy')}>
                      Accuracy
                    </button>
                  </th>
                  <th scope="col" aria-sort={ariaSort('tokens')}>
                    <button type="button" className="sort-button" onClick={() => toggleSort('tokens')}>
                      Tokens
                    </button>
                  </th>
                  <th scope="col" aria-sort={ariaSort('cost')}>
                    <button type="button" className="sort-button" onClick={() => toggleSort('cost')}>
                      Estimated cost (USD)
                    </button>
                  </th>
                  <th scope="col" aria-sort={ariaSort('time')}>
                    <button type="button" className="sort-button" onClick={() => toggleSort('time')}>
                      Duration
                    </button>
                  </th>
                  <th scope="col">When</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((entry, index) => (
                  <tr key={`${entry.model_name}-${benchmarkGroupKey(entry)}-${entry.timestamp}-${index}`}>
                    <td>{entry.model_name}</td>
                    <td>{benchmarkLabel(entry)}</td>
                    <td>{formatAccuracy(entry.metrics.accuracy)}</td>
                    <td>{formatTokens(entry.metrics.tokens)}</td>
                    <td>{formatCost(entry.metrics.cost)}</td>
                    <td>{formatDuration(entry.metrics.time)}</td>
                    <td>{formatTimestamp(entry.timestamp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
