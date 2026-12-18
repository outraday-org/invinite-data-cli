import { UsageError } from './shared/errors.js';

const numericOperators = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'in', 'not_in', 'between', 'is_null', 'not_null'] as const;
type ScreenOperator = (typeof numericOperators)[number];
type FilterValue = boolean | string | number | string[] | number[];
/** One typed, non-numeric Screen field as the API contract states it (`x-cli-screen-identity` in the manifest). */
export type ScreenIdentityField = { field: string; valueType: 'text' | 'boolean' | 'date'; operators: readonly string[] };
type ScreenFilter = { field: string; op: ScreenOperator; value?: FilterValue };

const grammar = /^([a-z][a-z0-9_]*(?::(?:yoy|qoq|[0-9]+y))?):([a-z_]+)(?::(.*))?$/;
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function numeric(raw: string): number {
  if (!decimal.test(raw) || !Number.isFinite(Number(raw))) {
    throw new UsageError('--filter expects a finite number for a numeric screen field');
  }
  return Number(raw);
}

function isOperator(value: string): value is ScreenOperator {
  return numericOperators.some(operator => operator === value);
}

const isoDay = /^(\d{4})-(\d{2})-(\d{2})$/;

function day(raw: string): string {
  const [, year, month, date] = isoDay.exec(raw) ?? [];
  const parsed = new Date(`${raw}T00:00:00Z`);
  if (!year || !month || !date || year === '0000' || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
    throw new UsageError('--filter expects a date as YYYY-MM-DD for a date screen field');
  }
  return raw;
}

function bound(field: string, raw: string): number {
  if (!/^\d+$/.test(raw)) throw new UsageError(`--filter between on ${field} expects whole numbers (for example ${field}:between:3570,3579)`);
  return Number(raw);
}

/** One operand of a typed field, converted to what the request body carries. */
function typedValue(identity: ScreenIdentityField, operator: string, raw: string): string | boolean | number {
  if (identity.valueType === 'boolean') {
    if (raw !== 'true' && raw !== 'false') throw new UsageError(`--filter expects true or false for ${identity.field}`);
    return raw === 'true';
  }
  if (identity.valueType === 'date') return day(raw);
  return operator === 'between' ? bound(identity.field, raw) : raw;
}

/**
 * Turn a compact Screener filter into the same object accepted in a JSON body. `identity` is the API's table of typed
 * fields (the manifest carries it); a key outside it is a catalog metric and must be a finite number, so a new catalog
 * key needs no CLI release.
 */
export function parseScreenFilter(input: string, identityFields: readonly ScreenIdentityField[] = []): ScreenFilter {
  const [, field, operator, raw] = grammar.exec(input.trim()) ?? [];
  if (!field || !operator || !isOperator(operator)) {
    throw new UsageError('--filter expects field:operator[:value]');
  }
  const identity = identityFields.find(entry => entry.field === field);
  if (identity && !identity.operators.includes(operator)) {
    throw new UsageError(`--filter operator ${operator} is not supported for ${field} (use ${identity.operators.join(', ')})`);
  }
  if (operator === 'is_null' || operator === 'not_null') {
    if (raw !== undefined) throw new UsageError(`--filter operator ${operator} takes no value`);
    return { field, op: operator };
  }
  const operand = raw?.trim();
  if (!operand) throw new UsageError(`--filter operator ${operator} requires a value`);
  if (operand.includes(':')) throw new UsageError('Use --body or --body-file for filter values containing colons');

  if (operator === 'in' || operator === 'not_in' || operator === 'between') {
    const list = operand.split(',').map(value => value.trim());
    if (list.some(value => !value)) throw new UsageError('--filter list values cannot be empty');
    const value = identity ? list.map(item => typedValue(identity, operator, item)) : list.map(numeric);
    if (operator === 'between') {
      const [lower, upper] = value;
      if (list.length !== 2 || lower === undefined || upper === undefined || lower > upper) {
        throw new UsageError('--filter between requires two ordered, inclusive endpoints');
      }
    }
    return { field, op: operator, value: value as string[] | number[] };
  }
  if (operand.includes(',')) throw new UsageError('Use --body or --body-file for scalar filter values containing commas');
  return { field, op: operator, value: identity ? typedValue(identity, operator, operand) : numeric(operand) };
}
