/**
 * Front-end mirror of the authoritative PR2 benchmark contract.
 *
 * This is a usability layer only: the API remains the authority. Rules here
 * intentionally match `custom_benchmark_eval_api.benchmark_spec` (cases >= 1,
 * non-blank prompt/expected, scoring in {exact, contains}, finite price >= 0,
 * and no unknown/misspelled fields).
 */

export type ScoringMethod = 'exact' | 'contains';

export interface BenchmarkCaseInput {
  id: string;
  prompt: string;
  expected: string;
}

export interface NormalizedDefinition {
  cases: { prompt: string; expected: string }[];
  scoring: ScoringMethod;
  cost_per_1k_tokens: number;
}

export interface CaseFieldErrors {
  prompt?: string;
  expected?: string;
}

export interface DefinitionErrors {
  name?: string;
  cases?: string;
  caseErrors: Record<string, CaseFieldErrors>;
  scoring?: string;
  cost?: string;
  json?: string;
}

const ALLOWED_DEFINITION_KEYS = ['cases', 'scoring', 'cost_per_1k_tokens'];
const ALLOWED_CASE_KEYS = ['prompt', 'expected'];

export function emptyErrors(): DefinitionErrors {
  return { caseErrors: {} };
}

export function hasErrors(errors: DefinitionErrors): boolean {
  return Boolean(
    errors.name ||
      errors.cases ||
      errors.scoring ||
      errors.cost ||
      errors.json ||
      Object.keys(errors.caseErrors).length > 0,
  );
}

/** Parse the price input. Returns the number, or a customer-facing message. */
export function parsePrice(text: string): number | string {
  const trimmed = text.trim();
  if (trimmed === '') {
    return 0;
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) {
    return 'Enter a plain number such as 0 or 0.5.';
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    return 'Price must be a finite number.';
  }
  if (value < 0) {
    return 'Price cannot be negative.';
  }
  return value;
}

function isScoringMethod(value: unknown): value is ScoringMethod {
  return value === 'exact' || value === 'contains';
}

/** Validate the guided form and build the definition to submit. */
export function validateFormInput(input: {
  name: string;
  cases: BenchmarkCaseInput[];
  scoring: ScoringMethod;
  costText: string;
}): { errors: DefinitionErrors; definition?: NormalizedDefinition } {
  const errors = emptyErrors();

  if (input.name.trim() === '') {
    errors.name = 'Enter a benchmark name.';
  }

  if (input.cases.length === 0) {
    errors.cases = 'Add at least one evaluation case.';
  }

  for (const evaluationCase of input.cases) {
    const caseErrors: CaseFieldErrors = {};
    if (evaluationCase.prompt.trim() === '') {
      caseErrors.prompt = 'Enter a question or instruction.';
    }
    if (evaluationCase.expected.trim() === '') {
      caseErrors.expected = 'Enter the expected answer.';
    }
    if (caseErrors.prompt || caseErrors.expected) {
      errors.caseErrors[evaluationCase.id] = caseErrors;
    }
  }

  if (!isScoringMethod(input.scoring)) {
    errors.scoring = 'Choose a scoring method.';
  }

  const price = parsePrice(input.costText);
  if (typeof price === 'string') {
    errors.cost = price;
  }

  if (hasErrors(errors) || typeof price === 'string') {
    return { errors };
  }

  return {
    errors,
    definition: {
      cases: input.cases.map((evaluationCase) => ({
        prompt: evaluationCase.prompt,
        expected: evaluationCase.expected,
      })),
      scoring: input.scoring,
      cost_per_1k_tokens: price,
    },
  };
}

/**
 * Validate a parsed JSON definition object (advanced mode). Rejects unknown or
 * misspelled fields rather than silently dropping them.
 */
