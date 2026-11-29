import { UsageError } from './shared/errors.js';

const numericOperators = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'in', 'not_in', 'between', 'is_null', 'not_null'] as const;
const identityOperators = new Set(['eq', 'ne', 'in', 'not_in']);
const identityFields = new Set(['sector', 'industry', 'exchange', 'sic']);
type ScreenOperator = (typeof numericOperators)[number];
type FilterValue = string | number | string[] | number[];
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

/** Turn a compact Screener filter into the same object accepted in a JSON body. */
export function parseScreenFilter(input: string): ScreenFilter {
  const [, field, operator, raw] = grammar.exec(input.trim()) ?? [];
  if (!field || !operator || !isOperator(operator)) {
    throw new UsageError('--filter expects field:operator[:value]');
  }
  const identity = identityFields.has(field);
  if (identity && !identityOperators.has(operator)) {
    throw new UsageError(`--filter operator ${operator} is not supported for ${field}`);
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
    const value = identity ? list : list.map(numeric);
    if (operator === 'between') {
      const [lower, upper] = value;
      if (list.length !== 2 || lower === undefined || upper === undefined || lower > upper) {
        throw new UsageError('--filter between requires two ordered, inclusive endpoints');
      }
    }
    return { field, op: operator, value };
  }
  if (operand.includes(',')) throw new UsageError('Use --body or --body-file for scalar filter values containing commas');
  return { field, op: operator, value: identity ? operand : numeric(operand) };
}
