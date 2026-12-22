import { flattenRows } from '../formatters/flatten.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const percent = (value: number): string => value.toLocaleString('en-US', {
  style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 4,
});

const QUALITY_VALUES = new Set(['reported', 'calculated', 'estimated']);

function metricQuality(value: unknown): 'reported' | 'calculated' | 'estimated' | null {
  return typeof value === 'string' && QUALITY_VALUES.has(value)
    ? value as 'reported' | 'calculated' | 'estimated'
    : null;
}

function metricReasons(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : [];
}

/** These are display labels for metric outcomes, separate from envelope coverage reasons. */
function explanation(
  calculation: Record<string, unknown>,
  quality: 'reported' | 'calculated' | 'estimated' | null,
  reasons: readonly string[],
): string {
  const sides = (key: string): string => Array.isArray(calculation[key])
    ? calculation[key].filter(side => side === 'start' || side === 'end').join(' and ') || 'input'
    : 'input';
  const reasonSuffix = reasons.length > 0 ? ` — ${reasons.join(', ')}` : '';
  switch (calculation.status) {
    case 'computed':
      return quality === 'estimated' ? `Estimated${reasonSuffix}` : `Computed${reasonSuffix}`;
    case 'missing_input': return `Data missing — ${sides('missing')}`;
    case 'invalid_input': return `N/M — invalid ${sides('invalid')} input`;
    case 'zero_endpoint': return 'N/M — zero endpoint; CAGR requires positive endpoints';
    case 'negative_endpoints': return 'N/M — both endpoints negative; CAGR requires positive endpoints';
    case 'sign_change':
      return `${calculation.direction === 'negative_to_positive' ? '− → +' : calculation.direction === 'positive_to_negative' ? '+ → −' : 'Sign change'} — CAGR requires positive endpoints`;
    case 'history_break': return 'N/M — identity history break';
    case 'numeric_error': return 'N/M — numerical calculation failed';
    case 'not_evaluated':
      return quality === 'estimated' ? `Not evaluated (estimated${reasonSuffix})` : `Not evaluated${reasonSuffix}`;
    default: return 'Not evaluated — unsupported calculation status';
  }
}

/**
 * Terminal-only expansion: one line per original fiscal period / horizon / metric. The server supplies all
 * calculations; this adapter only formats their fractions, quality and reasons. Raw endpoint amounts stay in JSON.
 */
export function cagrTable(rows: unknown[], ordinaryColumns: readonly string[] = []): {
  rows: Record<string, unknown>[];
  columns: string[];
} {
  const columns = [...new Set([...ordinaryColumns, 'company', 'horizon', 'metric_id', 'value', 'quality', 'reason_codes', 'explanation'])];
  const display = rows.flatMap(row => {
    const base = flattenRows([row], [...ordinaryColumns])[0] ?? {};
    const company = isRecord(row) && isRecord(row.company) ? row.company : {};
    const identity = typeof company.ticker === 'string' && company.ticker ? company.ticker
      : typeof company.cik === 'string' && company.cik ? company.cik : null;
    const facts = isRecord(row) && isRecord(row.facts) ? row.facts : {};
    const calculations = isRecord(row) && isRecord(row.calculations) ? row.calculations : {};
    const qualities = isRecord(row) && isRecord(row.quality) ? row.quality : {};
    const reasonCodes = isRecord(row) && isRecord(row.reason_codes) ? row.reason_codes : {};
    const metrics = [...new Set([
      ...Object.keys(facts),
      ...Object.keys(calculations),
      ...Object.keys(qualities),
      ...Object.keys(reasonCodes),
    ])];
    // Preserve an unevaluated/old period even when it has neither a number nor an explanation map.
    return (metrics.length ? metrics : [null]).map(metric => {
      const raw = metric === null ? undefined : calculations[metric];
      const calculation = isRecord(raw) ? raw : { status: 'not_evaluated' };
      const fact = metric === null ? undefined : facts[metric];
      const quality = metric === null ? null : metricQuality(qualities[metric]);
      const reasons = metric === null ? [] : metricReasons(reasonCodes[metric]);
      const canShowNumber = calculation.status === 'computed' || calculation.status === 'not_evaluated';
      const value = finite(fact) ? fact : calculation.status === 'computed' ? calculation.value : undefined;
      const formatted = canShowNumber && finite(value)
        ? `${quality === 'estimated' ? '≈' : ''}${percent(value)}`
        : null;
      return {
        ...base,
        company: identity,
        horizon: isRecord(row) ? row.horizon : undefined,
        metric_id: metric,
        value: formatted,
        quality,
        reason_codes: reasons.length > 0 ? reasons : null,
        explanation: explanation(calculation, quality, reasons),
      };
    });
  });
  return { rows: display, columns };
}
