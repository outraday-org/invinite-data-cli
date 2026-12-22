import type { ScreenBasis, ScreenMatrixShape } from '../screen-filter.js';

/**
 * Human table adapter for mixed-period `invd screen` and `invd metrics matrix` responses:
 * - Ordered metric/identity selectors (never reordered or deduplicated)
 * - Nullable per-basis period end dates (`annual_end`, `quarterly_end`, `ttm_end`), never filled from `period_end`
 * - Exact zero retained vs missing (`null` → `—` in table, empty in `--plain`)
 * - Per-key `value_flags`: on the flagged cell in the table; in `--plain` every metric cell stays the exact value and
 *   the flags go to one trailing `value_flags` column (`selector=flag,flag;selector2=flag`), always present so pages
 *   and scripts see the same columns
 *
 * Plain (unpinned) requests, JSON/JSONL/CSV, `--jq`, and explicit `--fields` / `--json <fields>` projections bypass
 * this adapter.
 */
const BASIS_ORDER: readonly ScreenBasis[] = ['annual', 'quarterly', 'ttm'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function companyCell(company: unknown): string | null {
  if (!isRecord(company)) return typeof company === 'string' ? company : null;
  const ticker = typeof company.ticker === 'string' && company.ticker !== '' ? company.ticker : undefined;
  const cik = typeof company.cik === 'string' && company.cik !== '' ? company.cik : undefined;
  if (ticker && cik) return `${ticker} (${cik})`;
  return ticker ?? cik ?? null;
}

/** Below this, four decimals would drop the digits that matter (0.0000123 → 0.00). */
const isTiny = (value: number): boolean => value !== 0 && Math.abs(value) < 0.001;

function formatNumber(value: number): string {
  if (isTiny(value)) return value.toLocaleString('en-US', { maximumSignificantDigits: 4 });
  if (Number.isInteger(value) && Math.abs(value) >= 1000) return value.toLocaleString('en-US');
  if (!Number.isInteger(value)) return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return String(value);
}

function flagsFor(row: Record<string, unknown>, key: string): string[] {
  const flags = isRecord(row.value_flags) ? row.value_flags[key] : undefined;
  if (!Array.isArray(flags)) return [];
  return flags.filter((flag): flag is string => typeof flag === 'string' && flag !== '');
}

function formatCellValue(value: unknown): string {
  if (typeof value === 'number') return formatNumber(value);
  if (value === null || value === undefined) return '—';
  return String(value);
}

function selectorValue(row: Record<string, unknown>, selector: string): unknown {
  const values = isRecord(row.values) ? row.values : undefined;
  if (values && Object.prototype.hasOwnProperty.call(values, selector)) return values[selector];
  if (Object.prototype.hasOwnProperty.call(row, selector) && selector !== 'values' && selector !== 'value_flags' && selector !== 'period_ends') {
    return row[selector];
  }
  return null;
}

/** The table cell: flags beside the value; an unflagged value keeps the shared table formatting unless it is tiny. */
function tableCell(row: Record<string, unknown>, selector: string): unknown {
  const value = selectorValue(row, selector);
  const flags = flagsFor(row, selector);
  if (flags.length > 0) return `${formatCellValue(value)} [${flags.join(', ')}]`;
  return typeof value === 'number' && isTiny(value) ? formatNumber(value) : value;
}

/** The `--plain` flags cell: selectors in column order, then any other flagged key sorted; null when none. */
function plainFlags(row: Record<string, unknown>, selectors: readonly string[]): string | null {
  const others = isRecord(row.value_flags) ? Object.keys(row.value_flags).sort() : [];
  const entries = [...new Set([...selectors, ...others])].flatMap(key => {
    const flags = flagsFor(row, key);
    return flags.length > 0 ? [`${key}=${flags.join(',')}`] : [];
  });
  return entries.length > 0 ? entries.join(';') : null;
}

function collectBases(rows: readonly Record<string, unknown>[], requested: readonly ScreenBasis[]): ScreenBasis[] {
  const present = new Set<ScreenBasis>(requested);
  for (const row of rows) {
    if (!isRecord(row.period_ends)) continue;
    for (const basis of BASIS_ORDER) {
      if (Object.prototype.hasOwnProperty.call(row.period_ends, basis)) present.add(basis);
    }
  }
  return BASIS_ORDER.filter(basis => present.has(basis));
}

function collectSelectors(rows: readonly Record<string, unknown>[], requested: readonly string[]): string[] {
  if (requested.length > 0) return [...requested];
  const discovered: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!isRecord(row.values)) continue;
    for (const key of Object.keys(row.values)) {
      if (!seen.has(key)) {
        seen.add(key);
        discovered.push(key);
      }
    }
  }
  return discovered;
}

export function screenMatrixTable(
  rawRows: readonly unknown[],
  shape: ScreenMatrixShape,
  mode: 'table' | 'plain',
): { rows: Record<string, unknown>[]; columns: string[] } {
  const records = rawRows.filter(isRecord);
  const bases = collectBases(records, shape.bases);
  const selectors = collectSelectors(records, shape.selectors);
  const dateColumns = bases.map(basis => `${basis}_end`);
  const columns = ['company', 'default_basis', ...dateColumns, ...selectors, ...(mode === 'plain' ? ['value_flags'] : [])];
  const rows = records.map(row => {
    const out: Record<string, unknown> = { company: companyCell(row.company), default_basis: row.default_basis };
    const periodEnds = isRecord(row.period_ends) ? row.period_ends : undefined;
    for (const basis of bases) {
      const date = periodEnds && typeof periodEnds[basis] === 'string' ? periodEnds[basis] : null;
      out[`${basis}_end`] = date;
    }
    for (const selector of selectors) {
      out[selector] = mode === 'plain' ? selectorValue(row, selector) : tableCell(row, selector);
    }
    if (mode === 'plain') out.value_flags = plainFlags(row, selectors);
    return out;
  });
  return { rows, columns };
}
