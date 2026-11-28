import { flattenRows } from '../formatters/flatten.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const percent = (value: number): string => value.toLocaleString('en-US', {
  style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 4,
});

/** These are display labels for metric outcomes, separate from envelope coverage reasons. */
function explanation(calculation: Record<string, unknown>): string {
  const sides = (key: string): string => Array.isArray(calculation[key])
    ? calculation[key].filter(side => side === 'start' || side === 'end').join(' and ') || 'input'
    : 'input';
  switch (calculation.status) {
    case 'computed': return 'Computed';
    case 'missing_input': return `Data missing — ${sides('missing')}`;
    case 'invalid_input': return `N/M — invalid ${sides('invalid')} input`;
    case 'zero_endpoint': return 'N/M — zero endpoint; CAGR requires positive endpoints';
    case 'negative_endpoints': return 'N/M — both endpoints negative; CAGR requires positive endpoints';
    case 'sign_change':
      return `${calculation.direction === 'negative_to_positive' ? '− → +' : calculation.direction === 'positive_to_negative' ? '+ → −' : 'Sign change'} — CAGR requires positive endpoints`;
    case 'history_break': return 'N/M — identity history break';
    case 'numeric_error': return 'N/M — numerical calculation failed';
    case 'not_evaluated': return 'Not evaluated';
    default: return 'Not evaluated — unsupported calculation status';
  }
}

/**
 * Terminal-only expansion: one line per original fiscal period / horizon / metric. The server supplies all
 * calculations; this adapter only formats their fractions and reasons. Raw endpoint amounts stay in JSON.
 */
export function cagrTable(rows: unknown[], ordinaryColumns: readonly string[] = []): {
  rows: Record<string, unknown>[];
  columns: string[];
} {
  const columns = [...new Set([...ordinaryColumns, 'company', 'horizon', 'metric_id', 'value', 'explanation'])];
  const display = rows.flatMap(row => {
    const base = flattenRows([row], [...ordinaryColumns])[0] ?? {};
    const company = isRecord(row) && isRecord(row.company) ? row.company : {};
    const identity = typeof company.ticker === 'string' && company.ticker ? company.ticker
      : typeof company.cik === 'string' && company.cik ? company.cik : null;
    const facts = isRecord(row) && isRecord(row.facts) ? row.facts : {};
    const calculations = isRecord(row) && isRecord(row.calculations) ? row.calculations : {};
    const metrics = [...new Set([...Object.keys(facts), ...Object.keys(calculations)])];
    // Preserve an unevaluated/old period even when it has neither a number nor an explanation map.
    return (metrics.length ? metrics : [null]).map(metric => {
      const raw = metric === null ? undefined : calculations[metric];
      const calculation = isRecord(raw) ? raw : { status: 'not_evaluated' };
      const fact = metric === null ? undefined : facts[metric];
      const canShowNumber = calculation.status === 'computed' || calculation.status === 'not_evaluated';
      const value = finite(fact) ? fact : calculation.status === 'computed' ? calculation.value : undefined;
      return {
        ...base,
        company: identity,
        horizon: isRecord(row) ? row.horizon : undefined,
        metric_id: metric,
        value: canShowNumber && finite(value) ? percent(value) : null,
        explanation: explanation(calculation),
      };
    });
  });
  return { rows: display, columns };
}
