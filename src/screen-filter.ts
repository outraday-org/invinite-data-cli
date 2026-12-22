import { UsageError } from './shared/errors.js';

export const SCREEN_BASES = ['ttm', 'annual', 'quarterly'] as const;
export type ScreenBasis = (typeof SCREEN_BASES)[number];
const BASIS_ORDER: readonly ScreenBasis[] = ['annual', 'quarterly', 'ttm'];

const numericOperators = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'in', 'not_in', 'between', 'is_null', 'not_null'] as const;
type ScreenOperator = (typeof numericOperators)[number];
type FilterValue = boolean | string | number | string[] | number[];
/** One typed, non-numeric Screen field as the API contract states it (`x-cli-screen-identity` in the manifest). */
export type ScreenIdentityField = { field: string; valueType: 'text' | 'boolean' | 'date'; operators: readonly string[] };
export type ScreenFilter = { field: string; basis?: ScreenBasis; op: ScreenOperator; value?: FilterValue };
export type ScreenColumnPin = { field: string; basis: ScreenBasis };
export type ScreenColumnEntry = string | ScreenColumnPin;
export type ScreenSortSpec = { field: string; basis: ScreenBasis; direction: 'asc' | 'desc' };
export type ScreenMatrixShape = { mixed: boolean; selectors: string[]; bases: ScreenBasis[] };

const fieldNamePattern = /^[a-z][a-z0-9_]*(?::(?:yoy|qoq|[0-9]+y))?$/;
const grammar = /^([a-z][a-z0-9_]*(?::(?:yoy|qoq|[0-9]+y))?(?:@[^:]*)?):([a-z_]+)(?::(.*))?$/;
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function isScreenBasis(value: string): value is ScreenBasis {
  return SCREEN_BASES.some(basis => basis === value);
}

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
 * Split one field token with at most one terminal `@basis` suffix (`growth_total_revenue:yoy@quarterly` →
 * `{ field: 'growth_total_revenue:yoy', basis: 'quarterly' }`). Rejects duplicate `@`, unknown bases, and pins on
 * typed identity fields or `cik`.
 */
export function parseScreenFieldToken(
  token: string,
  identityFields: readonly ScreenIdentityField[] = [],
): { field: string; basis?: ScreenBasis } {
  const trimmed = token.trim();
  if (!trimmed) throw new UsageError('Screen field name cannot be empty');
  const parts = trimmed.split('@');
  if (parts.length > 2) throw new UsageError(`Duplicate period pin in "${trimmed}"`);
  const [field, rawBasis] = parts;
  if (!field || !fieldNamePattern.test(field)) {
    throw new UsageError(`Invalid screen field "${trimmed}"`);
  }
  if (rawBasis === undefined) return { field };
  if (!isScreenBasis(rawBasis)) {
    throw new UsageError(`Invalid period basis "${rawBasis}" in "${trimmed}" (use annual, quarterly, or ttm)`);
  }
  if (field === 'cik' || identityFields.some(entry => entry.field === field)) {
    throw new UsageError(`Field "${field}" does not support a period pin (@${rawBasis})`);
  }
  return { field, basis: rawBasis };
}

/**
 * Turn a compact Screener filter into the same object accepted in a JSON body. `identity` is the API's table of typed
 * fields (the manifest carries it); a key outside it is a catalog metric and must be a finite number, so a new catalog
 * key needs no CLI release. Period pins (`field@basis`) are split from the field token only, preserving metric suffixes
 * (`:yoy`, `:qoq`, `:5y`) and typed text operands containing `:` or `@`.
 */
export function parseScreenFilter(input: string, identityFields: readonly ScreenIdentityField[] = []): ScreenFilter {
  const [, fieldToken, operator, raw] = grammar.exec(input.trim()) ?? [];
  if (!fieldToken || !operator || !isOperator(operator)) {
    throw new UsageError('--filter expects field:operator[:value]');
  }
  const { field, basis } = parseScreenFieldToken(fieldToken, identityFields);
  const pin = basis === undefined ? {} : { basis };
  const identity = identityFields.find(entry => entry.field === field);
  if (identity && !identity.operators.includes(operator)) {
    throw new UsageError(`--filter operator ${operator} is not supported for ${field} (use ${identity.operators.join(', ')})`);
  }
  if (operator === 'is_null' || operator === 'not_null') {
    if (raw !== undefined) throw new UsageError(`--filter operator ${operator} takes no value`);
    return { field, ...pin, op: operator };
  }
  const operand = raw?.trim();
  if (!operand) throw new UsageError(`--filter operator ${operator} requires a value`);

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
    return { field, ...pin, op: operator, value: value as string[] | number[] };
  }
  if (operand.includes(',')) throw new UsageError('Use --body or --body-file for scalar filter values containing commas');
  return { field, ...pin, op: operator, value: identity ? typedValue(identity, operator, operand) : numeric(operand) };
}

