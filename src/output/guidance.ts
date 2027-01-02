import { pick } from '../formatters/flatten.js';
import type { GuidanceMetrics } from '../spec-manifest.js';

type Row = Record<string, unknown>;
type Metric = GuidanceMetrics['metrics'][number];

const columns = ['Company', 'Call date', 'Metric', 'Target period', 'Outlook', 'Vs prior'];
const qualifiers: ReadonlyMap<string, string> = new Map([
  ['directional', 'Directional statement'],
  ['reaffirmed', 'Reaffirmed'],
  ['range_unspecified', 'Range unspecified'],
]);

const text = (value: unknown): string => typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Shift the decimal to display large values compactly, keeping the precision of the supplied number. */
function magnitude(value: number): string {
  const digits = String(Math.abs(value));
  const [whole = '', fraction = ''] = digits.split('.');
  if (digits.includes('e') || whole.length <= 6) return digits;
  const [places, suffix] = whole.length > 12 ? [12, 'T'] : whole.length > 9 ? [9, 'B'] : [6, 'M'];
  const head = whole.slice(0, -places);
  const tail = `${whole.slice(-places)}${fraction}`.replace(/0+$/u, '');
  return `${head}${tail ? `.${tail}` : ''}${suffix}`;
}

function amount(value: number, row: Row, delta = false): string {
  const sign = value < 0 ? '-' : delta && value > 0 ? '+' : '';
  const digits = magnitude(value);
  const number = `${sign}${digits}`;
  const unit = text(row.unit);
  const currency = text(row.currency);
  if (unit === 'pct') return delta ? `${number} pp` : `${number}%`;
  if (unit === 'shares') return `${number} shares`;
  if (unit === 'ratio') return `${number}x`;
  if (unit === 'usd' || currency) {
    if (!currency) return `${number} (currency unspecified)`;
    if (currency === 'USD') return `${sign}$${digits}`;
    return `${number} ${currency}`;
  }
  return unit && unit !== 'other' ? `${number} ${unit}` : number;
}

function numericOutlook(row: Row, perShare: string): string {
  const { low, high, midpoint } = row;
  const midpointText = finite(midpoint) ? ` (midpoint ${amount(midpoint, row)})` : '';
  if (finite(low) && finite(high)) {
    const first = amount(low, row);
    const bounds = low === high ? `${first}${perShare} (equal bounds)` : `${first}–${amount(high, row)}${perShare}`;
    return `${bounds}${midpointText}`;
  }
  if (finite(low)) return `At least ${amount(low, row)}${perShare}${midpointText}`;
  if (finite(high)) return `At most ${amount(high, row)}${perShare}${midpointText}`;
  return finite(midpoint) ? `${amount(midpoint, row)}${perShare} (point)` : '';
}

function outlook(row: Row, perShare: string): string {
  const numeric = numericOutlook(row, perShare);
  const withdrawn = row.qualifier === 'withdrawn' || row.direction === 'withdrawn';
  const qualifier = withdrawn ? 'Withdrawn' : qualifiers.get(text(row.qualifier)) ?? text(row.qualifier);
  const statement = text(row.statement_text);
  const displayed = [numeric, statement].filter(Boolean).join(' · ');
  if (displayed) return qualifier ? `${qualifier}: ${displayed}` : displayed;
  const prior = withdrawn ? text(row.prior_item_id) : '';
  return (prior ? `${qualifier} (prior item ${prior})` : qualifier) || 'No number or statement served';
}

function comparison(row: Row, perShare: string): string | null {
  if (row.direction === 'new') return 'No matched prior';
  const direction = text(row.direction);
  if (!['raised', 'lowered', 'maintained'].includes(direction)) return null;
  const deltas = ['low', 'high', 'midpoint'].flatMap(label => {
    const value = pick(row.change_vs_prior, `${label}_delta`);
    return finite(value) ? [`${label} ${amount(value, row, true)}`] : [];
  });
  if (deltas.length === 0) return null;
  return `${direction}: ${deltas.join(', ')}${perShare}`;
}

/** The name of a key that carries a kind, for an item whose basis is not stated: its label names none. */
const kindless = (label: string): string =>
  `${label.replace(/(?:non-)?gaap earnings per share/iu, 'EPS').replace(/(?:non-)?gaap\s*/iu, '')} (basis not stated)`;

function metricLabel(row: Row, metric: Metric | undefined): string | null {
  const key = text(row.metric_normalized);
  const stated = text(row.metric);
  const vocabulary = metric?.label;
  const known = vocabulary !== undefined && row.basis === 'unknown' && /gaap/iu.test(vocabulary) ? kindless(vocabulary) : vocabulary;
  const label = known ?? (stated || key);
  if (!label) return null;
  const distinctWording = metric && stated && stated !== key && stated.toLowerCase() !== label.toLowerCase();
  const named = distinctWording ? `${label} (${stated})` : label;
  const nonGaapLabel = /\bnon[- ]gaap\b/iu.test(named);
  if (row.basis === 'gaap' && (nonGaapLabel || !/\bgaap\b/iu.test(named))) return `${named} · GAAP`;
  if (row.basis === 'non_gaap' && !nonGaapLabel) return `${named} · non-GAAP`;
  return named;
}

/** Derived cells for the default human view. Contract rows remain the source of every machine format. */
export function guidanceTable(rows: unknown[], contract?: GuidanceMetrics): { rows: Row[]; columns: string[] } {
  const metrics = new Map(contract?.metrics.map(metric => [metric.key, metric]));
  return {
    columns,
    rows: rows.map(value => {
      const row = value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
      const metric = metrics.get(text(row.metric_normalized));
      const perShareMetric = metric?.per_share ?? /\bper[ -]share\b/iu.test(text(row.metric));
      const perShare = perShareMetric && !['pct', 'shares', 'ratio'].includes(text(row.unit)) ? ' per share' : '';
      return {
        Company: text(pick(row, 'company.ticker')) || text(pick(row, 'company.cik')) || null,
        'Call date': text(row.conference_date).slice(0, 10) || null,
        Metric: metricLabel(row, metric),
        'Target period': text(row.period_label) || null,
        Outlook: outlook(row, perShare),
        'Vs prior': comparison(row, perShare),
      };
    }),
  };
}
