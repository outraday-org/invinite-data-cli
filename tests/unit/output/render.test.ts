import chalk from 'chalk';
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyColorEnv } from '../../../src/shared/style.js';
import { csvColumns, renderBody, selectFields, shapeBody, type ShapeInfo, tableText } from '../../../src/output/render.js';
import { resolveOutput } from '../../../src/output/options.js';
import type { FieldSelection } from '../../../src/spec-manifest.js';

const list = { list: true, view: 'table' as const, columns: ['ticker', 'name'] };
const body = { data: [{ ticker: 'AAPL', name: 'Apple', company: { cik: '0000320193' }, n: 1234567 }], has_more: true, next_cursor: 'c2', meta: {} };

describe('render', () => {
  const level = chalk.level;
  afterEach(() => { chalk.level = level; });

  it('table (columns, thousands, — for null), plain (TSV), key/value, JSON', () => {
    chalk.level = 0;
    expect(tableText([{ a: 1234, b: null, fiscal_year: 2026 }], ['a', 'b', 'fiscal_year'])).toBe('a      b  fiscal_year\n─────  ─  ───────────\n1,234  —  2026');
    expect(renderBody(body, list, { format: 'plain' })).toBe('ticker\tname\nAAPL\tApple');
    expect(renderBody({ ticker: 'AAPL', name: 'Apple' }, { list: false, view: 'keyValue', columns: ['ticker'] }, { format: 'table' })).toBe('  ticker  AAPL');
    expect(renderBody({ a: 1 }, { list: false, view: 'json' }, { format: 'table' })).toBe('{\n  "a": 1\n}');
  });

  it('a tab or a line break in a value never breaks a table row; JSON keeps it', () => {
    chalk.level = 0;
    const row = { ticker: 'A', name: 'one\ntwo\tthree' };
    expect(renderBody({ data: [row] }, list, { format: 'table' }).split('\n').slice(2)).toEqual(['A       one two three']);
    expect(renderBody({ data: [row] }, list, { format: 'plain' })).toBe('ticker\tname\nA\tone two three');
    expect(JSON.parse(renderBody({ data: [row] }, list, { format: 'json' })).data).toEqual([row]);
  });

  it('field selection keeps the envelope, dotted paths included; CSV quotes and flattens', () => {
    expect(selectFields(body.data[0], ['ticker', 'company.cik'])).toEqual({ ticker: 'AAPL', 'company.cik': '0000320193' });
    expect(shapeBody(body, list, { format: 'json', select: ['ticker'] })).toEqual({ ...body, data: [{ ticker: 'AAPL' }] });
    expect(renderBody(body, list, { format: 'csv' })).toBe('ticker,name,company,n\nAAPL,Apple,"{""cik"":""0000320193""}",1234567');
    expect(csvColumns([{ a: 1 }, { b: 2, a: 3 }])).toEqual(['a', 'b']);
    expect(renderBody(body, list, { format: 'jsonl', select: ['ticker'] })).toBe('{"ticker":"AAPL"}');
  });

  it('NO_COLOR turns colour off unless FORCE_COLOR', () => {
    chalk.level = 2;
    applyColorEnv({ NO_COLOR: '1', FORCE_COLOR: '1' });
    expect(chalk.level).toBe(2);
    applyColorEnv({ NO_COLOR: '1' });
    expect(chalk.level).toBe(0);
  });
});