/**
 * Parse `--columns` without lossy `splitList`: blank slots fail, counts above 30 fail, pinned items lower to
 * `{ field, basis }` objects, and plain items remain strings in their exact order.
 */
export function parseScreenColumns(
  raw: string,
  identityFields: readonly ScreenIdentityField[] = [],
): ScreenColumnEntry[] {
  const parts = raw.split(',').map(part => part.trim());
  if (parts.length === 0 || parts.some(part => part === '')) {
    throw new UsageError('--columns expects a non-empty comma-separated list of fields with no blank entries');
  }
  if (parts.length > 30) throw new UsageError('--columns accepts at most 30 fields');
  return parts.map(part => {
    const parsed = parseScreenFieldToken(part, identityFields);
    return parsed.basis ? { field: parsed.field, basis: parsed.basis } : parsed.field;
  });
}

/**
 * Parse `--sort`: `field@basis` and `-field@basis` lower to `{ field, basis, direction }`; unpinned sorts remain
 * signed strings (`is_total_revenue`, `-is_total_revenue`, `cik`, `-cik`).
 */
export function parseScreenSort(
  raw: string,
  identityFields: readonly ScreenIdentityField[] = [],
): string | ScreenSortSpec {
  const trimmed = raw.trim();
  if (!trimmed) throw new UsageError('--sort cannot be empty');
  const descending = trimmed.startsWith('-');
  const token = descending ? trimmed.slice(1) : trimmed;
  const parsed = parseScreenFieldToken(token, identityFields);
  if (parsed.basis) return { field: parsed.field, basis: parsed.basis, direction: descending ? 'desc' : 'asc' };
  return descending ? `-${parsed.field}` : parsed.field;
}

/**
 * Validate the final `POST /v1/screen` request body (both flag-merged and raw-only `--body` / `--body-file`) before
 * dispatch: checks basis enum syntax, filter/column counts, pin object shapes, non-pinnable identity/`cik` fields, and
 * duplicate effective `(field, basis)` column projections on mixed requests while preserving plain compatibility.
 */
