import { describe, it, expect } from 'vitest';
import { EXAMPLES } from './examples';
import { validateDefinitionObject } from './validation';

/**
 * These assertions mirror `packages/api/tests/test_examples.py`. They are not a
 * second contract: they check that the UI receives the same files the API test
 * POSTs, so a customer can never be offered an example the backend would reject.
 */
describe('shipped example benchmarks', () => {
  it('offers exactly the three promised examples', () => {
    expect(EXAMPLES).toHaveLength(3);
    expect(EXAMPLES.map((example) => example.key)).toEqual([
      'administrative-request-classification',
      'public-service-information-comprehension',
      'administrative-information-extraction',
    ]);
  });

  it('names each example readably and explains what it measures', () => {
    const names = EXAMPLES.map((example) => example.name);
    expect(new Set(names).size).toBe(3);
    for (const example of EXAMPLES) {
      expect(example.name.trim()).toBe(example.name);
      // A title a customer can read, not a slug.
      expect(example.name).not.toBe(example.name.toLowerCase().replaceAll(' ', '-'));
      expect(example.description.length).toBeGreaterThan(40);
    }
  });

  it('passes the mirrored benchmark contract for every example', () => {
    for (const example of EXAMPLES) {
      const { errors, definition } = validateDefinitionObject(example.definition);
      expect(errors.json).toBeUndefined();
      expect(definition).toBeDefined();
      if (!definition) {
        continue;
      }
      expect(definition.scoring === 'exact' || definition.scoring === 'contains').toBe(true);
      expect(definition.cases.length).toBeGreaterThanOrEqual(3);
      expect(definition.cases.length).toBeLessThanOrEqual(7);
      for (const evaluationCase of definition.cases) {
        expect(evaluationCase.prompt.trim()).not.toBe('');
        expect(evaluationCase.expected.trim()).not.toBe('');
      }
      expect(definition.cost_per_1k_tokens).toBeGreaterThanOrEqual(0);
    }
  });

  it('demonstrates both scoring methods', () => {
    const scorings = EXAMPLES.map((example) => {
      const { definition } = validateDefinitionObject(example.definition);
      return definition?.scoring;
    });
    expect(new Set(scorings)).toEqual(new Set(['exact', 'contains']));
  });

  it('keeps every example independent so editing one cannot change another', () => {
    const definitions = EXAMPLES.map((example) => example.definition);
    expect(new Set(definitions).size).toBe(definitions.length);

    const caseLists = definitions.map((definition) => {
      const { definition: normalized } = validateDefinitionObject(definition);
      return normalized?.cases;
    });
    expect(new Set(caseLists).size).toBe(caseLists.length);
  });
});
