import { afterEach, describe, expect, it } from 'vitest';
import chalk from 'chalk';
import { cagrTable } from '../../../src/output/cagr.js';
import { renderBody, type ShapeInfo } from '../../../src/output/render.js';

const endpoint = (year: number, value: number | null, unit: string | null = 'USD') => ({
  fiscal_year: year, fiscal_quarter: 4, value, fact_id: value === null ? null : `fact-${year}`, unit,
});
const start = endpoint(2021, 100);
const end = endpoint(2026, 50);
const period = (
  calculations: Record<string, unknown>,
  facts: Record<string, number> = {},
  extra: { quality?: Record<string, unknown>; reason_codes?: Record<string, unknown> } = {},
) => ({
  company: { ticker: 'AAPL', cik: '0000320193' }, fiscal_year: 2026, fiscal_quarter: 4,
  period: 'annual', period_end: '2026-09-30', horizon: 5, facts, calculations,
  ...extra,
});
const columns = ['company.ticker', 'fiscal_year', 'fiscal_quarter', 'period_end', 'horizon'];
const shape: ShapeInfo = { list: true, view: 'table', columns, cagrCalculations: true };

describe('expanded CAGR terminal output', () => {
  const color = chalk.level;
  afterEach(() => { chalk.level = color; });

  it.each([
    [{ status: 'computed', value: -0.1, start, end }, 'Computed', '-10.00%'],
    [{ status: 'missing_input', missing: ['start', 'end'], start: endpoint(2021, null), end: endpoint(2026, null) }, 'Data missing — start and end', null],
    [{ status: 'invalid_input', invalid: ['start', 'end'], start, end: endpoint(2026, 50, 'shares') }, 'N/M — invalid start and end input', null],
    [{ status: 'zero_endpoint', start: endpoint(2021, 0), end }, 'N/M — zero endpoint', null],
    [{ status: 'negative_endpoints', start: endpoint(2021, -100), end: endpoint(2026, -50) }, 'N/M — both endpoints negative', null],
    [{ status: 'sign_change', direction: 'negative_to_positive', start: endpoint(2021, -100), end }, '− → +', null],
    [{ status: 'sign_change', direction: 'positive_to_negative', start, end: endpoint(2026, -50) }, '+ → −', null],
    [{ status: 'history_break', start, end }, 'N/M — identity history break', null],
    [{ status: 'numeric_error', start, end }, 'N/M — numerical calculation failed', null],
    [{ status: 'not_evaluated' }, 'Not evaluated', null],
  ])('formats %j without inventing a numeric result', (calculation, reason, value) => {
    const result = cagrTable([period({ cagr_revenue: calculation })], columns);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ metric_id: 'cagr_revenue', horizon: 5, value });
    expect(result.rows[0]?.explanation).toContain(reason);
    expect(result.columns).toEqual([...columns, 'company', 'metric_id', 'value', 'quality', 'reason_codes', 'explanation']);
    if (value === null) expect(String(result.rows[0]?.explanation)).not.toMatch(/0%|NaN|Infinity/);
  });

  it.each(['start', 'end'])('names a single missing/invalid %s side', side => {
    expect(cagrTable([period({ m: { status: 'missing_input', missing: [side], start, end } })]).rows[0]?.explanation).toBe(`Data missing — ${side}`);
    expect(cagrTable([period({ m: { status: 'invalid_input', invalid: [side], start, end } })]).rows[0]?.explanation).toBe(`N/M — invalid ${side} input`);
  });

  it('keeps legacy numbers and unknown map entries, including a genuine numeric zero', () => {
    const row = period({ legacy: { status: 'not_evaluated' } }, { legacy: -0.05, absent: 0 });
    const result = cagrTable([row]);
    expect(result.rows).toEqual([
      { company: 'AAPL', horizon: 5, metric_id: 'legacy', value: '-5.00%', quality: null, reason_codes: null, explanation: 'Not evaluated' },
      { company: 'AAPL', horizon: 5, metric_id: 'absent', value: '0.00%', quality: null, reason_codes: null, explanation: 'Not evaluated' },
    ]);
    expect(cagrTable([{ ...row, facts: {}, calculations: undefined }]).rows[0]).toMatchObject({ metric_id: null, value: null, quality: null, reason_codes: null, explanation: 'Not evaluated' });
    expect(cagrTable([period({ future: { status: 'future_status' } })]).rows[0]?.explanation).toContain('unsupported calculation status');
  });

  it('preserves every original fiscal coordinate, horizon and status-only row without calendar-date folding', () => {
    const rows = [3, 5, 10].flatMap(horizon => [3, 4].map(fiscal_quarter => ({
      ...period({ m: { status: 'not_evaluated' } }), fiscal_year: fiscal_quarter === 3 ? 2025 : 2026, fiscal_quarter, horizon,
    })));
    const result = cagrTable(rows, columns);
    expect(result.rows).toHaveLength(6);
    expect(result.rows.map(row => [row.fiscal_year, row.fiscal_quarter, row.horizon])).toEqual([
      [2025, 3, 3], [2026, 4, 3], [2025, 3, 5], [2026, 4, 5], [2025, 3, 10], [2026, 4, 10],
    ]);
    expect(result.rows.every(row => row['company.ticker'] === 'AAPL' && row.period_end === '2026-09-30')).toBe(true);
  });

  it('distinguishes batched companies with identical fiscal coordinates and uses CIK when ticker is absent', () => {
    const original = period({ m: { status: 'not_evaluated' } }, { m: 0.1 });
    const other = { ...original, company: { ticker: 'MSFT', cik: '0000789019' }, facts: { m: 0.2 } };
    const cikOnly = { ...original, company: { ticker: null, cik: '0000104169' }, facts: { m: 0.3 } };
    expect(cagrTable([original, other, cikOnly], columns).rows.map(row => [row.company, row.value])).toEqual([
      ['AAPL', '10.00%'], ['MSFT', '20.00%'], ['0000104169', '30.00%'],
    ]);
  });

  it('changes only the unprojected expanded table; raw modes, jq, columns and endpoint units survive', () => {
    chalk.level = 0;
    const row = period({ m: { status: 'computed', value: -0.1, start, end }, missing: { status: 'missing_input', missing: ['start'], start: endpoint(2021, null), end } }, { m: -0.1 });
    const body = { data: [row], has_more: false, next_cursor: null, meta: { coverage: { state: 'partial' } } };
    const before = JSON.stringify(body);
    const table = renderBody(body, shape, { format: 'table' });
    expect(table).toContain('-10.00%');
    expect(table).toContain('Data missing — start');
    expect(table).toContain('metric_id');
    expect(table).toContain('fiscal_quarter');
    for (const format of ['plain', 'csv', 'json', 'jsonl'] as const) {
      expect(renderBody(body, shape, { format })).toEqual(renderBody(body, { ...shape, cagrCalculations: false }, { format }));
    }
    expect(JSON.parse(renderBody(body, shape, { format: 'json' }))).toEqual(body);
    expect(JSON.parse(renderBody(body, shape, { format: 'jsonl' }))).toEqual(row);
    expect(renderBody(body, shape, { format: 'json', jq: '.data[0].calculations.m.start.value' })).toBe('100');
    for (const selection of [{ select: ['facts'] }, { prune: ['fiscal_year'] }, { order: ['horizon'] }]) {
      expect(renderBody(body, shape, { format: 'table', ...selection })).toEqual(renderBody(body, { ...shape, cagrCalculations: false }, { format: 'table', ...selection }));
    }
    expect(renderBody(body, { ...shape, cagrCalculations: false }, { format: 'table' })).not.toContain('Data missing');
    expect(JSON.stringify(body)).toBe(before);
  });

  it('marks estimated CAGR values with ≈, preserves reason_codes, and never classifies null quality as reported', () => {
    chalk.level = 0;
    const row = period(
      {
        cagr_revenue: { status: 'computed', value: 0.125, start, end },
        cagr_eps_diluted: { status: 'computed', value: -0.0425, start, end },
        cagr_unknown: { status: 'computed', value: 0.03, start, end },
      },
      { cagr_revenue: 0.125, cagr_eps_diluted: -0.0425, cagr_unknown: 0.03 },
      {
        quality: { cagr_revenue: 'calculated', cagr_eps_diluted: 'estimated', cagr_unknown: null },
        reason_codes: { cagr_revenue: [], cagr_eps_diluted: ['estimated_share_count', 'duration_weighted_q4'], cagr_unknown: ['incomplete_proof'] },
      },
    );
    const result = cagrTable([row], columns);
    expect(result.rows).toEqual([
      expect.objectContaining({ metric_id: 'cagr_revenue', value: '12.50%', quality: 'calculated', reason_codes: null, explanation: 'Computed' }),
      expect.objectContaining({
        metric_id: 'cagr_eps_diluted',
        value: '≈-4.25%',
        quality: 'estimated',
        reason_codes: ['estimated_share_count', 'duration_weighted_q4'],
        explanation: 'Estimated — estimated_share_count, duration_weighted_q4',
      }),
      expect.objectContaining({
        metric_id: 'cagr_unknown',
        value: '3.00%',
        quality: null,
        reason_codes: ['incomplete_proof'],
        explanation: 'Computed — incomplete_proof',
      }),
    ]);

    const body = { data: [row], has_more: false, next_cursor: null, meta: {} };
    const table = renderBody(body, shape, { format: 'table' });
    expect(table).toContain('≈-4.25%');
    expect(table).toContain('estimated');
    expect(table).toContain('estimated_share_count, duration_weighted_q4');
    expect(table).toContain('incomplete_proof');
    expect(table).not.toContain('reported');

    const jsonOut = JSON.parse(renderBody(body, shape, { format: 'json' }));
    expect(jsonOut.data[0].quality).toEqual({ cagr_revenue: 'calculated', cagr_eps_diluted: 'estimated', cagr_unknown: null });
    expect(jsonOut.data[0].reason_codes.cagr_eps_diluted).toEqual(['estimated_share_count', 'duration_weighted_q4']);
  });
});