describe('mixed-period Screen / Matrix rows', () => {
  const level = chalk.level;
  afterEach(() => { chalk.level = level; });

  const selectors = ['revenue@annual', 'ratio@quarterly', 'zero', 'missing'];
  const shape: ShapeInfo = { list: true, view: 'table', screenMatrix: { mixed: true, selectors, bases: ['annual', 'quarterly'] } };
  const row = (value_flags?: Record<string, string[]>) => ({
    company: { cik: '0000000001', ticker: 'SYN1' },
    default_basis: 'ttm',
    period_ends: { annual: '2026-01-31', quarterly: null },
    values: { 'revenue@annual': 12_000_000_000, 'ratio@quarterly': 0.0000123, zero: 0 },
    ...(value_flags ? { value_flags } : {}),
  });
  const flagged = row({
    missing: ['quality_missing'], zero: ['quality_reported'],
    'ratio@quarterly': ['quality_calculated', 'stale'], 'revenue@annual': ['quality_reported'],
  });
  const lines = (rows: unknown[], format: 'plain' | 'table') => {
    chalk.level = 0;
    return renderBody({ data: rows }, shape, { format }).split('\n');
  };

  it('plain keeps flagged numbers exact, zero as 0 and missing empty, with flags in a trailing column', () => {
    expect(lines([flagged, row()], 'plain')).toEqual([
      'company\tdefault_basis\tannual_end\tquarterly_end\trevenue@annual\tratio@quarterly\tzero\tmissing\tvalue_flags',
      'SYN1 (0000000001)\tttm\t2026-01-31\t\t12000000000\t0.0000123\t0\t\t'
        + 'revenue@annual=quality_reported;ratio@quarterly=quality_calculated,stale;zero=quality_reported;missing=quality_missing',
      'SYN1 (0000000001)\tttm\t2026-01-31\t\t12000000000\t0.0000123\t0\t\t',
    ]);
  });

  it('plain has the value_flags column without any flag, and keeps flags of keys that are not columns', () => {
    expect(lines([row()], 'plain')[0]).toMatch(/\tvalue_flags$/);
    expect(lines([row({ z_other: ['b'], a_other: ['a'], zero: ['c'] })], 'plain')[1]).toMatch(/\tzero=c;a_other=a;z_other=b$/);
  });

  it('the table puts flags on the cell and never rounds a non-zero number to 0', () => {
    const [header, , first, second] = lines([flagged, row()], 'table');
    expect(header).not.toContain('value_flags');
    expect(first).toMatch(/12,000,000,000 \[quality_reported\]\s+0\.0000123 \[quality_calculated, stale\]\s+0 \[quality_reported\]\s+— \[quality_missing\]$/);
    expect(second).toMatch(/12,000,000,000\s+0\.0000123\s+0\s+—$/);
  });
});

