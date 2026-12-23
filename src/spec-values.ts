import { issueError, type LocalIssue, type UsageError } from './shared/errors.js';
import { splitList } from './shared/options.js';
import { uniqueSuggestion } from './shared/suggest.js';
import type { ManifestBodyField, ManifestParam } from './spec-manifest.js';

/**
 * The spec's constraints on one flag value, checked before a request: allowed values, whole and decimal numbers, their
 * range, real calendar days. A refusal names the flag, what it accepts and, for a one-letter typo, the value meant.
 */

/** `2026-02-30` is no day; a timestamp prefix or a normalized impossible day is not accepted either. */
export function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(day.valueOf()) && day.toISOString().slice(0, 10) === value;
}

/** A day, or a day with a time the API reads; the exact timestamp form stays the API's to refuse. */
const isTimestamp = (value: string): boolean =>
  isCalendarDay(value.slice(0, 10)) && (value.length === 10 || /^[Tt ]\d{2}:\d{2}/u.test(value.slice(10)));

/** The values of a comma-list pattern (`^(a|b)(,(a|b))*$`): the spec writes a list of names that way. */
export function listChoices(pattern: string | undefined): string[] | undefined {
  const match = /^\^\(([\w|.-]+)\)\(,\(([\w|.-]+)\)\)\*\$$/u.exec(pattern ?? '');
  return match?.[1] !== undefined && match[1] === match[2] ? match[1].split('|') : undefined;
}

type Constrained = Pick<ManifestParam, 'flag' | 'enum' | 'format' | 'minimum' | 'maximum' | 'pattern'> & {
  type: ManifestParam['type'] | ManifestBodyField['type'];
  items?: ManifestParam['items'];
};

const rangeWords = ({ minimum, maximum }: Constrained): string => {
  if (minimum !== undefined && maximum !== undefined) return ` from ${minimum} to ${maximum}`;
  if (minimum !== undefined) return ` of at least ${minimum}`;
  return maximum === undefined ? '' : ` of at most ${maximum}`;
};

/** What a flag accepts, in words: the error message and the `--help` note say the same. */
export function expectation(field: Constrained): string {
  const choices = field.enum ?? listChoices(field.pattern);
  if (field.type === 'array') return `a comma-separated list${choices ? ` of ${choices.join(', ')}` : ''}`;
  if (field.enum) return `one of ${field.enum.join(', ')}`;
  if (choices) return `one or more of ${choices.join(', ')}, comma-separated`;
  if (field.type === 'integer') return `an integer${rangeWords(field)}`;
  if (field.type === 'number') return `a number${rangeWords(field)}`;
  if (field.format === 'date') return 'a calendar day (YYYY-MM-DD)';
  if (field.format === 'date-time') return 'a day (YYYY-MM-DD) or a timestamp (2026-01-31T14:30:00Z)';
  if (field.pattern) return `a value matching ${field.pattern}`;
  return 'a value';
}

const expectedOf = (field: Constrained): Record<string, unknown> => {
  const choices = field.enum ?? listChoices(field.pattern);
  return {
    ...(choices ? { enum: choices } : {}),
    ...(field.type === 'integer' || field.type === 'number' ? { type: field.type } : {}),
    ...(field.format ? { format: field.format } : {}),
    ...(field.minimum !== undefined ? { minimum: field.minimum } : {}),
    ...(field.maximum !== undefined ? { maximum: field.maximum } : {}),
    ...(field.pattern && !choices ? { pattern: field.pattern } : {}),
  };
};

const fits = (field: Constrained, item: string): boolean => {
  const kind = field.type === 'array' ? field.items : field.type;
  const choices = field.enum ?? listChoices(field.pattern);
  if (choices && !choices.includes(item)) return false;
  if (kind === 'integer' && !/^-?\d+$/.test(item)) return false;
  if (kind === 'number' && (item.trim() === '' || !Number.isFinite(Number(item)))) return false;
  if ((kind === 'integer' || kind === 'number') && (Number(item) < (field.minimum ?? -Infinity) || Number(item) > (field.maximum ?? Infinity))) return false;
  if (field.format === 'date' && !isCalendarDay(item)) return false;
  if (field.format === 'date-time' && !isTimestamp(item)) return false;
  return true;
};

const reasonOf = (field: Constrained, item: string): LocalIssue['reason'] => {
  if (field.enum ?? listChoices(field.pattern)) return 'enum';
  const numeric = field.type === 'integer' || field.type === 'number' || field.items === 'integer' || field.items === 'number';
  if (!numeric) return 'format';
  return item.trim() !== '' && Number.isFinite(Number(item)) && !(field.type === 'integer' && !/^-?\d+$/.test(item)) ? 'range' : 'type';
};

/** The refusal of `raw`: which flag, what it accepts, and the value a one-letter typo meant. */
export function valueError(field: Constrained & { name?: string }, raw: unknown): UsageError {
  const text = String(raw);
  const choices = field.enum ?? listChoices(field.pattern);
  const wrong = choices ? splitList(text).find(item => !choices.includes(item)) ?? text : text;
  const meant = choices ? uniqueSuggestion(wrong, choices) : undefined;
  const corrected = meant === undefined ? undefined : splitList(text).map(item => (item === wrong ? meant : item)).join(',');
  return issueError({
    param: field.name ?? field.flag,
    flag: `--${field.flag}`,
    detail: `--${field.flag} expects ${expectation(field)} (got ${JSON.stringify(raw)})`,
    reason: reasonOf(field, text),
    expected: expectedOf(field),
    remedy: corrected ? `Use --${field.flag} ${corrected}.` : `Pass --${field.flag} as ${expectation(field)}.`,
    ...(meant ? { suggestion: meant } : {}),
  });
}

/** Refuses a value outside its field's constraints (a list: any item of it). */
export function checkValue(field: Constrained & { name?: string }, raw: unknown): void {
  const text = String(raw);
  const list = field.type === 'array' || (field.enum === undefined && listChoices(field.pattern) !== undefined);
  const items = list ? splitList(text) : [text];
  if (items.length === 0 || !items.every(item => fits(field, item))) throw valueError(field, raw);
  if (field.type !== 'array' && field.pattern && !new RegExp(field.pattern, 'u').test(text)) throw valueError(field, raw);
}