export function validateScreenBody(
  body: unknown,
  identityFields: readonly ScreenIdentityField[] = [],
): ScreenMatrixShape {
  if (!isRecord(body) || ('filters' in body) === ('where' in body)) {
    throw new UsageError('Screen requires a JSON object with exactly one of filters or where');
  }
  if (body.basis !== undefined && (typeof body.basis !== 'string' || !isScreenBasis(body.basis))) {
    throw new UsageError(`--basis expects one of ${SCREEN_BASES.join(', ')}`);
  }
  const defaultBasis: ScreenBasis = typeof body.basis === 'string' && isScreenBasis(body.basis) ? body.basis : 'ttm';
  const isIdentity = (field: string) => identityFields.some(entry => entry.field === field);
  const isNonFinancial = (field: string) => field === 'cik' || isIdentity(field);
  let mixed = false;
  const usedBases = new Set<ScreenBasis>();

  const checkPin = (field: string, basis: unknown, where: string): ScreenBasis => {
    if (!fieldNamePattern.test(field)) throw new UsageError(`${where}: expected a bare field without @basis`);
    if (typeof basis !== 'string' || !isScreenBasis(basis)) {
      throw new UsageError(`${where}: invalid period basis ${JSON.stringify(basis)} (use annual, quarterly, or ttm)`);
    }
    if (isNonFinancial(field)) {
      throw new UsageError(`${where}: field "${field}" does not support a period pin (@${basis})`);
    }
    mixed = true;
    usedBases.add(basis);
    return basis;
  };

  const inspectLeaf = (node: unknown, where: string): void => {
    if (!isRecord(node) || Object.keys(node).some(key => !['field', 'basis', 'op', 'value'].includes(key))) {
      throw new UsageError(`${where}: expected a filter with field, op and optional basis and value`);
    }
    const { field, op, value } = node;
    if (typeof field !== 'string' || !fieldNamePattern.test(field)) {
      throw new UsageError(`${where}: expected a bare field without @basis`);
    }
    if (node.basis !== undefined) checkPin(field, node.basis, where);
    else if (!isNonFinancial(field)) usedBases.add(defaultBasis);
    const identity = identityFields.find(entry => entry.field === field);
    if (typeof op !== 'string' || !isOperator(op) || (identity && !identity.operators.includes(op))) {
      throw new UsageError(`${where}: invalid operator for ${field}`);
    }
    if (op === 'is_null' || op === 'not_null') {
      if ('value' in node) throw new UsageError(`${where}: ${op} takes no value`);
      return;
    }
    const list = op === 'in' || op === 'not_in' || op === 'between';
    if (list !== Array.isArray(value)) throw new UsageError(`${where}: ${op} requires ${list ? 'an array' : 'a scalar'}`);
    const operands: unknown[] = Array.isArray(value) ? value : [value];
    if (!operands.length) throw new UsageError(`${where}: ${op} requires a non-empty list`);
    for (const operand of operands) {
      if (!identity) {
        if (!Number.isFinite(operand)) throw new UsageError(`${where}: ${field} expects finite numbers`);
      } else if (identity.valueType === 'boolean') {
        if (typeof operand !== 'boolean') throw new UsageError(`${where}: ${field} expects a boolean`);
      } else if (identity.valueType === 'text' && op === 'between') {
        if (typeof operand !== 'number' || !Number.isInteger(operand) || operand < 0 || operand > 9999) {
          throw new UsageError(`${where}: ${field} bounds must be whole numbers from 0 to 9999`);
        }
      } else {
        if (typeof operand !== 'string' || !operand.trim()) throw new UsageError(`${where}: ${field} expects text`);
        if (identity.valueType === 'date') day(operand);
      }
    }
    if (op === 'between') {
      const [lower, upper] = operands;
      if (operands.length !== 2 || !(typeof lower === 'number' && typeof upper === 'number' && lower <= upper
        || typeof lower === 'string' && typeof upper === 'string' && lower <= upper)) {
        throw new UsageError(`${where}: between requires two ordered endpoints`);
      }
    }
  };

  if ('filters' in body) {
    if (!Array.isArray(body.filters) || body.filters.length < 1 || body.filters.length > 20) {
      throw new UsageError('Screen filters must contain 1 to 20 items');
    }
    for (const leaf of body.filters) inspectLeaf(leaf, 'filters');
  } else {
    let leaves = 0;
    const walk = (node: unknown, depth: number): void => {
      if (depth > 3) throw new UsageError('Screen where allows at most 3 group levels');
      if (!isRecord(node) || Object.keys(node).length !== 1 || !('and' in node || 'or' in node)) {
        throw new UsageError('Screen where groups must contain exactly one of and or or');
      }
      const children = node.and ?? node.or;
      if (!Array.isArray(children) || children.length < 1 || children.length > 20) {
        throw new UsageError('Screen where groups must contain 1 to 20 children');
      }
      for (const child of children) {
        if (isRecord(child) && ('and' in child || 'or' in child)) walk(child, depth + 1);
        else {
          leaves += 1;
          if (leaves > 20) throw new UsageError('Screen where may contain at most 20 filter leaves');
          inspectLeaf(child, 'where');
        }
      }
    };
    walk(body.where, 1);
  }

  if (body.sort !== undefined) {
    if (typeof body.sort === 'string') {
      if (body.sort.includes('@')) {
        throw new UsageError('sort: use { field, basis, direction } for period-pinned sort in JSON request bodies');
      }
      const sortField = body.sort.startsWith('-') ? body.sort.slice(1) : body.sort;
      if (!fieldNamePattern.test(sortField)) throw new UsageError('sort: expected a field optionally prefixed with -');
      if (!isNonFinancial(sortField)) usedBases.add(defaultBasis);
    } else if (isRecord(body.sort)) {
      const unknown = Object.keys(body.sort).filter(key => !['field', 'basis', 'direction'].includes(key));
      if (unknown.length > 0) throw new UsageError(`sort: unknown keys ${unknown.join(', ')}`);
      if (typeof body.sort.field !== 'string' || !body.sort.field.trim()) {
        throw new UsageError('sort: field must be a non-empty string');
      }
      if (body.sort.direction !== 'asc' && body.sort.direction !== 'desc') {
        throw new UsageError('sort: direction must be "asc" or "desc"');
      }
      checkPin(body.sort.field, body.sort.basis, 'sort');
    } else {
      throw new UsageError('sort must be a field string or { field, basis, direction } object');
    }
  }

  const selectors: string[] = [];
  if (body.columns !== undefined) {
    if (!Array.isArray(body.columns)) throw new UsageError('columns must be an array');
    if (body.columns.length > 30) throw new UsageError('columns accepts at most 30 fields');
    const entries: Array<{ field: string; pin?: ScreenBasis; selector: string }> = [];
    for (const column of body.columns) {
      if (typeof column === 'string') {
        if (!column.trim()) throw new UsageError('columns cannot contain empty entries');
        if (column.includes('@')) {
          throw new UsageError(`columns: use { field, basis } for period-pinned columns in JSON request bodies (got "${column}")`);
        }
        if (!fieldNamePattern.test(column)) throw new UsageError('columns: expected a bare field name');
        if (!isNonFinancial(column)) usedBases.add(defaultBasis);
        entries.push({ field: column, selector: column });
      } else if (isRecord(column)) {
        const unknown = Object.keys(column).filter(key => !['field', 'basis'].includes(key));
        if (unknown.length > 0) throw new UsageError(`columns: unknown keys ${unknown.join(', ')}`);
        if (typeof column.field !== 'string' || !column.field.trim()) {
          throw new UsageError('columns: pin object requires a non-empty field');
        }
        const basis = checkPin(column.field, column.basis, 'columns');
        entries.push({ field: column.field, pin: basis, selector: `${column.field}@${basis}` });
      } else {
        throw new UsageError('columns: each item must be a field string or { field, basis } object');
      }
    }
    if (mixed) {
      const seen = new Set<string>();
      for (const entry of entries) {
        const effectiveKey = isIdentity(entry.field)
          ? `identity:${entry.field}`
          : `metric:${entry.field}@${entry.pin ?? defaultBasis}`;
        if (seen.has(effectiveKey)) {
          const label = isIdentity(entry.field) ? entry.field : `${entry.field} (${entry.pin ?? defaultBasis})`;
          throw new UsageError(`Duplicate column projection for ${label} in mixed-period screen`);
        }
        seen.add(effectiveKey);
      }
    }
    for (const entry of entries) selectors.push(entry.selector);
  }

  const bases = BASIS_ORDER.filter(basis => usedBases.has(basis));
  return { mixed, selectors, bases: bases.length > 0 ? bases : [defaultBasis] };
}

