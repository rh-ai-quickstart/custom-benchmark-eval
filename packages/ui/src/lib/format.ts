/**
 * Customer-facing formatting helpers.
 *
 * Rules that matter for trustworthiness:
 * - `null`/`undefined` means "unavailable" and renders as `N/A` — never `0`.
 * - A genuine zero stays a visible zero.
 * - A small non-zero estimated cost must never be rounded down to `$0.00`.
 */

export const UNAVAILABLE = 'N/A';

/** Accuracy is stored as a 0..1 fraction; display it as a percentage. */
export function formatAccuracy(fraction: number): string {
  if (!Number.isFinite(fraction)) {
    return UNAVAILABLE;
  }
  const percent = Math.round(fraction * 1000) / 10;
  return `${percent}%`;
}

/** Elapsed evaluation time, in seconds. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return UNAVAILABLE;
  }
  if (seconds === 0) {
    return '0.00 s';
  }
  if (seconds < 0.01) {
    // Very short but non-zero: keep it visibly non-zero, in seconds, so a fast
    // evaluation never reads as "took no time". Below 1 ms use an explicit
    // less-than form rather than rounding down to 0.
    if (seconds < 0.001) {
      return '<0.001 s';
    }
    return `${Number(seconds.toFixed(3))} s`;
  }
  return `${seconds.toFixed(2)} s`;
}

/** Reported total token usage (integer), or N/A when unavailable. */
export function formatTokens(tokens: number | null | undefined): string {
  if (tokens === null || tokens === undefined || !Number.isFinite(tokens)) {
    return UNAVAILABLE;
  }
  return String(tokens);
}

function trimTrailingZeros(value: string, minDecimals: number): string {
  const [whole, fraction = ''] = value.split('.');
  let trimmed = fraction.replace(/0+$/, '');
  if (trimmed.length < minDecimals) {
    trimmed = fraction.slice(0, minDecimals).padEnd(minDecimals, '0');
  }
  return `${whole}.${trimmed}`;
}

/**
 * Estimated cost in USD. Genuine zero -> "$0.00"; unavailable -> "N/A";
 * small non-zero values keep enough precision to remain visibly non-zero.
 */
export function formatCost(cost: number | null | undefined): string {
  if (cost === null || cost === undefined || !Number.isFinite(cost)) {
    return UNAVAILABLE;
  }
  if (cost === 0) {
    return '$0.00';
  }
  for (const decimals of [4, 6, 8]) {
    const fixed = cost.toFixed(decimals);
    if (Number(fixed) !== 0) {
      return `$${trimTrailingZeros(fixed, 2)}`;
    }
  }
  return '<$0.00000001';
}

const EXPLICIT_ZONE = /([zZ]|[+-]\d{2}:?\d{2})$/;

/**
 * A benchmark name safe to show. Saved rows written before names were validated
 * can be blank; they are still readable, so label them instead of rendering an
 * empty button or heading.
 */
export function displayBenchmarkName(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  return trimmed === '' ? '(unnamed benchmark)' : trimmed;
}

/**
 * Human-readable "when" for a leaderboard row.
 *
 * The API may serialize offset-less ("naive") timestamps that are, in fact,
 * UTC. `new Date(...)` would read those as browser-local, shifting the clock by
 * the viewer's offset. We therefore append a `Z` only when the value has a time
 * component but no explicit zone — never doubling a zone on an already
 * offset-qualified timestamp. Unparseable values render as `N/A`.
 */
export function formatTimestamp(value: string | null | undefined): string {
  if (value === null || value === undefined) {
    return UNAVAILABLE;
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    return UNAVAILABLE;
  }
  const hasZone = EXPLICIT_ZONE.test(trimmed);
  const normalized = !hasZone && trimmed.includes('T') ? `${trimmed}Z` : trimmed;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) {
    return UNAVAILABLE;
  }
  return date.toLocaleString();
}
