import type { ScreenBasis, ScreenMatrixShape } from '../screen-filter.js';

/**
 * Human table adapter for mixed-period `invd screen` and `invd metrics matrix` responses:
 * - Ordered metric/identity selectors (never reordered or deduplicated)
 * - Nullable per-basis period end dates (`annual_end`, `quarterly_end`, `ttm_end`), never filled from `period_end`
 * - Exact zero retained vs missing (`null` → `—` in table, empty in `--plain`)
 * - Per-key `value_flags` surfaced directly on the flagged cell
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

function formatNumber(value: number): string {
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
  let value: unknown;
  if (values && Object.prototype.hasOwnProperty.call(values, selector)) {
    value = values[selector];
  } else if (Object.prototype.hasOwnProperty.call(row, selector) && selector !== 'values' && selector !== 'value_flags' && selector !== 'period_ends') {
    value = row[selector];
  } else {
    value = null;
  }
  const flags = flagsFor(row, selector);
  if (flags.length === 0) return value;
  return `${formatCellValue(value)} [${flags.join(', ')}]`;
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
): { rows: Record<string, unknown>[]; columns: string[] } {
  const records = rawRows.filter(isRecord);
  const bases = collectBases(records, shape.bases);
  const selectors = collectSelectors(records, shape.selectors);
  const dateColumns = bases.map(basis => `${basis}_end`);
  const columns = ['company', 'default_basis', ...dateColumns, ...selectors];
  const rows = records.map(row => {
    const out: Record<string, unknown> = { company: companyCell(row.company), default_basis: row.default_basis };
    const periodEnds = isRecord(row.period_ends) ? row.period_ends : undefined;
    for (const basis of bases) {
      const date = periodEnds && typeof periodEnds[basis] === 'string' ? periodEnds[basis] : null;
      out[`${basis}_end`] = date;
    }
    for (const selector of selectors) {
      out[selector] = selectorValue(row, selector);
    }
    return out;
  });
  return { rows, columns };
}