describe('companies get: a US ETF profile (Data API 6.2, O2)', () => {
  const level = chalk.level;
  afterEach(() => { chalk.level = level; });

  // The generated view of `invd companies get` (the manifest's own columns), on the answer the API gives an ETF since
  // 6.2: `sector` / `industry` / `sic` / `state` / `city` are null.
  const manifest = JSON.parse(readFileSync(new URL('../../../src/generated/cli-manifest.json', import.meta.url), 'utf8'));
  const operations: { operationId: string; list: boolean; view: ShapeInfo['view']; columns?: string[] }[] =
    Array.isArray(manifest.operations) ? manifest.operations : Object.values(manifest.operations ?? manifest);
  const getCompany = operations.find(operation => operation.operationId === 'getCompany');
  const shape: ShapeInfo = { list: false, view: getCompany?.view ?? 'json', columns: getCompany?.columns };
  const spy = { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', exchange: 'ARCX', sector: null, industry: null, sic: null, state: null, city: null };

  it('prints — for the null fields in the key/value view, null in JSON and empty in CSV', () => {
    chalk.level = 0;
    expect(getCompany?.view).toBe('keyValue');
    const text = renderBody(spy, shape, { format: 'table' });
    expect(text).toMatch(/ticker\s+SPY/);
    expect(text).toMatch(/sector\s+—/);
    expect(text).not.toContain('null');
    expect(JSON.parse(renderBody(spy, shape, { format: 'json' })).sector).toBeNull();
    expect(renderBody(spy, shape, { format: 'csv', select: ['ticker', 'sector', 'sic'] })).toBe('ticker,sector,sic\nSPY,,');
  });
});

describe('filings list: the filer.name column (Data API 12.3)', () => {
  const level = chalk.level;
  afterEach(() => { chalk.level = level; });

  const manifest = JSON.parse(readFileSync(new URL('../../../src/generated/cli-manifest.json', import.meta.url), 'utf8'));
  const operations: { operationId: string; list: boolean; view: ShapeInfo['view']; columns?: string[] }[] =
    Array.isArray(manifest.operations) ? manifest.operations : Object.values(manifest.operations ?? manifest);
  const listFilings = operations.find(operation => operation.operationId === 'listFilings');
  const shape: ShapeInfo = { list: true, view: listFilings?.view ?? 'json', columns: listFilings?.columns };
  const filing = { filing_date: '2026-11-26', form: 'S-1', accession: 'a1', report_date: null, primary_document: 'd.htm' };
  const body = {
    data: [{ ...filing, filer: null }, { ...filing, accession: 'a2', filer: { cik: '0001234567', name: null, role: 'filer' } }],
    has_more: false, next_cursor: null, meta: {},
  };

  it('a null filer or filer name prints — in the table and an empty cell in plain, never null / undefined', () => {
    chalk.level = 0;
    expect(listFilings?.columns).toContain('filer.name');
    const table = renderBody(body, shape, { format: 'table' });
    expect(table).toContain('filer.name');
    expect(table).not.toMatch(/null|undefined/);
    expect(table.split('\n').slice(2).every(line => line.split(/\s{2,}/)[3] === '—')).toBe(true);
    const plain = renderBody(body, shape, { format: 'plain' }).split('\n');
    expect(plain[0]?.split('\t')[3]).toBe('filer.name');
    expect(plain.slice(1).map(line => line.split('\t')[3])).toEqual(['', '']);
    expect(plain.join('\n')).not.toMatch(/null|undefined/);
  });
});

describe('resolveOutput', () => {
  it('validates closed child paths for local flags and preserves server fields= ownership', () => {
    const fieldSelection: FieldSelection = {
      root: '0', nodes: {
        0: { properties: { quality: '1', sources: '3' } },
        1: { properties: { printed_labels_trusted: '2' } },
        2: {},
        3: { items: '4' },
        4: { properties: { origin: '2' } },
      },
    };
    const opts = { knownFields: ['quality', 'sources'], fieldSelection };
    expect(resolveOutput({ json: 'quality.printed_labels_trusted' }, opts).select).toEqual(['quality.printed_labels_trusted']);
    expect(resolveOutput({ fields: 'quality.printed_labels_trusted' }, opts).prune).toEqual(['quality.printed_labels_trusted']);
    expect(() => resolveOutput({ json: 'quality.internal' }, opts)).toThrow('--json: unknown field quality.internal');
    expect(() => resolveOutput({ fields: 'quality.internal' }, opts)).toThrow('--fields: unknown field quality.internal');
    expect(() => resolveOutput({ json: 'quality.constructor' }, opts)).toThrow('unknown field');
    expect(resolveOutput({ fields: 'quality.internal' }, { ...opts, fieldsParam: true }).order).toEqual(['quality.internal']);
    expect(() => resolveOutput({ json: 'quality.internal' }, { ...opts, fieldsParam: true })).toThrow('unknown field');
    for (const flag of ['json', 'fields'] as const) {
      const settings = resolveOutput({ [flag]: 'sources.0.origin', output: 'json' }, opts);
      expect(JSON.parse(renderBody({ sources: [{ origin: 'transcript' }] }, { list: false, view: 'json' }, settings)))
        .toEqual({ 'sources.0.origin': 'transcript' });
      for (const field of ['sources.origin', 'sources.00.origin']) {
        expect(() => resolveOutput({ [flag]: field }, opts)).toThrow(`unknown field ${field}`);
      }
    }
  });

  it('--json alone = json, --json a,b selects (checked), --all streams JSONL, --output wins, contradictions refused', () => {
    expect(resolveOutput({ json: true }).format).toBe('json');
    expect(resolveOutput({ json: 'ticker,name' }, { knownFields: ['ticker', 'name'] }).select).toEqual(['ticker', 'name']);
    expect(() => resolveOutput({ json: 'nope' }, { knownFields: ['ticker'] })).toThrow('unknown field nope');
    expect(resolveOutput({ all: true }).format).toBe('jsonl');
    expect(resolveOutput({ all: true, output: 'csv' }).format).toBe('csv');
    expect(resolveOutput({ output: 'csv' }).format).toBe('csv');
    expect(resolveOutput({ plain: true }).format).toBe('plain');
    expect(() => resolveOutput({ json: true, output: 'csv' })).toThrow('contradict');
    expect(resolveOutput({ fields: 'a,b' }, { fieldsParam: true })).toMatchObject({ order: ['a', 'b'] });
    expect(resolveOutput({ fields: 'ticker' }, { knownFields: ['ticker'] })).toMatchObject({ prune: ['ticker'] });
  });
});

describe('Guidance human view', () => {
  const shape: ShapeInfo = { ...list, guidance: {}, columns: ['metric', 'low', 'high', 'midpoint'] };
  const row = { company: { ticker: null, cik: '0000320193' }, metric: 'EPS per share', period_label: 'FY2027', unit: 'usd', currency: 'EUR' };
  const legacy = { ...shape, guidance: undefined };

  it('keeps unspecified currency and an unverified comparison explicit', () => {
    const body = { data: [{ metric: 'Revenue', midpoint: 10, unit: 'usd', currency: null, direction: 'unknown', change_vs_prior: { midpoint_delta: 9 } }], has_more: false, next_cursor: null, meta: {} };
    const rendered = renderBody(body, shape, { format: 'plain' });
    expect(rendered).toContain('10 (currency unspecified) (point)');
    expect(rendered).not.toContain('$');
    expect(rendered).not.toContain('midpoint +9');
    expect(JSON.parse(renderBody(body, shape, { format: 'json' }))).toEqual(body);
  });

  it('keeps zero, negatives, one-sided and equal bounds, and does not infer a comparison', () => {
    const data = [
      { ...row, midpoint: 0, direction: 'new' },
      { ...row, low: -4, midpoint: -2, basis: 'non_gaap', direction: 'raised', prior_item_id: 'p' },
      { ...row, high: -0.02 },
      { ...row, low: 2, high: 2, midpoint: 2, direction: 'maintained', change_vs_prior: { low_delta: 0, high_delta: 0 } },
      { metric: 'Growth', low: 0, high: 3, midpoint: 2.75, unit: 'pct', direction: 'raised', change_vs_prior: { midpoint_delta: 0.75 } },
      { metric: 'Share count', midpoint: 250_000_000, unit: 'shares' },
      { metric: 'Leverage', midpoint: 2.5, unit: 'ratio' },
    ];
    const printed = renderBody({ data }, shape, { format: 'plain' });
    expect(printed).toContain('0000320193');
    expect(printed).toContain('0 EUR per share (point)\tNo matched prior');
    expect(printed).toContain('EPS per share · non-GAAP\tFY2027\tAt least -4 EUR per share (midpoint -2 EUR)\t\n');
    expect(printed).toContain('At most -0.02 EUR per share');
    expect(printed).toContain('2 EUR per share (equal bounds) (midpoint 2 EUR)\tmaintained: low 0 EUR, high 0 EUR per share');
    expect(printed).toContain('0%–3% (midpoint 2.75%)\traised: midpoint +0.75 pp');
    expect(printed).toContain('250M shares (point)');
    expect(printed).toContain('2.5x (point)');
  });

  it('names no kind for an item whose basis is not stated', () => {
    const named: ShapeInfo = { ...shape, guidance: { metrics: { metrics: [{ key: 'eps_gaap', label: 'GAAP earnings per share', unit: 'usd', per_share: true }] } } as unknown as ShapeInfo['guidance'] };
    const printed = renderBody({ data: [{ ...row, metric: 'eps_gaap', metric_normalized: 'eps_gaap', basis: 'unknown', midpoint: 2 }] }, named, { format: 'plain' });
    expect(printed).toContain('EPS (basis not stated)\tFY2027');
    expect(printed).not.toContain('GAAP');
  });

  it('shows qualitative statements and withdrawal, and missing values', () => {
    const data = [
      { metric: 'Gross margin', qualifier: 'directional', statement_text: 'Margins\twill rise.\nFuture quarter.' },
      { metric: 'EPS', qualifier: 'reaffirmed', statement_text: 'We reaffirm the outlook.' },
      { metric: 'Revenue', qualifier: 'withdrawn', statement_text: 'Previous guidance is withdrawn.' },
      { metric: 'Cash flow', direction: 'withdrawn', prior_item_id: 'prior-id' },
      { metric: 'FCF', low: null, high: null, midpoint: null, basis: 'unknown' },
    ];
    const printed = renderBody({ data }, shape, { format: 'plain' });
    expect(printed.split('\n')).toHaveLength(6);
    expect(printed).toContain('Directional statement: Margins will rise. Future quarter.');
    expect(printed).toContain('Reaffirmed: We reaffirm the outlook.');
    expect(printed).toContain('Withdrawn: Previous guidance is withdrawn.');
    expect(printed).toContain('Withdrawn (prior item prior-id)');
    expect(printed).toContain('No number or statement served');
  });

  it('retains the preceding table/plain paths for empty data and every explicit selector', () => {
    for (const format of ['table', 'plain'] as const) {
      expect(renderBody({ data: [] }, shape, { format })).toBe(renderBody({ data: [] }, legacy, { format }));
      for (const option of [{ select: ['midpoint', 'metric'] }, { order: ['midpoint', 'metric'] }, { prune: ['midpoint', 'metric'] }]) {
        const body = { data: [{ ...row, midpoint: 0 }] };
        expect(renderBody(body, shape, { format, ...option })).toBe(renderBody(body, legacy, { format, ...option }));
      }
    }
  });
});
