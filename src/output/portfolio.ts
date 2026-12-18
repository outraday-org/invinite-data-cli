import { pick } from '../formatters/flatten.js';

/** Data API 19.6: the valued portfolio of an insider (exact) and of a politician (estimated), readable at any date. */
export const PORTFOLIO_OPERATIONS: ReadonlySet<string> = new Set(['getInsiderPortfolio', 'getPoliticianPortfolio']);
/** The before / after change records of an insider's portfolio, grouped by date. */
export const PORTFOLIO_CHANGES = 'listInsiderPortfolioChanges';

export type PortfolioKind = 'positions' | 'changes';

export const portfolioKindOf = (operationId: string): PortfolioKind | undefined =>
  PORTFOLIO_OPERATIONS.has(operationId) ? 'positions' : operationId === PORTFOLIO_CHANGES ? 'changes' : undefined;

export const POSITION_COLUMNS = ['ticker', 'name', 'sector', 'shares', 'value', 'weight', 'bar'] as const;
export const CHANGE_COLUMNS = ['date', 'ticker', 'change', 'shares_before', 'shares_after', 'weight_before', 'weight_after', 'bar'] as const;

const BAR_WIDTH = 20;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const numberOf = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

/** `0.1234` → `12.3 %`; a missing weight is a dash. */
export const percent = (weight: unknown): string => {
  const value = numberOf(weight);
  return value === undefined ? '—' : `${(value * 100).toFixed(1)} %`;
};

/** A bar of `weight` (0–1) in `BAR_WIDTH` cells; an unknown weight has no bar. */
export function weightBar(weight: unknown): string {
  const value = numberOf(weight);
  if (value === undefined || value <= 0) return '';
  return '█'.repeat(Math.max(1, Math.min(BAR_WIDTH, Math.round(value * BAR_WIDTH))));
}

/** One row per position, largest weight first (the API's order): weight as a percentage with its bar. */
export function portfolioRows(body: unknown): Array<Record<string, unknown>> {
  return listOf(pick(body, 'positions')).filter(isRecord).map(position => ({
    ticker: position.ticker ?? '—',
    name: position.name,
    sector: position.sector,
    shares: position.shares ?? '—',
    value: position.value ?? '—',
    weight: percent(position.weight),
    bar: weightBar(position.weight),
  }));
}

/** The side of a change item as a number: shares before / after (a missing side = no position then). */
const sharesOf = (side: unknown): unknown => (isRecord(side) ? side.shares ?? '—' : '—');
const weightOf = (side: unknown): unknown => (isRecord(side) ? side.weight : undefined);

/** One row per changed position; the date repeats so the rows stay greppable. The bar shows the weight after. */
export function portfolioChangeRows(days: readonly unknown[]): Array<Record<string, unknown>> {
  return days.filter(isRecord).flatMap(day => listOf(day.items).filter(isRecord).map(item => ({
    date: day.date,
    ticker: item.ticker ?? '—',
    change: item.change,
    shares_before: sharesOf(item.before),
    shares_after: sharesOf(item.after),
    weight_before: percent(weightOf(item.before)),
    weight_after: percent(weightOf(item.after)),
    bar: weightBar(weightOf(item.after)),
  })));
}

/**
 * The stderr lines above a portfolio: the date it is valued at (and the snapshot / close behind it), whether it is an
 * estimate and its method, the priced share, and the sector weights. Machine output keeps all of it in the body.
 */
export function portfolioNotes(body: unknown): string[] {
  const asOf = pick(body, 'as_of');
  const snapshot = pick(body, 'meta.as_of_resolved.snapshot_date');
  const close = pick(body, 'meta.as_of_resolved.close_date');
  const estimated = pick(body, 'estimated') === true;
  const method = pick(body, 'method');
  const priced = numberOf(pick(body, 'coverage.priced_weight'));
  const total = numberOf(pick(body, 'coverage.positions_total'));
  const statement = pick(body, 'coverage.statement');
  const sectors = listOf(pick(body, 'sectors')).filter(isRecord)
    .map(sector => `${String(sector.sector)} ${percent(sector.weight)}`);
  return [
    `Portfolio as of ${String(asOf ?? '—')}${typeof snapshot === 'string' ? ` · snapshot ${snapshot}` : ''}${typeof close === 'string' ? ` · closes of ${close}` : ''}`,
    ...(estimated ? [`Estimated from disclosed ranges${typeof method === 'string' ? ` (${method})` : ''}: not exact holdings`] : []),
    ...(priced !== undefined ? [`${total ?? '?'} position(s); ${percent(priced)} of the value is priced`] : []),
    ...(typeof statement === 'string' && statement !== '' ? [statement] : []),
    ...(sectors.length ? [`Sectors: ${sectors.join(' · ')}`] : []),
  ];
}
