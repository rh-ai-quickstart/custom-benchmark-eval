/**
 * The three example benchmarks offered on first visit.
 *
 * The JSON files under `examples/` are the single source of truth for these
 * examples: this module imports them, `packages/api/tests/test_examples.py`
 * POSTs them through the real API, and the documentation points customers at
 * the same files. There is deliberately no second copy to drift.
 *
 * They are synthetic, non-sensitive and small — a customer is expected to load
 * one, edit a question and save their own copy. Nothing here is persisted or
 * executed until the customer asks for it.
 */
import type { BenchmarkDefinition } from '../api/client';

import administrativeExtraction from '../../../../examples/administrative-information-extraction.json';
import administrativeClassification from '../../../../examples/administrative-request-classification.json';
import publicServiceComprehension from '../../../../examples/public-service-information-comprehension.json';

export interface ExampleBenchmark {
  /** Stable identifier for React keys and tests; never shown as the name. */
  key: string;
  /** The customer-facing benchmark name. */
  name: string;
  /** What the example measures, in plain language. */
  description: string;
  /** The definition as stored in the JSON file (validated by the API tests). */
  definition: BenchmarkDefinition;
}

interface ExampleSource {
  name: string;
  description: string;
  definition: BenchmarkDefinition;
}

function toExample(key: string, source: ExampleSource): ExampleBenchmark {
  return {
    key,
    name: source.name,
    description: source.description,
    definition: source.definition,
  };
}

/**
 * Shipped in a deliberate order: classification (exact scoring) first, then the
 * two `contains` examples, so a customer meets both scoring methods quickly.
 */
export const EXAMPLES: readonly ExampleBenchmark[] = [
  toExample('administrative-request-classification', administrativeClassification),
  toExample('public-service-information-comprehension', publicServiceComprehension),
  toExample('administrative-information-extraction', administrativeExtraction),
];