export function validateDefinitionObject(value: unknown): {
  errors: DefinitionErrors;
  definition?: NormalizedDefinition;
} {
  const errors = emptyErrors();

  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.json = 'The definition must be a JSON object with cases, scoring and cost_per_1k_tokens.';
    return { errors };
  }

  const record = value as Record<string, unknown>;
  const unknownKeys = Object.keys(record).filter((key) => !ALLOWED_DEFINITION_KEYS.includes(key));
  if (unknownKeys.length > 0) {
    errors.json = `Unsupported field(s): ${unknownKeys.join(', ')}. The guided form supports only ${ALLOWED_DEFINITION_KEYS.join(', ')}.`;
    return { errors };
  }

  const rawCases = record.cases;
  if (!Array.isArray(rawCases)) {
    errors.cases = 'Evaluation cases must be a list.';
  } else if (rawCases.length === 0) {
    errors.cases = 'Add at least one evaluation case.';
  }

  const cases: { prompt: string; expected: string }[] = [];
  if (Array.isArray(rawCases)) {
    rawCases.forEach((rawCase, index) => {
      if (typeof rawCase !== 'object' || rawCase === null || Array.isArray(rawCase)) {
        errors.caseErrors[String(index)] = { prompt: 'Each case must be an object with prompt and expected.' };
        return;
      }
      const caseRecord = rawCase as Record<string, unknown>;
      const extra = Object.keys(caseRecord).filter((key) => !ALLOWED_CASE_KEYS.includes(key));
      if (extra.length > 0) {
        errors.caseErrors[String(index)] = {
          prompt: `Unsupported field(s) in case ${index + 1}: ${extra.join(', ')}.`,
        };
        return;
      }
      const prompt = typeof caseRecord.prompt === 'string' ? caseRecord.prompt : '';
      const expected = typeof caseRecord.expected === 'string' ? caseRecord.expected : '';
      const caseErrors: CaseFieldErrors = {};
      if (prompt.trim() === '') {
        caseErrors.prompt = 'Enter a question or instruction.';
      }
      if (expected.trim() === '') {
        caseErrors.expected = 'Enter the expected answer.';
      }
      if (caseErrors.prompt || caseErrors.expected) {
        errors.caseErrors[String(index)] = caseErrors;
      }
      cases.push({ prompt, expected });
    });
  }

  let scoring: ScoringMethod = 'contains';
  if (record.scoring !== undefined) {
    if (isScoringMethod(record.scoring)) {
      scoring = record.scoring;
    } else {
      errors.scoring = "Scoring method must be 'exact' or 'contains'.";
    }
  }

  let cost = 0;
  if (record.cost_per_1k_tokens !== undefined) {
    const rawCost = record.cost_per_1k_tokens;
    if (typeof rawCost !== 'number' || Number.isNaN(rawCost) || !Number.isFinite(rawCost)) {
      errors.cost = 'Price per 1,000 tokens must be a finite number.';
    } else if (rawCost < 0) {
      errors.cost = 'Price cannot be negative.';
    } else {
      cost = rawCost;
    }
  }

  if (hasErrors(errors)) {
    return { errors };
  }

  return {
    errors,
    definition: { cases, scoring, cost_per_1k_tokens: cost },
  };
}

/** Serialize a normalized definition for the advanced JSON editor. */
export function serializeDefinition(definition: NormalizedDefinition): string {
  return JSON.stringify(definition, null, 2);
}

/**
 * Structural parse used when switching from JSON to the guided form.
 *
 * Unlike `validateDefinitionObject`, this preserves *content* (blank prompts
 * are allowed) so nothing is silently discarded on the way back to the form;
 * it still rejects unsupported keys and wrong types, because the guided form
 * cannot represent them and the API would reject them anyway.
 */
export function parseDefinitionForForm(value: unknown): {
  definition?: NormalizedDefinition;
  error?: string;
} {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { error: 'The definition must be a JSON object with cases, scoring and cost_per_1k_tokens.' };
  }
  const record = value as Record<string, unknown>;
  const unknownKeys = Object.keys(record).filter((key) => !ALLOWED_DEFINITION_KEYS.includes(key));
  if (unknownKeys.length > 0) {
    return {
      error: `Unsupported field(s): ${unknownKeys.join(', ')}. The guided form cannot represent these; remove them or keep editing as JSON.`,
    };
  }
  if (!Array.isArray(record.cases)) {
    return { error: 'Evaluation cases must be a list.' };
  }
  const cases: { prompt: string; expected: string }[] = [];
  for (const rawCase of record.cases) {
    if (typeof rawCase !== 'object' || rawCase === null || Array.isArray(rawCase)) {
      return { error: 'Each case must be an object with prompt and expected.' };
    }
    const caseRecord = rawCase as Record<string, unknown>;
    const extra = Object.keys(caseRecord).filter((key) => !ALLOWED_CASE_KEYS.includes(key));
    if (extra.length > 0) {
      return { error: `Unsupported field(s) in a case: ${extra.join(', ')}.` };
    }
    if (typeof caseRecord.prompt !== 'string' || typeof caseRecord.expected !== 'string') {
      return { error: 'Each case needs string prompt and expected fields.' };
    }
    cases.push({ prompt: caseRecord.prompt, expected: caseRecord.expected });
  }
  let scoring: ScoringMethod = 'contains';
  if (record.scoring !== undefined) {
    if (!isScoringMethod(record.scoring)) {
      return { error: "Scoring method must be 'exact' or 'contains'." };
    }
    scoring = record.scoring;
  }
  let cost = 0;
  if (record.cost_per_1k_tokens !== undefined) {
    const rawCost = record.cost_per_1k_tokens;
    if (typeof rawCost !== 'number' || !Number.isFinite(rawCost) || rawCost < 0) {
      return { error: 'Price per 1,000 tokens must be a finite number that is 0 or greater.' };
    }
    cost = rawCost;
  }
  return { definition: { cases, scoring, cost_per_1k_tokens: cost } };
}