/**
 * Validate `GET /v1/metrics/matrix` `--metrics` CSV before dispatch, bypassing lossy `splitList`.
 * Plain (unpinned) requests preserve existing Matrix CSV compatibility; mixed requests (any `@basis` pin) reject
 * blank slots, invalid pins, pins on identity fields or `cik`, counts above 30, and duplicate effective `(field, basis)`.
 */
export function validateMatrixMetrics(
  raw: string,
  rawBasis: unknown,
  identityFields: readonly ScreenIdentityField[] = [],
): { wire: string; shape: ScreenMatrixShape } {
  if (rawBasis !== undefined && (typeof rawBasis !== 'string' || !isScreenBasis(rawBasis))) {
    throw new UsageError(`--basis expects one of ${SCREEN_BASES.join(', ')}`);
  }
  const defaultBasis: ScreenBasis = typeof rawBasis === 'string' && isScreenBasis(rawBasis) ? rawBasis : 'ttm';
  const parts = raw.split(',');
  const hasPin = parts.some(part => part.includes('@'));
  if (!hasPin) {
    const selectors = [...new Set(parts.map(part => part.trim()).filter(Boolean))];
    if (selectors.length < 1 || selectors.length > 30) throw new UsageError('--metrics requires 1 to 30 distinct fields');
    return { wire: raw, shape: { mixed: false, selectors, bases: [defaultBasis] } };
  }
  if (parts.some(part => part.trim() === '')) {
    throw new UsageError('--metrics cannot contain empty entries when using period pins');
  }
  if (parts.length > 30) throw new UsageError('--metrics accepts at most 30 fields');
  const isIdentity = (field: string) => identityFields.some(entry => entry.field === field);
  const isNonFinancial = (field: string) => field === 'cik' || isIdentity(field);
  const seen = new Set<string>();
  const usedBases = new Set<ScreenBasis>();
  const selectors: string[] = [];
  for (const part of parts) {
    const parsed = parseScreenFieldToken(part, identityFields);
    const effectiveKey = isNonFinancial(parsed.field)
      ? `identity:${parsed.field}`
      : `metric:${parsed.field}@${parsed.basis ?? defaultBasis}`;
    if (seen.has(effectiveKey)) {
      const label = isNonFinancial(parsed.field) ? parsed.field : `${parsed.field} (${parsed.basis ?? defaultBasis})`;
      throw new UsageError(`Duplicate metric selection for ${label} in mixed-period matrix`);
    }
    seen.add(effectiveKey);
    if (!isNonFinancial(parsed.field)) usedBases.add(parsed.basis ?? defaultBasis);
    selectors.push(parsed.basis ? `${parsed.field}@${parsed.basis}` : parsed.field);
  }
  const bases = BASIS_ORDER.filter(basis => usedBases.has(basis));
  return {
    wire: selectors.join(','),
    shape: { mixed: true, selectors, bases: bases.length > 0 ? bases : [defaultBasis] },
  };
}
