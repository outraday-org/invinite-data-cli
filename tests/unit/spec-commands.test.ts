import { completionTable } from '../../src/commands/completion.js';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createProgram, loadManifest } from '../../src/cli.js';
import { coverageNote, helpFooter, parseFiscalPeriod, PERIOD_AVAILABILITY_LABELS, periodsNote, REASON_LABELS, sourceNote, wireValue } from '../../src/spec-commands.js';
import { POSITION_REASON_LABELS } from '../../src/output/insider-positions.js';
import { exitCodeOfCommanderError, UsageError } from '../../src/shared/errors.js';
import { setJsonMode } from '../../src/shared/spinner.js';
import type { ManifestParam } from '../../src/spec-manifest.js';

const { prompt } = vi.hoisted(() => ({ prompt: vi.fn() }));
vi.mock('node:readline/promises', () => ({ createInterface: (streams: { output: unknown }) => ({ question: (text: string) => prompt(text, streams.output), once: () => undefined, close: () => undefined }) }));

const retiredInputs: { command: string; flag: string } = process.env.WEBHOOK_PRE_CUTOVER_INPUTS
  ? JSON.parse(readFileSync(process.env.WEBHOOK_PRE_CUTOVER_INPUTS, 'utf8'))
  : { command: 'unknown-webhook-command', flag: '--unknown-webhook-flag' };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const page = (data: unknown[], next: string | null = null, meta: Record<string, unknown> = {}) =>
  json({ data, has_more: next !== null, next_cursor: next, meta });

let out: string[];
let err: string[];

const run = async (...args: string[]) => {
  await createProgram().parseAsync(['node', 'invd', ...args]);
};
/** Runs and returns the exit code `withErrorHandling` asked for (0 when the command returned). */
const exitOf = async (...args: string[]): Promise<number> => {
  try {
    await run(...args);
    return 0;
  } catch (error) {
    const match = /^exit (\d+)$/.exec(error instanceof Error ? error.message : '');
    if (match) return Number(match[1]);
    throw error;
  }
};
const calls = () => vi.mocked(fetch).mock.calls.map(([url, init]) => ({ url: String(url), init }));

beforeEach(() => {
  setJsonMode(false); // module state: one process runs one command, these tests run many
  vi.stubGlobal('fetch', vi.fn());
  process.env.INVD_API_KEY = 'k';
  process.env.INVD_BASE_URL = 'https://api.example.com';
  out = [];
  err = [];
  prompt.mockReset();
  vi.spyOn(console, 'log').mockImplementation((line?: unknown) => { out.push(String(line ?? '')); });
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { err.push(parts.map(String).join(' ')); });
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code ?? 0}`); }) as never);
});

/** The `error` of the one JSON object a failed `--json` command wrote on stdout; stderr holds no JSON. */
const jsonError = (): Record<string, unknown> => {
  expect(out).toHaveLength(1);
  expect(err.filter(line => line.startsWith('{'))).toEqual([]);
  const answer = JSON.parse(out[0] ?? '');
  expect(answer.ok).toBe(false);
  return answer.error;
};

/** A person at a terminal who answers every question with `answer`. */
const atTerminal = async (answer: boolean, action: () => Promise<unknown>) => {
  const before = [process.stdin.isTTY, process.stderr.isTTY];
  process.stdin.isTTY = true;
  process.stderr.isTTY = true;
  // Answered: the spinner of the request that follows must not draw on the test's stderr.
  prompt.mockImplementation(async () => { process.stderr.isTTY = false; return answer ? 'y' : ''; });
  try {
    return await action();
  } finally {
    [process.stdin.isTTY, process.stderr.isTTY] = before as [boolean, boolean];
  }
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.INVD_API_KEY;
  delete process.env.INVD_BASE_URL;
  delete process.env.INVD_CONFIRM_CREDITS;
});

describe('flag values', () => {
  const param = (overrides: Partial<ManifestParam>): ManifestParam => ({ name: 'x', in: 'query', required: false, type: 'string', flag: 'x', ...overrides });

  it('validates by type, enum and pattern; refuses with exit 2 by flag name', () => {
    expect(wireValue(param({ type: 'integer' }), '007')).toBe('7');
    expect(() => wireValue(param({ type: 'integer', flag: 'limit' }), '1.5')).toThrow('--limit expects an integer');
    expect(wireValue(param({ enum: ['annual', 'quarterly'] }), 'annual')).toBe('annual');
    expect(() => wireValue(param({ enum: ['annual'] }), 'weekly')).toThrow(UsageError);
    expect(wireValue(param({ pattern: '^(a|b)(,(a|b))*$' }), 'a,b')).toBe('a,b');
    expect(() => wireValue(param({ pattern: '^(a|b)(,(a|b))*$' }), 'a,c')).toThrow('--x expects one or more of a, b, comma-separated (got "a,c")');
    expect(wireValue(param({ type: 'boolean' }), false)).toBe('false');
    expect(wireValue(param({ type: 'array', items: 'string', enum: ['x', 'y'] }), 'x, y')).toEqual(['x', 'y']);
  });

  it('reads a fiscal period', () => {
    expect(parseFiscalPeriod('2026Q3')).toEqual({ fiscalYear: '2026', fiscalQuarter: '3' });
    expect(parseFiscalPeriod('FY2025 q4')).toEqual({ fiscalYear: '2025', fiscalQuarter: '4' });
    expect(parseFiscalPeriod('2026H1')).toBeUndefined();
  });
});

describe('generated IPO financials', () => {
  const ipoId = 'r-0001234567-333-299903';
  const path = `/v1/ipos/${ipoId}/financials`;
  const filing = '0001234567-26-000001';

  it('passes the offering, statement and exact filing, preserving dates and source in JSON', async () => {
    const period = {
      statement: 'balance', period_kind: 'instant', period_start: null, period_end: '2025-12-31', duration_months: null, currency: 'USD',
      balance_basis: 'annual',
      source: { accession: filing, form: 'S-1/A', filed_at: '2026-04-03T00:00:00Z', kind: 'html' },
      facts: [{
        concept: 'us-gaap:Assets', label: 'Total assets', value: '123456789012345.67', unit: 'USD',
        metric_id: null, native_start: null, native_end: '2025-12-30',
      }],
    };
    const answer = { periods: [period], meta: { coverage: { state: 'complete' } } };
    vi.mocked(fetch).mockResolvedValueOnce(json(answer));
    expect(await exitOf('ipos', 'financials', ipoId, '-s', 'balance', '--filing', filing, '--json')).toBe(0);
    expect(calls().map(({ url }) => url)).toEqual([`https://api.example.com${path}?statement=balance&filing=${filing}`]);
    expect(JSON.parse(out.join('\n'))).toEqual(answer);
    expect(err).toEqual([]);
  });

  it.each([['F-1', 'CNY'], ['F-1/A', 'EUR']])('passes a foreign issuer %s period through in its %s reporting currency', async (form, currency) => {
    const period = {
      statement: 'income', period_kind: 'duration', period_start: '2025-01-01', period_end: '2025-06-30', duration_months: 6, currency,
      source: { accession: filing, form, filed_at: '2026-04-03T00:00:00Z', kind: 'html' },
      facts: [{
        concept: 'ifrs-full:ProfitLoss', label: 'Loss for the period', value: '-4567.80', unit: currency,
        metric_id: null, native_start: null, native_end: null,
      }],
    };
    const answer = { periods: [period], meta: { coverage: { state: 'complete' } } };
    vi.mocked(fetch).mockResolvedValueOnce(json(answer));
    expect(await exitOf('ipos', 'financials', ipoId, '-s', 'income', '--json')).toBe(0);
    expect(JSON.parse(out.join('\n'))).toEqual(answer);
    expect(err).toEqual([]);
  });

  it('omits filters for the current filing and preserves a duration with undisclosed start and currency', async () => {
    const period = {
      statement: 'cash_flow', period_kind: 'duration', period_start: null, period_end: '2025-12-31', duration_months: null, currency: null,
      source: { accession: filing, form: 'S-1/A', filed_at: '2026-04-03T00:00:00Z', kind: 'html' },
      facts: [{
        concept: 'cash-flow', label: 'Net cash from operations', value: '-12.30', unit: '$',
        metric_id: null, native_start: null, native_end: null,
      }],
    };
    const answer = { periods: [period], meta: { coverage: { state: 'complete' } } };
    vi.mocked(fetch).mockResolvedValueOnce(json(answer));
    expect(await exitOf('ipos', 'financials', ipoId, '--json')).toBe(0);
    expect(calls().map(({ url }) => url)).toEqual([`https://api.example.com${path}`]);
    expect(JSON.parse(out.join('\n'))).toEqual(answer);
  });

  it('keeps pending HTML markers separate from dated facts and forwards coverage-gap projection', async () => {
    const window = { statement: 'cash_flow', period_kind: 'duration', period_start: null, period_end: '2025-12-31', duration_months: 12 };
    const answer = {
      periods: [{
        ...window,
        currency: null,
        source: { accession: filing, form: 'S-1/A', filed_at: '2026-04-03T00:00:00Z', kind: 'html' },
        facts: [],
        undated_positions: [{
          concept: 'opening-cash', label: 'Cash at beginning of period', value: '190.02500', unit: '$',
          metric_id: null, order: 4, native_context: 'opening_cash_unknown_date', citation: { accession: filing, order: 4 },
        }],
      }],
      meta: { coverage: { state: 'pending' } },
      coverage_gaps: [{ accession: filing, code: 'unknown_opening_cash_date', statement: 'cash_flow', window, fact_order: 4 }],
    };
    vi.mocked(fetch).mockResolvedValueOnce(json(answer));
    expect(await exitOf('ipos', 'financials', ipoId, '--json', '--fields', 'periods,meta,coverage_gaps')).toBe(0);
    expect(new URL(calls()[0].url).searchParams.get('fields')).toBe('periods,meta,coverage_gaps');
    expect(JSON.parse(out.join('\n'))).toEqual(answer);
    expect(err.join('\n')).toContain('coverage: pending');
  });

  it('supports --basis, --as-of, --reported-only, --with-formula, nested canonical fields, and exact decimal strings', async () => {
    const formula = {
      version: 1,
      method: 'weighted_average_residual',
      quality: 'estimated',
      source_kind: 'calculation',
      proof_status: 'complete',
      reason_codes: ['duration_weighted_q4'],
      target: { period_start: '2025-10-01', period_end: '2025-12-31', days: 92 },
      unit_kind: 'shares',
      unit: 'shares',
      currency: null,
      scale: null,
      expression: { op: 'divide', args: [{ ref: 'fy' }, { constant: '92', unit: 'days' }] },
      operands: [{
        ref: 'fy', source_id: 'reg:1', issuer_cik: '0001234567', accession: filing, form: 'S-1/A',
        source_kind: 'html', period: { period_start: '2025-01-01', period_end: '2025-12-31', days: 365 },
        effective_date: null, raw_value: '1804000000', unit_kind: 'shares', unit: 'shares', currency: null,
        scale: null, split_adjustment: null, sign_adjustment: null, normalized_value: '1804000000',
        coefficient: '365/92', contribution: '7157173913.04', precision: 0, quality: 'reported',
        source_cell: { version_ref: 'doc-v1', table: 'income', row: 'Basic shares', column: '2025', printed_text: '1,804,000,000', scale: 1 },
      }],
      result: '1771358696',
      rounding: { mode: 'half_even', scale: 0 },
      uncertainty: { note: 'rounded_source_shares' },
    };
    const answer = {
      periods: [{
        statement: 'income', period_kind: 'duration', period_start: '2025-10-01', period_end: '2025-12-31', duration_months: 3, currency: 'USD',
        source: { accession: filing, form: 'S-1/A', filed_at: '2026-04-03T00:00:00Z', kind: 'html' },
        facts: [{
          concept: 'us-gaap:WeightedAverageNumberOfSharesOutstandingBasic', label: 'Basic shares',
          value: '1771358695.6521739', unit: 'shares', metric_id: 'is_basic_shares',
          native_start: '2025-10-01', native_end: '2025-12-31',
          quality: 'estimated', source_kind: 'calculation', proof_status: 'complete',
          reason_codes: ['duration_weighted_q4'], unit_kind: 'shares', currency: null, scale: null,
          source_cell: null, formula,
        }],
      }],
      meta: { coverage: { state: 'complete' } },
      coverage_gaps: [],
    };
    vi.mocked(fetch).mockResolvedValueOnce(json(answer));
    expect(await exitOf(
      'ipos', 'financials', ipoId, '-s', 'income', '-b', 'standardized', '--as-of', '2026-04-03',
      '--reported-only', '--with-formula', '--json',
      'periods.0.facts.0.value,periods.0.facts.0.quality,periods.0.facts.0.formula.operands.0.raw_value',
    )).toBe(0);
    const url = new URL(calls()[0]!.url);
    expect(url.pathname).toBe(path);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      statement: 'income', basis: 'standardized', as_of: '2026-04-03', reported_only: 'true', with_formula: 'true',
    });
    expect(JSON.parse(out.join('\n'))).toEqual({
      'periods.0.facts.0.value': '1771358695.6521739',
      'periods.0.facts.0.quality': 'estimated',
      'periods.0.facts.0.formula.operands.0.raw_value': '1804000000',
    });

    // Reject removed legacy field locally before HTTP
    expect(await exitOf('ipos', 'financials', ipoId, '--json', 'periods.0.facts.0.derived')).toBe(2);
    expect(calls()).toHaveLength(1);

    // Two cutoffs are refused before any request: the person picks one
    out = [];
    expect(await exitOf('ipos', 'financials', ipoId, '--filing', filing, '--as-of', '2026-04-03', '--json')).toBe(2);
    expect(jsonError()).toMatchObject({ code: 'invalid_parameter', action: 'ask', origin: 'cli', errors: [{ param: 'filing', reason: 'conflict' }] });
    expect(calls()).toHaveLength(1);
  });

  it.each([['--filing', '1234567'], ['--statement', 'cash-flow']])('rejects invalid %s before any request', async (flag, value) => {
    const program = createProgram();
    program.commands.find(command => command.name() === 'ipos')?.commands
      .find(command => command.name() === 'financials')?.configureOutput({ writeErr: () => undefined });
    const parse = program.parseAsync(['node', 'invd', 'ipos', 'financials', ipoId, flag, value]);
    if (flag === '--statement') {
      await expect(parse).rejects.toMatchObject({ code: 'commander.invalidArgument' });
    } else {
      await expect(parse).rejects.toThrow('exit 2');
      expect(err.join('\n')).toContain('--filing expects a value matching');
    }
    expect(calls()).toEqual([]);
  });

  it.each([
    ['pending', undefined],
    ['partial', 'registration_scope_unresolved'],
    ['partial', 'registration_publication_failed'],
  ])('does not present %s coverage (%s) as confirmed absence', async (state, reason) => {
    const answer = { periods: [], meta: { coverage: reason ? { state, reason } : { state } } };
    vi.mocked(fetch).mockResolvedValueOnce(json(answer));
    expect(await exitOf('ipos', 'financials', ipoId, '--json', '--fields', 'periods,meta')).toBe(0);
    expect(new URL(calls()[0].url).searchParams.get('fields')).toBe('periods,meta');
    expect(JSON.parse(out.join('\n'))).toEqual(answer);
    expect(err.join('\n')).toContain(`coverage: ${state}`);
    if (reason) expect(err.join('\n')).toContain(REASON_LABELS[reason]);
  });

  it.each([
    ['no_structured_statements', 'This offering or filing has no structured registration statements.'],
    ['registration_form_not_supported', 'Structured registration statements are not covered for this registration form.'],
  ])('preserves %s on a structured 404 and points to the offering', async (reason, detail) => {
    const body = {
      title: 'Not covered', status: 404, code: 'not_covered', detail, meta: { reason },
      remedy: 'Search for the instrument with GET /v1/instruments?q=…',
    };
    vi.mocked(fetch).mockResolvedValueOnce(json(body, 404));
    expect(await exitOf('ipos', 'financials', ipoId, '--json')).toBe(3);
    expect(err[0]).toContain(detail);
    expect(err[1]).toContain('invd ipos get <ipo-id> --json');
    expect(jsonError()).toEqual({ ...body, origin: 'api', exit_code: 3 });
    expect(REASON_LABELS[reason]).toBeTruthy();
  });

  it('distinguishes an accession from another offering from confirmed absence', async () => {
    const body = { title: 'Not found', status: 404, code: 'not_found', detail: 'No such filing on this offering.', param: 'filing' };
    vi.mocked(fetch).mockResolvedValueOnce(json(body, 404));
    expect(await exitOf('ipos', 'financials', ipoId, '--filing', filing, '--json')).toBe(3);
    expect(err[0]).toContain(body.detail);
    expect(jsonError()).toEqual({ ...body, origin: 'api', exit_code: 3 });
  });

  it('reports an outage as a retryable failure, not a 404 or empty result', async () => {
    const body = {
      title: 'Service unavailable', status: 503, code: 'unavailable',
      detail: 'Structured registration statements could not be read.', remedy: 'Retry after the number of seconds in Retry-After.',
    };
    vi.mocked(fetch).mockResolvedValueOnce(json(body, 503, { 'Retry-After': '60' }));
    expect(await exitOf('ipos', 'financials', ipoId, '--json')).toBe(1);
    expect(err[1]).toContain(body.remedy);
    expect(jsonError()).toEqual({ ...body, retry_after_ms: 60_000, origin: 'api', exit_code: 1 });
  });

  it('keeps true, false, null and omitted availability distinct on list and detail', async () => {
    const rows = [
      { ipo_id: ipoId, has_financials: true },
      { ipo_id: 'l-1', has_financials: false },
      { ipo_id: 'r-2', has_financials: null },
      { ipo_id: 'r-3' },
    ];
    vi.mocked(fetch).mockResolvedValueOnce(page(rows));
    await run('ipos', 'list', '--json');
    expect(JSON.parse(out.join('\n')).data).toEqual(rows);
    out = [];
    vi.mocked(fetch).mockResolvedValueOnce(page(rows));
    await run('ipos', 'list', '--json', 'ipo_id,has_financials');
    expect(JSON.parse(out.join('\n')).data).toEqual([...rows.slice(0, -1), { ipo_id: 'r-3', has_financials: null }]);
    out = [];
    vi.mocked(fetch).mockResolvedValueOnce(json(rows[2]));
    await run('ipos', 'get', 'r-2', '--json', 'has_financials');
    expect(JSON.parse(out.join('\n'))).toEqual({ has_financials: null });
    expect(calls().map(({ url }) => new URL(url).searchParams.get('fields'))).toEqual([null, null, null]);
  });
});

describe('generated insider positions', () => {
  const expiry = '2026-12-02T12:00:00.000Z';
  const positionMeta = {
    snapshot: 'pin-A',
    snapshot_expires_at: expiry,
    readiness: { status: 'partial', last_report_date: '2026-11-25', missing_history: true, pending_rebuild: false },
    resolved_count: 2,
    unresolved_count: 1,
    exclusions: [{ reason: 'unproven_security_class', position_count: 1 }],
    summaries: [{
      issuer: { symbol: 'AAPL' },
      security_class: { title: 'Common stock', share_basis: 'as reported' },
      totals: { stock: '34155', potential_stock: '43901', performance_target: '43901', combined: '121957' },
      exclusions: [{ reason: 'ownership_overlap', position_count: 1 }],
    }],
  };
  const equivalent = { status: 'eligible', quantity: '43901', quantity_basis: 'target' };
  const resolved = {
    id: 'position-A', position_id: 'position-A', resolution_status: 'resolved',
    report_date: '2026-11-25', quantity: null, quantity_basis: null, stock_equivalent: equivalent,
    sources: [{ accession: '0000000000-26-000001', document_url: 'https://www.sec.gov/edgar/filing' }],
  };
  const unresolved = {
    id: 'issue-A', position_id: null, resolution_status: 'unresolved',
    reason_codes: ['ambiguous_grant'], message: 'Two awards may match.', sources: resolved.sources,
  };
  const query = () => calls().map(call => new URL(call.url).searchParams);
  const stderr = () => err.join('\n');

  it('sends company and/or owner scopes and omits include_unresolved by default', async () => {
    vi.mocked(fetch).mockImplementation(async () => page([], null, positionMeta));
    await run('insider-trades', 'positions', 'AAPL', 'MSFT', '--json');
    await run('insider-trades', 'positions', '--owner', '0001214156', '--include-unresolved', '--json');
    await run('insider-trades', 'positions', 'AAPL', '-o', '0001214156', '--no-include-unresolved', '--json');
    expect(query().map(params => Object.fromEntries(params))).toEqual([
      { company: 'AAPL,MSFT' },
      { owner: '0001214156', include_unresolved: 'true' },
      { company: 'AAPL', owner: '0001214156', include_unresolved: 'false' },
    ]);
    expect(await exitOf('insider-trades', 'positions', '--dry-run')).toBe(2);
    expect(calls()).toHaveLength(3);
  });

  it('keeps historical trade and holdings requests on their own routes', async () => {
    vi.mocked(fetch).mockImplementation(async () => page([]));
    await run('insider-trades', 'AAPL', '--json');
    await run('insider-trades', 'holdings', 'AAPL', '--as-of-gte', '2026-01-01', '--json');
    expect(calls().map(call => new URL(call.url).pathname)).toEqual(['/v1/insider-trades', '/v1/insider-holdings']);
    expect(query()[1]?.get('as_of.gte')).toBe('2026-01-01');
  });

  it('keeps the single-page envelope and extracts the full-filter summary from an empty row page', async () => {
    vi.mocked(fetch).mockImplementation(async () => page([], 'c2', positionMeta));
    await run('insider-trades', 'positions', 'AAPL', '--json');
    expect(JSON.parse(out.join('\n'))).toEqual({ data: [], has_more: true, next_cursor: 'c2', meta: positionMeta });
    expect(stderr()).toContain('Unresolved matches across the filter: 1');
    expect(stderr()).toContain('Unproven security class (1)');
    expect(stderr()).toContain('Positions coverage: partial · latest report date 2026-11-25 · missing source history');
    expect(stderr()).toContain('--snapshot pin-A');
    expect(stderr()).not.toContain('Full-filter summary');

    out.length = 0;
    await run('insider-trades', 'positions', 'AAPL', '--jq', '.meta.summaries[].totals');
    expect(JSON.parse(out.join('\n'))).toEqual(positionMeta.summaries[0]?.totals);
  });

  it('drills into the envelope and keeps issue IDs, target amounts, dates and sources distinct', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json({ data: resolved, lineage: [], meta: positionMeta }))
      .mockResolvedValueOnce(json({ data: unresolved, lineage: [], meta: positionMeta }))
      .mockResolvedValueOnce(page([{ id: 'observation-A', position_id: null, unresolved_group_id: 'issue-A' }], 'c2', positionMeta))
      .mockResolvedValueOnce(page([{ id: 'observation-B', position_id: null, unresolved_group_id: 'issue-A' }], null, positionMeta));
    await run('insider-trades', 'position', 'position-A', '--snapshot', 'pin-A', '--output', 'table');
    expect(out.join('\n')).toMatch(/data\.quantity\s+—/);
    expect(out.join('\n')).toMatch(/data\.stock_equivalent\.quantity\s+43901/);
    expect(out.join('\n')).toMatch(/data\.stock_equivalent\.quantity_basis\s+target/);
    expect(out.join('\n')).toMatch(/data\.report_date\s+2026-11-25/);
    expect(out.join('\n')).toContain('https://www.sec.gov/edgar/filing');
    await run('insider-trades', 'position', 'issue-A', '--snapshot', 'pin-A', '--json');
    expect(JSON.parse(out.at(-1)!)).toEqual({ data: unresolved, lineage: [], meta: positionMeta });
    await run('insider-trades', 'position-observations', 'issue-A', '--snapshot', 'pin-A', '--all');
    expect(calls().map(call => new URL(call.url).pathname)).toEqual([
      '/v1/insider-positions/position-A',
      '/v1/insider-positions/issue-A',
      '/v1/insider-positions/issue-A/observations',
      '/v1/insider-positions/issue-A/observations',
    ]);
    expect(query().map(params => params.get('snapshot'))).toEqual(['pin-A', 'pin-A', 'pin-A', 'pin-A']);
    expect(query()[3]?.get('cursor')).toBe('c2');
    expect(JSON.parse(out.at(-1)!)).toMatchObject({ id: 'observation-B', position_id: null, unresolved_group_id: 'issue-A' });
  });

  it.each([
    ['JSONL', []],
    ['jq', ['--jq', '.data[]']],
    ['CSV', ['--output', 'csv']],
    ['table', ['--output', 'table']],
  ])('walks an empty first page and keeps %s rows bound to the first pin', async (format, flags) => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([], 'c2', positionMeta))
      // Key rotation can re-sign the token while preserving the original expiry,
      // and the API verifies the submitted cursor and original snapshot together.
      .mockResolvedValueOnce(page([unresolved, resolved], null, { ...positionMeta, snapshot: 'pin-A-rotated' }));
    await run('insider-trades', 'positions', 'AAPL', '--include-unresolved', '--all', ...flags);
    expect(Object.fromEntries(query()[1]!)).toEqual({ company: 'AAPL', include_unresolved: 'true', cursor: 'c2', snapshot: 'pin-A' });
    expect(err.filter(line => line.includes('Unresolved matches across the filter: 1'))).toHaveLength(1);
    expect(err.filter(line => line.includes('Snapshot expires'))).toHaveLength(1);
    if (format === 'table') {
      expect(err.filter(line => line.includes('Full-filter summary'))).toHaveLength(1);
      expect(stderr()).toContain('stock 34155, potential stock 43901, performance target 43901, combined 121957');
      expect(stderr()).toContain('class exclusions: Overlapping ownership (1)');
      expect(out.join('\n')).toContain('Two awards may match.');
    } else {
      expect(stderr()).not.toContain('Full-filter summary');
      if (format === 'CSV') {
        expect(out.join('\n').split('\n')).toHaveLength(3);
        expect(out[0]).toContain('quantity_basis');
        expect(out[0]).toContain('reason_codes');
        expect(out[1]).toContain('issue-A,,unresolved');
        expect(out[1]).toContain('position-A,position-A,resolved');
      } else {
        expect(out.join('\n').split('\n').map(line => JSON.parse(line))).toEqual([unresolved, resolved]);
      }
    }
  });

  it.each([
    ['JSONL', []],
    ['table', ['--output', 'table']],
  ])('keeps %s rows and same-pin resume context after an ordinary failure', async (_format, flags) => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([resolved], 'c2', positionMeta))
      .mockRejectedValueOnce(new Error('Network failed'));
    expect(await exitOf('insider-trades', 'positions', 'AAPL', '--all', ...flags)).toBe(7);
    expect(out.join('\n')).toContain('position-A');
    expect(stderr()).toContain('Stopped after 1 row(s) — resume with --cursor c2 --snapshot pin-A (same filters)');
  });

  it('preserves partial output on expiry and tells the caller to replace it from a new walk', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([resolved], 'c2', positionMeta))
      .mockResolvedValueOnce(json({ code: 'restart_required', title: 'Snapshot expired', detail: 'Start a fresh list.' }, 409));
    expect(await exitOf('insider-trades', 'positions', 'AAPL', '--all')).toBe(7);
    expect(out.map(line => JSON.parse(line))).toEqual([resolved]);
    expect(calls()).toHaveLength(2);
    expect(stderr()).toContain('restart_required');
    expect(stderr()).toContain('replace any partial output');
    expect(stderr()).not.toContain('resume with --cursor');
  });

  it('shows a live cursor on failure after an empty page without reporting partial rows', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page([], 'c2', positionMeta)).mockRejectedValueOnce(new Error('Network failed'));
    expect(await exitOf('insider-trades', 'positions', 'AAPL', '--all', '--jq', '.data[]')).toBe(1);
    expect(out).toEqual([]);
    expect(stderr()).toContain('--cursor c2 --snapshot pin-A');
  });

  it('rejects a continuation that reports a changed expiry before emitting its rows', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([resolved], 'c2', positionMeta))
      .mockResolvedValueOnce(page([unresolved], null, { ...positionMeta, snapshot: 'pin-B', snapshot_expires_at: '2026-12-03T12:00:00.000Z' }));
    expect(await exitOf('insider-trades', 'positions', 'AAPL', '--all')).toBe(7);
    expect(out.map(line => JSON.parse(line))).toEqual([resolved]);
    expect(stderr()).toContain('changed or omitted the snapshot expiry');
  });

  it('refuses a Link-only continuation instead of allowing an unpinned request', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ data: [resolved], has_more: true, next_cursor: null, meta: positionMeta }, 200, {
      Link: '</v1/insider-positions?company=AAPL>; rel="next"',
    }));
    expect(await exitOf('insider-trades', 'positions', 'AAPL', '--all')).toBe(7);
    expect(query()).toHaveLength(1);
    expect(stderr()).toContain('missing its pinned continuation cursor');
  });

  it('labels every Positions exclusion reason in the API contract', () => {
    const spec = JSON.parse(readFileSync(new URL('../../openapi.json', import.meta.url), 'utf8'));
    expect(Object.keys(POSITION_REASON_LABELS).sort()).toEqual(spec.components.schemas.InsiderPositionReason.enum.sort());
  });

  it('avoids a conclusively empty table when coverage is incomplete', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page([], null, positionMeta));
    await run('insider-trades', 'positions', 'AAPL', '--output', 'table');
    expect(out).toEqual([]);
    expect(stderr()).toContain('Position coverage is incomplete.');
    expect(stderr()).toContain('Unresolved matches across the filter: 1');
  });
});

describe('webhook command surface', () => {
  it('registers the eight contract actions and exposes the webhook query flag in help and completion', () => {
    const operations = loadManifest().operations.filter(operation => operation.group === 'webhooks');
    expect(operations.map(operation => operation.action).sort()).toEqual(['create', 'delete', 'deliveries', 'get', 'list', 'rotate-secret', 'test', 'update']);
    const alerts = createProgram().commands.find(command => command.name() === 'alerts')!.commands.find(command => command.name() === 'list')!;
    expect(alerts.helpInformation()).toContain('--webhook-id');
    expect(completionTable(createProgram()).get('alerts list')).toContain('--webhook-id');
    expect(alerts.helpInformation()).not.toContain(retiredInputs.flag);
  });

  it.each([
    [['list'], 'GET', '/v1/webhooks'],
    [['get', 'whk_one'], 'GET', '/v1/webhooks/whk_one'],
    [['deliveries', 'whk_one'], 'GET', '/v1/webhooks/whk_one/deliveries'],
    [['create', '--url', 'https://example.com/hook'], 'POST', '/v1/webhooks'],
    [['update', 'whk_one', '--url', 'https://example.com/hook'], 'PATCH', '/v1/webhooks/whk_one'],
    [['delete', 'whk_one'], 'DELETE', '/v1/webhooks/whk_one'],
    [['rotate-secret', 'whk_one'], 'POST', '/v1/webhooks/whk_one:rotate-secret'],
    [['test', 'whk_one'], 'POST', '/v1/webhooks/whk_one:test'],
  ])('dispatches %j', async (args, method, path) => {
    vi.mocked(fetch).mockImplementation(async () => json({ data: [], id: 'whk_one' }));
    await atTerminal(true, () => run('webhooks', ...args, '--json'));
    expect(prompt).toHaveBeenCalledTimes(['delete', 'rotate-secret', 'test'].includes(args[0] ?? '') ? 1 : 0);
    expect(calls()[0]?.url).toBe(`https://api.example.com${path}`);
    expect(calls()[0]?.init?.method ?? 'GET').toBe(method);
  });

  it('rejects the former group and flag', async () => {
    const program = createProgram().exitOverride().configureOutput({ writeErr: line => { err.push(line); } });
    await expect(program.parseAsync(['node', 'invd', retiredInputs.command, 'list'])).rejects.toMatchObject({ code: 'commander.unknownCommand' });
    const second = createProgram().exitOverride().configureOutput({ writeErr: line => { err.push(line); } });
    await expect(second.parseAsync(['node', 'invd', 'alerts', 'list', retiredInputs.flag, 'whk_one'])).rejects.toMatchObject({ code: 'commander.unknownOption' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('prints a one-time secret in JSON', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ id: 'whk_one', secret: 'whsec_once' }, 201));
    await run('webhooks', 'create', '--url', 'https://example.com/hook', '--json');
    expect(JSON.parse(out.join('\n'))).toMatchObject({ secret: 'whsec_once' });
    expect(calls()[0]?.url).toBe('https://api.example.com/v1/webhooks');
  });
});

describe('requests', () => {
  it('invd financials AAPL --statement … --view detailed --limit 4 --json hits getStandardizedFinancialsDetailed', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page([{ fiscal_year: 2026 }]));
    await run('financials', 'AAPL', '--statement', 'income-statement', '--period', 'quarterly', '--view', 'detailed', '--limit', '4', '--json');
    expect(calls()).toHaveLength(1);
    expect(calls()[0]?.url).toBe('https://api.example.com/v1/financials/standardized/detailed?company=AAPL&statement=income-statement&period=quarterly&limit=4');
    expect(JSON.parse(out.join('\n'))).toMatchObject({ data: [{ fiscal_year: 2026 }] });
  });

  it('lists Financials renderings with exact scope and cursor without changing the selector grammar', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page([{ accession: 'rendering-A', form: null }]));
    await run('filings', 'financials', 'AAPL', '--basis', 'as_reported', '--statement', 'income-statement', '--period', 'quarterly', '--cursor', 'page-2', '--json');
    const url = new URL(calls()[0]?.url ?? '');
    expect(url.pathname).toBe('/v1/financials/filings');
    expect(Object.fromEntries(url.searchParams)).toEqual({ company: 'AAPL', basis: 'as_reported', statement: 'income-statement', period: 'quarterly', cursor: 'page-2' });
    expect(JSON.parse(out.join('\n')).data).toEqual([{ accession: 'rendering-A', form: null }]);
    vi.mocked(fetch).mockResolvedValueOnce(page([]));
    await run('financials', 'AAPL', '--basis', 'as-reported', '--view', 'summary', '--filing', 'rendering-A', '--json');
    const selected = new URL(calls()[1]?.url ?? '');
    expect(selected.pathname).toBe('/v1/financials/as-reported');
    expect(selected.searchParams.get('filing')).toBe('rendering-A');
    expect(selected.searchParams.has('as_of')).toBe(false);
  });

  it('walks every inventory page preserving scope and incomplete coverage', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ accession: 'original-A', form: null }], 'next', { coverage: { state: 'partial' } }))
      .mockResolvedValueOnce(page([{ accession: 'restatement-B', form: '10-K/A' }], null, { coverage: { state: 'partial' } }));
    await run('filings', 'financials', 'AAPL', '--basis', 'standardized', '--period', 'annual', '--all');
    expect(out.map((line) => JSON.parse(line).accession)).toEqual(['original-A', 'restatement-B']);
    expect(Object.fromEntries(new URL(calls()[1]?.url ?? '').searchParams)).toEqual({ company: 'AAPL', basis: 'standardized', period: 'annual', cursor: 'next' });
    expect(err.join('\n')).toContain('partial');
  });

  it.each(['jsonl', 'csv'])('renders nullable inventory metadata with %s output', async (format) => {
    vi.mocked(fetch).mockResolvedValueOnce(page([{ accession: 'rendering-A', form: null }]));
    await run('filings', 'financials', 'AAPL', '--basis', 'standardized', '--period', 'annual', '--output', format);
    expect(out.join('\n')).toContain('rendering-A');
    expect(out.join('\n')).not.toContain('undefined');
  });

  it('keeps complete-empty inventory distinct from a refused read', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page([], null, { coverage: { state: 'complete' } }));
    await run('filings', 'financials', 'AAPL', '--basis', 'standardized', '--period', 'annual', '--json');
    expect(JSON.parse(out.join('\n')).data).toEqual([]);
    vi.mocked(fetch).mockResolvedValueOnce(json({ title: 'Plan', detail: 'Lite required', code: 'plan_required' }, 403));
    expect(await exitOf('filings', 'financials', 'AAPL', '--basis', 'standardized', '--period', 'annual')).toBe(6);
    expect(err.join('\n')).toContain('Lite required');
  });

  it('retains loaded inventory rows and a resume cursor after a later refusal', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ accession: 'original-A', form: null }], 'failed-page'))
      .mockResolvedValueOnce(json({ title: 'Bad cursor', detail: 'Restart traversal', code: 'cursor_mismatch' }, 400));
    expect(await exitOf('filings', 'financials', 'AAPL', '--basis', 'standardized', '--period', 'annual', '--all')).toBe(7);
    expect(out).toEqual(['{"accession":"original-A","form":null}']);
    expect(err.join('\n')).toContain('resume with --cursor failed-page');
  });

  it('several companies + one fiscal year and quarter is one call (period implied, said on stderr)', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page([]));
    await run('financials', 'AAPL', 'MSFT', '--fiscal-year', '2026', '--fiscal-quarter', '3', '--json');
    expect(calls()).toHaveLength(1);
    const url = new URL(calls()[0]?.url ?? '');
    expect(url.pathname).toBe('/v1/financials/standardized');
    expect(Object.fromEntries(url.searchParams)).toEqual({ company: 'AAPL,MSFT', fiscal_year: '2026', fiscal_quarter: '3', period: 'quarterly' });
    expect(err.join('\n')).toContain('--period quarterly assumed');
  });

  it.each([
    ['list', '/v1/segments'],
    ['list-detailed', '/v1/segments/detailed'],
  ])('invd segments %s sends category, statement metric and link filters independently', async (action, path) => {
    const categoryIds = 'seg_operating_income_business_segment,seg_total_assets_business_segment';
    const args = ['segments', action, 'AMZN', '-p', 'annual'];
    vi.mocked(fetch).mockImplementation(async () => page([]));
    await run(...args, '--segment-id', categoryIds, '--metric', 'is_operating_income', '--follow-links', '--json');
    await run(...args, '--no-follow-links', '--json');
    await run(...args, '--json');

    const urls = calls().map(call => new URL(call.url));
    expect(urls.map(url => url.pathname)).toEqual([path, path, path]);
    expect(urls.map(url => Object.fromEntries(url.searchParams))).toEqual([
      { company: 'AMZN', period: 'annual', segment_id: categoryIds, metric: 'is_operating_income', follow_links: 'true' },
      { company: 'AMZN', period: 'annual', follow_links: 'false' },
      { company: 'AMZN', period: 'annual' },
    ]);
  });

  it('all six financials variants accept --reported-only while --display-sign stays as-reported only', async () => {
    const variants = [
      ['standardized', 'summary', '/v1/financials/standardized'],
      ['standardized', 'detailed', '/v1/financials/standardized/detailed'],
      ['standardized', 'presentation', '/v1/financials/standardized/presentation'],
      ['as-reported', 'summary', '/v1/financials/as-reported'],
      ['as-reported', 'detailed', '/v1/financials/as-reported/detailed'],
      ['as-reported', 'presentation', '/v1/financials/as-reported/presentation'],
    ] as const;

    for (const [basis, view, expectedPath] of variants) {
      vi.mocked(fetch).mockResolvedValueOnce(page([]));
      await run('financials', 'AAPL', '--basis', basis, '--view', view, '--reported-only', '--period', 'annual', '--json');
      const url = new URL(calls().at(-1)!.url);
      expect(url.pathname).toBe(expectedPath);
      expect(url.searchParams.get('reported_only')).toBe('true');
    }

    for (const view of ['summary', 'detailed', 'presentation'] as const) {
      vi.mocked(fetch).mockResolvedValueOnce(page([]));
      await run('financials', 'AAPL', '--basis', 'as-reported', '--view', view, '--display-sign', 'cash_flow_direction', '--period', 'annual', '--json');
      expect(new URL(calls().at(-1)!.url).searchParams.get('display_sign')).toBe('cash_flow_direction');

      err = [];
      expect(await exitOf('financials', 'AAPL', '--basis', 'standardized', '--view', view, '--display-sign', 'cash_flow_direction', '--period', 'annual')).toBe(2);
      expect(err.join('\n')).toContain('--display-sign applies to --basis as-reported only');
    }
  });

  describe('canonical proof, quality, selectors and CSV stability (Task 50)', () => {
    it('helpFooter covers all six financials variants and lists diverging variant fields when present', () => {
      const manifest = loadManifest();
      const finOps = manifest.operations.filter(op => op.group === 'financials' && op.action === '');
      expect(finOps).toHaveLength(6);
      const footer = helpFooter(finOps);
      for (const label of [
        'standardized/summary', 'standardized/detailed', 'standardized/presentation',
        'as-reported/summary', 'as-reported/detailed', 'as-reported/presentation',
      ]) {
        expect(footer).toContain(label);
      }
      expect(footer).toContain('Fields (--json a,b):');

      // When variants have differing fields, every variant is listed instead of only operations[0]
      const diverged = finOps.map((op, index) => (index === 5 ? { ...op, fields: [...op.fields, 'variant_only'] } : op));
      const divergedFooter = helpFooter(diverged);
      expect(divergedFooter).toContain('as-reported/presentation:');
      expect(divergedFooter).toContain('variant_only');

      const finCmd = createProgram().commands.find(command => command.name() === 'financials');
      const help = finCmd?.helpInformation() ?? '';
      expect(help).toContain('--reported-only');
      expect(help).toContain('--display-sign');
    });

    it('validates local --json paths separately from API-backed --fields and rejects removed legacy fields', async () => {
      // Local --json rejects removed legacy fields before HTTP
      for (const [args, legacyField] of [
        [['financials', 'AAPL', '--basis', 'standardized', '--view', 'detailed', '-p', 'annual'], 'statements.income_statement.facts.is_total_revenue.derived'],
        [['financials', 'AAPL', '--basis', 'as-reported', '--view', 'detailed', '-p', 'annual'], 'statements.income_statement.facts.us_gaap_Revenues.formula_str'],
        [['metrics', 'explain', 'fact-1'], 'derived'],
        [['metrics', 'explain', 'fact-1'], 'formula_str'],
        [['metrics', 'explain', 'fact-1'], 'formula.members'],
      ] as const) {
        err = [];
        expect(await exitOf(...args, '--json', legacyField)).toBe(2);
        expect(err.join('\n')).toContain(legacyField);
      }
      expect(fetch).not.toHaveBeenCalled();

      // Local --json accepts indexed nested operands and dimensional member_facts separately
      const nestedProof = {
        version: 1,
        method: 'duration_weighted_residual',
        quality: 'estimated',
        source_kind: 'calculation',
        proof_status: 'complete',
        reason_codes: ['duration_weighted_q4'],
        operands: [
          {
            ref: 'fy', raw_value: '1804000000', contribution: '7157173913.04', quality: 'reported',
            source_cell: { version_ref: 'ver-fy', table: 'income', row: 'Basic shares', column: 'FY2025', printed_text: '1,804,000', scale: 1000 },
          },
          {
            ref: 'nine_m', raw_value: '1815000000', contribution: '-5385815217.39', quality: 'calculated',
            nested_proof: {
              version: 1, method: 'sum', quality: 'calculated', source_kind: 'calculation', proof_status: 'complete',
              operands: [{ ref: 'q1_q3', raw_value: '1815000000', contribution: '1815000000', quality: 'reported' }],
            },
          },
        ],
      };
      const arDetailedRow = {
        fiscal_year: 2025, fiscal_quarter: 4, period: 'quarterly', period_end: '2025-12-31', currency: 'USD',
        statements: {
          income_statement: {
            facts: {
              'us-gaap:Revenues': { value: 100, quality: 'reported', source_kind: 'xbrl', proof_status: 'complete', reason_codes: [], formula: null },
              'us-gaap:WeightedAverageShares': { value: 1771358696, quality: 'estimated', source_kind: 'calculation', proof_status: 'complete', reason_codes: ['duration_weighted_q4'], formula: nestedProof },
              'us-gaap:LegacyUnknown': { value: 42, quality: null, source_kind: null, proof_status: 'unavailable', reason_codes: ['incomplete_proof'], formula: null },
            },
            member_facts: [{
              key: 'ProductMember', concept: 'us-gaap:Revenues', dimensions: [{ axis: 'ProductOrServiceAxis', member: 'iPhoneMember' }],
              value: 60, quality: 'reported', source_kind: 'xbrl', proof_status: 'complete', reason_codes: [],
            }],
          },
        },
      };
      out = [];
      vi.mocked(fetch).mockResolvedValueOnce(page([arDetailedRow]));
      await run(
        'financials', 'AAPL', '--basis', 'as-reported', '--view', 'detailed', '-p', 'quarterly', '--json',
        'statements.income_statement.facts.us-gaap:WeightedAverageShares.formula.operands.1.contribution,statements.income_statement.facts.us-gaap:WeightedAverageShares.formula.operands.1.nested_proof.operands.0.raw_value,statements.income_statement.facts.us-gaap:LegacyUnknown.quality,statements.income_statement.member_facts.0.dimensions.0.member',
      );
      expect(JSON.parse(out.join('\n')).data[0]).toEqual({
        'statements.income_statement.facts.us-gaap:WeightedAverageShares.formula.operands.1.contribution': '-5385815217.39',
        'statements.income_statement.facts.us-gaap:WeightedAverageShares.formula.operands.1.nested_proof.operands.0.raw_value': '1815000000',
        'statements.income_statement.facts.us-gaap:LegacyUnknown.quality': null,
        'statements.income_statement.member_facts.0.dimensions.0.member': 'iPhoneMember',
      });

      // API-backed --fields forwards to the server without local rewrite and surfaces server 400 as exit 2
      vi.mocked(fetch).mockResolvedValueOnce(json({ title: 'Invalid parameter', code: 'invalid_parameter', detail: 'Unknown field: derived' }, 400));
      err = [];
      expect(await exitOf('financials', 'AAPL', '-p', 'annual', '--fields', 'derived', '--json')).toBe(2);
      expect(new URL(calls().at(-1)!.url).searchParams.get('fields')).toBe('derived');
      expect(err.join('\n')).toContain('Unknown field: derived');
    });

    it('dispatches metrics explain with max_depth, max_members, as_of, filing and renders quality/proof_status', async () => {
      const explanation = {
        fact_id: 'fact-eps-1', metric_id: 'is_eps_diluted', value: 2.15, unit: 'USD/shares', currency: 'USD',
        quality: 'estimated', source_kind: 'calculation', proof_status: 'complete', reason_codes: ['estimated_share_count'],
        formula: { version: 1, method: 'ratio', quality: 'estimated', operands: [{ ref: 'ni', contribution: '2.15' }] },
      };
      vi.mocked(fetch).mockResolvedValueOnce(json(explanation));
      await run('metrics', 'explain', 'fact-eps-1', '--max-depth', '4', '--max-members', '50', '--as-of', '2026-05-01', '--output', 'table');
      const url = new URL(calls()[0]!.url);
      expect(url.pathname).toBe('/v1/facts/fact-eps-1');
      expect(Object.fromEntries(url.searchParams)).toEqual({ max_depth: '4', max_members: '50', as_of: '2026-05-01' });
      const table = out.join('\n');
      expect(table).toContain('fact-eps-1');
      expect(table).toContain('estimated');
      expect(table).toContain('complete');

      // Explicit --filing selector and null quality (never classified as reported)
      out = [];
      vi.mocked(fetch).mockResolvedValueOnce(json({ ...explanation, quality: null, proof_status: 'unavailable', reason_codes: ['missing_proof'] }));
      await run('metrics', 'explain', 'fact-eps-1', '--filing', '0000320193-26-000026', '--plain');
      expect(new URL(calls()[1]!.url).searchParams.get('filing')).toBe('0000320193-26-000026');
      expect(out.join('\n')).not.toContain('reported');
    });

    it('preserves incompatible document version refusals without fallback', async () => {
      vi.mocked(fetch).mockResolvedValueOnce(json({
        title: 'Conflict', status: 409, code: 'incompatible_document_version',
        detail: 'Document version does not match the requested filing.',
      }, 409));
      expect(await exitOf('documents', 'get', 'ver_incompatible', '--json')).toBe(1);
      expect(err.join('\n')).toContain('Document version does not match the requested filing.');
      expect(calls()).toHaveLength(1);
    });

    it('keeps schema-stable CSV headers across pages even when reason_codes or unavailable first appear on page two', async () => {
      const page1Row = {
        company: { ticker: 'AAPL', cik: '0000320193' },
        fiscal_year: 2026, fiscal_quarter: 4, period: 'annual',
        period_start: '2025-10-01', period_end: '2026-09-30',
        calendar_year: 2026, calendar_quarter: 3,
        ratios: { ratio_gross_margin_pct: 46.2 },
        quality: { ratio_gross_margin_pct: 'calculated' },
      };
      const page2Row = {
        company: { ticker: 'AAPL', cik: '0000320193' },
        fiscal_year: 2025, fiscal_quarter: 4, period: 'annual',
        period_start: '2024-10-01', period_end: '2025-09-30',
        calendar_year: 2025, calendar_quarter: 3,
        ratios: { ratio_gross_margin_pct: 45.1 },
        quality: { ratio_gross_margin_pct: 'estimated' },
        reason_codes: { ratio_gross_margin_pct: ['estimated_share_count'] },
        unavailable: { ratio_pe: { reason: 'missing_price', category: 'valuation' } },
      };
      vi.mocked(fetch)
        .mockResolvedValueOnce(page([page1Row], 'p2'))
        .mockResolvedValueOnce(page([page2Row], null));
      await run('metrics', 'ratios', 'AAPL', '-p', 'annual', '--all', '--yes', '--output', 'csv');
      const lines = out.join('\n').split('\n');
      const header = lines[0]?.split(',') ?? [];
      expect(header).toContain('quality');
      expect(header).toContain('reason_codes');
      expect(header).toContain('unavailable');
      expect(lines[2]).toContain('estimated_share_count');
      expect(lines[2]).toContain('missing_price');
    });

    it('handles foreign listed controls ASML (US GAAP, EUR) and SPOT (IFRS, EUR, 6-K) separately by company', async () => {
      const asmlRow = {
        company: { ticker: 'ASML', cik: '0000937966' },
        fiscal_year: 2025, fiscal_quarter: 4, period: 'annual', period_end: '2025-12-31', currency: 'EUR',
        source: { form: '20-F', accession: '0000937966-26-000010' },
        statements: { income_statement: { facts: { is_total_revenue: { value: 28263000000, quality: 'reported', source_kind: 'xbrl', unit_kind: 'money', currency: 'EUR', scale: 1000000 } } } },
      };
      const spotRow = {
        company: { ticker: 'SPOT', cik: '0001639920' },
        fiscal_year: 2025, fiscal_quarter: 2, period: 'quarterly', period_end: '2025-06-30', currency: 'EUR',
        source: { form: '6-K', accession: '0001639920-25-000042' },
        statements: { income_statement: { facts: { is_total_revenue: { value: 4190000000, quality: 'reported', source_kind: 'html', unit_kind: 'money', currency: 'EUR', scale: 1000000 } } } },
      };
      vi.mocked(fetch).mockResolvedValueOnce(page([asmlRow])).mockResolvedValueOnce(page([spotRow]));
      await run('financials', 'ASML', '-p', 'annual', '--as-of', '2026-04-01', '--json');
      const asmlOut = JSON.parse(out.pop() ?? '');
      expect(new URL(calls()[0]!.url).searchParams.get('company')).toBe('ASML');
      expect(asmlOut.data[0].currency).toBe('EUR');
      expect(asmlOut.data[0].source.form).toBe('20-F');

      await run('financials', 'SPOT', '-p', 'quarterly', '--filing', '0001639920-25-000042', '--json');
      const spotOut = JSON.parse(out.pop() ?? '');
      expect(new URL(calls()[1]!.url).searchParams.get('company')).toBe('SPOT');
      expect(spotOut.data[0].currency).toBe('EUR');
      expect(spotOut.data[0].source.form).toBe('6-K');
      expect(spotOut.data[0].statements.income_statement.facts.is_total_revenue.source_kind).toBe('html');
    });

    it('Screen never resolves an offering and rejects offering flags before HTTP', async () => {
      const program = createProgram().exitOverride().configureOutput({ writeErr: line => { err.push(line); } });
      await expect(program.parseAsync(['node', 'invd', 'screen', '--ipo-id', 'r-0001234567-333-299903'])).rejects.toMatchObject({
        code: 'commander.unknownOption',
      });
      expect(fetch).not.toHaveBeenCalled();
      const screenOp = loadManifest().operations.find(op => op.operationId === 'screenCompanies');
      expect(screenOp?.params.some(param => param.name.includes('ipo'))).toBe(false);
      expect(screenOp?.body?.fields.some(field => field.flag.includes('ipo'))).toBe(false);
    });
  });

  it("a group's list is its default: invd filings AAPL --form 10-K; --no-<flag> sends false; dotted filters", async () => {
    vi.mocked(fetch).mockImplementation(async () => page([]));
    await run('filings', 'AAPL', '--form', '10-K', '--filed-at-gte', '2025-01-01', '--json');
    expect(calls()[0]?.url).toBe('https://api.example.com/v1/filings?symbol=AAPL&form=10-K&filed_at.gte=2025-01-01');
    await run('ipos', '--no-is-spac', '--json');
    expect(calls()[1]?.url).toContain('is_spac=false');
  });

  it('a member id is the positional and goes in the path, encoded', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ accession: '0000320193-26-000026' }));
    await run('filings', 'get', '0000320193-26-000026', '--json');
    expect(calls()[0]?.url).toBe('https://api.example.com/v1/filings/0000320193-26-000026');
  });

  it.each(['pause', 'resume'])("invd alert-users %s percent-encodes the end user's id in the action path (/ : space @)", async (verb) => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ external_user_id: 'org/a:b c@x', status: verb === 'pause' ? 'paused' : 'active' }));
    await run('alert-users', verb, 'org/a:b c@x', '--json');
    expect(calls()).toHaveLength(1);
    // encodeURIComponent: a raw `/` or `:` would end the segment or read as the action; the server decodes it.
    expect(calls()[0]?.url).toBe(`https://api.example.com/v1/alert-users/org%2Fa%3Ab%20c%40x:${verb}`);
    expect(calls()[0]?.init?.method).toBe('POST');
  });

  it('invd events transcript NVDA 2026Q3 resolves the event through GET /v1/events and says so', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ event_id: 'ev-1' }]))
      .mockResolvedValueOnce(json({ event: { event_id: 'ev-1' }, turns: [] }));
    await run('events', 'transcript', 'NVDA', '2026Q3', '--json');
    expect(calls().map(call => call.url)).toEqual([
      'https://api.example.com/v1/events?company=NVDA&fiscal_year=2026&fiscal_quarter=3&limit=1',
      'https://api.example.com/v1/events/ev-1/transcript',
    ]);
    expect(err.join('\n')).toContain('resolved NVDA 2026Q3 → event ev-1');
  });

  it('invd alerts list filters by symbol and webhook (Data API 7.1: --symbol / -s, --webhook-id / -d)', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page([{ id: 'alt_1' }])).mockResolvedValueOnce(page([{ id: 'alt_1' }]));
    await run('alerts', 'list', '--symbol', 'AAPL', '--webhook-id', 'whk_1', '--json');
    await run('alerts', 'list', '-s', 'msft', '-d', 'whk_2', '--json');
    expect(calls().map(call => call.url)).toEqual([
      'https://api.example.com/v1/alerts?symbol=AAPL&webhook_id=whk_1',
      'https://api.example.com/v1/alerts?symbol=msft&webhook_id=whk_2',
    ]);
  });

  it('body flags (one object deep) over --body, the header parameter, POST', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ id: 'alt_1' }));
    await run('alerts', 'create', '--body', '{"trigger":{"mode":"once"}}', '--type', 'filing', '--ciks', '0000320193,0000789019', '--idempotency-key', 'k-1', '--json');
    const [call] = calls();
    expect(call?.init?.method).toBe('POST');
    expect(JSON.parse(String(call?.init?.body))).toEqual({ trigger: { mode: 'once' }, type: 'filing', condition: { ciks: ['0000320193', '0000789019'] } });
    expect((call?.init?.headers as Record<string, string>)['Idempotency-Key']).toBe('k-1');
  });

  it('a required body without one is a usage error naming its flags', async () => {
    expect(await exitOf('alerts', 'create')).toBe(2);
    expect(err.join('\n')).toContain('Pass --type <type>');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('a missing required positional or an unknown flag is a usage error (commander, exit 2 in bin)', async () => {
    const program = createProgram();
    program.commands.forEach(command => command.commands.forEach(child => child.exitOverride()));
    await expect(program.parseAsync(['node', 'invd', 'companies', 'get'])).rejects.toMatchObject({ code: 'commander.missingArgument' });
  });
});

describe('--dry-run, confirmation, delete', () => {
  it.each([
    { args: ['news', 'list'], path: '/v1/news', query: {} },
    { args: ['news', 'list', 'AAPL'], path: '/v1/news', query: { company: 'AAPL' } },
    { args: ['news', 'list', '--published-at-gte', '2026-11-25T05:00:00Z'], path: '/v1/news', query: { 'published_at.gte': '2026-11-25T05:00:00Z' } },
    { args: ['search', 'news', 'buyback'], path: '/v1/search/news', query: { q: 'buyback' } },
    { args: ['search', 'news', 'buyback', '--company', 'AAPL,MSFT'], path: '/v1/search/news', query: { q: 'buyback', company: 'AAPL,MSFT' } },
    { args: ['search', 'transcripts', 'gross margin'], path: '/v1/search/transcripts', query: { q: 'gross margin' } },
    { args: ['search', 'transcripts', 'gross margin', '--company', 'AAPL,MSFT'], path: '/v1/search/transcripts', query: { q: 'gross margin', company: 'AAPL,MSFT' } },
  ])('plans $args with exactly the requested scope', async ({ args, path, query }) => {
    await run(...args, '--dry-run', '--output', 'table');
    expect(fetch).not.toHaveBeenCalled();
    const match = /GET (https?:\/\/[^\s]+)/.exec(out.join('\n'));
    expect(match).not.toBeNull();
    const url = new URL(match![1]!);
    expect(url.pathname).toBe(path);
    expect(Object.fromEntries(url.searchParams)).toEqual(query);
  });

  it('invd holders AAPL --source 13f --all --dry-run prints a credit estimate and makes no request', async () => {
    await run('holders', 'AAPL', '--source', '13f', '--all', '--dry-run', '--output', 'table');
    expect(fetch).not.toHaveBeenCalled();
    const text = out.join('\n');
    expect(text).toContain('GET https://api.example.com/v1/holders?symbol=AAPL&source=13f');
    expect(text).toContain('base credits estimate: 1 × pages');
    expect(text).toContain('dry run: no request was sent');
  });

  it.each(['list', 'holdings'])('invd insider-trades %s --owner <cik> needs no company: owner=, no company=', async (action) => {
    const path = action === 'list' ? '/v1/insider-trades' : '/v1/insider-holdings';
    await run('insider-trades', action, '--owner', '0001214156', '--dry-run', '--output', 'table');
    expect(fetch).not.toHaveBeenCalled();
    expect(out.join('\n')).toContain(`GET https://api.example.com${path}?owner=0001214156`);

    vi.mocked(fetch).mockResolvedValueOnce(page([]));
    await run('insider-trades', action, '--owner', '0001214156', '--json');
    const url = new URL(calls()[0]?.url ?? '');
    expect(url.pathname).toBe(path);
    expect(url.searchParams.get('owner')).toBe('0001214156');
    expect(url.searchParams.has('company')).toBe(false);
  });

  it.each([
    ['instruments', 'all', '/v1/instruments?is_active=all'],
    ['funds', 'false', '/v1/funds?is_active=false'],
  ])('invd %s list --is-active %s plans the value; no flag sends nothing (the API default)', async (group, value, request) => {
    await run(group, 'list', '--is-active', value, '--dry-run', '--output', 'table');
    expect(fetch).not.toHaveBeenCalled();
    expect(out.join('\n')).toContain(`GET https://api.example.com${request}`);

    vi.mocked(fetch).mockResolvedValueOnce(page([]));
    await run(group, 'list', '--json');
    expect(new URL(calls()[0]?.url ?? '').searchParams.has('is_active')).toBe(false);
  });

  it('--is-active takes only true|false|all; --no-is-active is gone (commander, exit 2 in bin)', async () => {
    const program = () => {
      const created = createProgram();
      created.commands.forEach(command => command.commands.forEach(child => child.exitOverride()));
      return created;
    };
    await expect(program().parseAsync(['node', 'invd', 'instruments', 'list', '--is-active', 'yes']))
      .rejects.toMatchObject({ code: 'commander.invalidArgument' });
    await expect(program().parseAsync(['node', 'invd', 'instruments', 'list', '--no-is-active']))
      .rejects.toMatchObject({ code: 'commander.unknownOption' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('invd people list AAPL --include-operators sends include_operators=true; without it nothing', async () => {
    await run('people', 'list', 'AAPL', '--include-operators', '--dry-run', '--output', 'table');
    expect(fetch).not.toHaveBeenCalled();
    expect(out.join('\n')).toContain('GET https://api.example.com/v1/people?company=AAPL&include_operators=true');

    vi.mocked(fetch).mockResolvedValueOnce(page([]));
    await run('people', 'list', 'AAPL', '--json');
    const url = new URL(calls()[0]?.url ?? '');
    expect(url.searchParams.get('company')).toBe('AAPL');
    expect(url.searchParams.has('include_operators')).toBe(false);
  });

  it('invd filings list without a symbol plans the market-wide GET /v1/filings (Data API 12.3); AAPL unchanged', async () => {
    expect(loadManifest().operations.find(o => o.operationId === 'listFilings')?.positional)
      .toEqual({ name: 'symbol', required: false, variadic: 'comma' });
    await run('filings', 'list', '--dry-run', '--output', 'table');
    expect(fetch).not.toHaveBeenCalled();
    const planned = out.join('\n');
    expect(planned).toContain('GET https://api.example.com/v1/filings');
    expect(planned).not.toContain('symbol=');

    out = [];
    await run('filings', 'list', 'AAPL', '--dry-run', '--output', 'table');
    expect(out.join('\n')).toContain('GET https://api.example.com/v1/filings?symbol=AAPL');

    const row = { accession: '0001234567-26-000001', symbol: null, company: null, fund: null, filer: { cik: '0001234567', name: 'Newco Inc', role: 'filer' }, form: 'S-1' };
    vi.mocked(fetch).mockResolvedValueOnce(page([row]));
    await run('filings', 'list', '--json');
    expect(new URL(calls()[0]?.url ?? '').searchParams.has('symbol')).toBe(false);
    expect(JSON.parse(out.at(-1) ?? '{}').data[0]).toMatchObject({ symbol: null, filer: { name: 'Newco Inc' } });
  });

  it('a dry run of a resolved event shows the lookup and the sum', async () => {
    await run('events', 'transcript', 'NVDA', '2026Q3', '--dry-run', '--json');
    const plan = JSON.parse(out.join('\n'));
    expect(plan.steps.map((step: { step: string }) => step.step)).toEqual(['resolve', 'request']);
    expect(plan.steps[1].request).toContain('/v1/events/<event_id>/transcript');
    const byId = new Map(loadManifest().operations.map(operation => [operation.operationId, operation.credits]));
    const bases = [byId.get('listEvents'), byId.get('getTranscript')];
    expect(plan.steps.map((step: { credits: number }) => step.credits)).toEqual(bases);
    expect(plan.credits_estimate).toBe(String(bases.reduce<number>((sum, value) => sum + (value ?? 0), 0)));
    expect(plan.credits_estimate_basis).toBe('base');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('walks a search below the default confirmation threshold without --yes', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ accession: 'a' }], 'next'))
      .mockResolvedValueOnce(page([{ accession: 'b' }]));

    expect(await exitOf('search', 'filings', 'supply', 'chain', '--all', '--no-input')).toBe(0);
    expect(calls()).toHaveLength(2);
    expect(new URL(calls()[1]?.url ?? '').searchParams.get('cursor')).toBe('next');
  });

  it('--all at the confirm_credits threshold needs --yes when nobody can answer', async () => {
    process.env.INVD_CONFIRM_CREDITS = '1';
    expect(await exitOf('search', 'filings', 'supply', 'chain', '--all', '--no-input')).toBe(2);
    const base = loadManifest().operations.find(operation => operation.operationId === 'searchFilings')?.credits;
    expect(err.join('\n')).toContain(`has a base cost of ${base} credit${base === 1 ? '' : 's'} per page. Page count and actual debit may vary.`);
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch).mockResolvedValueOnce(page([{ accession: 'a' }]));
    await run('search', 'filings', 'supply', 'chain', '--all', '--yes');
    expect(calls()[0]?.url).toBe('https://api.example.com/v1/search/filings?q=supply+chain');
  });

  it('a one-time Free trial refusal ends an --all walk without retrying', async () => {
    const refusal = () => json({ code: 'insufficient_credits', detail: 'Free trial credits are exhausted. Subscribe to a paid plan to continue.' }, 402);
    vi.mocked(fetch).mockResolvedValueOnce(refusal());
    expect(await exitOf('companies', 'list', '--all')).toBe(6);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(err.join('\n')).not.toMatch(/month|period|reset|buy credits/i);

    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ ticker: 'AAPL' }], 'next'))
      .mockResolvedValueOnce(refusal());
    expect(await exitOf('companies', 'list', '--all')).toBe(7);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(out.join('\n')).toContain('AAPL');
    expect(err.join('\n')).toContain('Stopped after 1 row(s)');
  });

  it.each([
    ['webhooks', 'delete', 'whk_1'], ['webhooks', 'rotate-secret', 'whk_1'], ['webhooks', 'test', 'whk_1'],
    ['alerts', 'delete', 'alt_1'], ['alerts', 'test', 'alt_1'], ['alert-users', 'delete', 'user_1'], ['scripts', 'delete', 'scr_1'],
  ])('invd %s %s needs a person: --yes, --no-input and a pipe exit 2 and send nothing', async (...args) => {
    for (const flags of [[], ['--yes'], ['--no-input'], ['--yes', '--no-input']]) {
      out = [];
      err = [];
      expect(await exitOf(...args, ...flags, '--json'), flags.join(' ')).toBe(2);
      expect(jsonError()).toMatchObject({ code: 'approval_required', action: 'ask', retryable: false, origin: 'cli' });
      expect(err.join('\n')).toContain('A person has to confirm this in a terminal');
    }
    // --no-input at a terminal still refuses; --yes there still asks.
    expect(await atTerminal(true, () => exitOf(...args, '--no-input'))).toBe(2);
    expect(prompt).not.toHaveBeenCalled();
    expect(await atTerminal(false, () => exitOf(...args, '--yes'))).toBe(2);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(err.join('\n')).toContain('Cancelled; nothing was sent.');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('--dry-run of a delete sends nothing, asks nothing and says a person is needed', async () => {
    await run('webhooks', 'delete', 'whk_1', '--dry-run');
    expect(out.join('\n')).toContain('DELETE https://api.example.com/v1/webhooks/whk_1');
    expect(out.join('\n')).toContain('needs a person at a terminal: It deletes the webhook');
    await run('webhooks', 'delete', 'whk_1', '--dry-run', '--json');
    expect(JSON.parse(out.at(-1) ?? '')).toMatchObject({ dry_run: true, needs_person: expect.stringContaining('deletes the webhook') });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('a confirmed delete is sent once; an empty answer is one JSON object under --json', async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response(null, { status: 204 }));
    await atTerminal(true, () => run('webhooks', 'delete', 'whk_1'));
    expect(calls()[0]?.init?.method).toBe('DELETE');
    expect(prompt.mock.calls[0]).toEqual([expect.stringContaining('It deletes the webhook for good; alerts stop delivering to it. Continue? (y/N)'), process.stderr]);
    expect(err.join('\n')).toContain('Done.');
    expect(out).toEqual([]);
    await atTerminal(true, () => run('webhooks', 'delete', 'whk_1', '--json'));
    expect(out).toEqual(['{"ok":true,"status":204}']);
    expect(calls()).toHaveLength(2);
  });
});

describe('output', () => {
  const rows = [{ ticker: 'AAPL', name: 'Apple Inc.', exchange: 'XNAS', sector: 'Technology', cik: '0000320193', extra: 1 }];

  it.each(['--json', '--fields'])('%s rejects removed nested fields before HTTP with exit 2', async flag => {
    for (const [group, action, id, field] of [
      ['events', 'slides', 'evt_test', 'deck.trust_tier'],
      ['documents', 'get', 'version_test', 'quality.diagnostics'],
    ]) {
      expect(await exitOf(group ?? '', action ?? '', id ?? '', flag, field ?? '')).toBe(2);
      expect(err.join('\n')).toContain(field);
      if (flag === '--json') expect(jsonError()).toMatchObject({ code: 'invalid_parameter', origin: 'cli' });
      out = [];
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(err.join('\n')).not.toContain('Authorization');
  });

  it.each([
    ['guidance', 'NVDA', 'review_status'],
    ['events', 'list', 'capture_status'],
    ['events', 'audio', 'evt_test', 'capture_path'],
    ['events', 'transcript-versions', 'evt_test', 'corrected_by'],
  ])('rejects a removed root selector before HTTP: %s %s', async (...args) => {
    const field = args.pop() ?? '';
    expect(await exitOf(...args, '--json', field)).toBe(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('Guidance refuses --review as an unknown option before HTTP', async () => {
    const program = createProgram().exitOverride().configureOutput({ writeErr: line => { err.push(line); } });
    await expect(program.parseAsync(['node', 'invd', 'guidance', 'NVDA', '--review', 'approved'])).rejects.toMatchObject({ code: 'commander.unknownOption', exitCode: 1 });
    expect(exitCodeOfCommanderError({ code: 'commander.unknownOption', exitCode: 1 })).toBe(2);
    expect(err.join('\n')).toContain("unknown option '--review'");
    expect(fetch).not.toHaveBeenCalled();
    const operation = loadManifest().operations.find(op => op.operationId === 'listGuidance');
    expect(operation?.params.some(param => param.flag === 'review')).toBe(false);
    const guidance = createProgram().commands.find(command => command.name() === 'guidance')?.commands.find(command => command.name() === 'list');
    expect(guidance).toBeDefined();
    expect(guidance?.helpInformation()).not.toContain('--review');
    const completed = completionTable(createProgram()).get('guidance list');
    expect(completed).toBeDefined();
    expect(completed).not.toContain('--review');
  });

  it('retains Guidance values, citations and list envelope, including an empty page', async () => {
    const row = { metric: 'Revenue', confidence: 0.9, cross_validated: true, sources: [{ origin: 'transcript', sentence: 'Revenue will grow.' }] };
    vi.mocked(fetch).mockResolvedValueOnce(page([row], 'next')).mockResolvedValueOnce(page([]));
    await run('guidance', 'NVDA', '--json', 'metric,confidence,cross_validated,sources');
    expect(JSON.parse(out.pop() ?? '')).toEqual({ data: [row], has_more: true, next_cursor: 'next', meta: {} });
    await run('guidance', 'NVDA', '--json', 'sources');
    expect(JSON.parse(out.pop() ?? '')).toMatchObject({ data: [] });
    expect(new URL(calls()[0]?.url ?? '').searchParams.get('company')).toBe('NVDA');
  });

  it('selects an explicit citation index and rejects transparent or noncanonical array paths before HTTP', async () => {
    for (const field of ['sources.origin', 'sources.00.origin']) {
      expect(await exitOf('guidance', 'NVDA', '--json', field)).toBe(2);
      expect(err.join('\n')).toContain(field);
      expect(jsonError().detail).toContain(field);
      out = [];
    }
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch).mockResolvedValueOnce(page([{ sources: [{ origin: 'transcript' }] }]));
    await run('guidance', 'NVDA', '--json', 'sources.0.origin');
    expect(JSON.parse(out.pop() ?? '')).toMatchObject({ data: [{ 'sources.0.origin': 'transcript' }] });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(['--json', '--fields'])('%s retains deck fields and safe printed labels on missing/null quality', async flag => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ deck: { url: 'https://example.com/deck.pdf', source: 'issuer' } }));
    await run('events', 'slides', 'evt_test', flag, 'deck.url', '--output', 'json');
    expect(JSON.parse(out.pop() ?? '')).toEqual({ 'deck.url': 'https://example.com/deck.pdf' });
    for (const quality of [undefined, null, { printed_labels_trusted: null }, { printed_labels_trusted: true }]) {
      vi.mocked(fetch).mockResolvedValueOnce(json({ quality, source: { arbitrary: { value: 3 } } }));
      await run('documents', 'get', 'version_test', flag, 'quality.printed_labels_trusted,source.arbitrary.value', '--output', 'json');
      expect(JSON.parse(out.pop() ?? '')).toEqual({ 'quality.printed_labels_trusted': quality?.printed_labels_trusted ?? null, 'source.arbitrary.value': 3 });
    }
  });

  it('keeps server fields= validation and its problem exit code and redaction', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ title: 'Invalid parameter', detail: 'Unknown fields', code: 'invalid_parameter' }, 400));
    expect(await exitOf('guidance', 'NVDA', '--fields', 'review_status', '--json')).toBe(2);
    expect(new URL(calls()[0]?.url ?? '').searchParams.get('fields')).toBe('review_status');
    expect(err.join('\n')).toContain('invalid_parameter');
    expect([...err, ...out].join('\n')).not.toContain('Authorization');
    expect(jsonError()).toMatchObject({ detail: 'Unknown fields', code: 'invalid_parameter', origin: 'api', exit_code: 2 });
  });

  it('piped: tab-separated rows of the operation columns; the next cursor on stderr', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page(rows, 'c2'));
    await run('companies', '--q', 'apple');
    expect(out).toEqual(['ticker\tname\texchange\tsector\tcik\nAAPL\tApple Inc.\tXNAS\tTechnology\t0000320193']);
    expect(err.join('\n')).toContain('--cursor c2');
  });

  it('--json a,b keeps those fields of each row and the envelope; an unknown field is exit 2 listing the fields', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page(rows, 'c2'));
    await run('companies', '--json', 'ticker,cik');
    expect(JSON.parse(out.join('\n'))).toEqual({ data: [{ ticker: 'AAPL', cik: '0000320193' }], has_more: true, next_cursor: 'c2', meta: {} });
    expect(await exitOf('companies', '--json', 'nope')).toBe(2);
    expect(err.join('\n')).toContain('Fields: cik, ticker');
  });

  it('--output csv / jsonl, --jq', async () => {
    vi.mocked(fetch).mockImplementation(async () => page([{ a: 1, b: 'x,y' }, { a: 2, b: null }]));
    await run('market', 'holidays', '--output', 'csv');
    expect(out.pop()).toBe('a,b\n1,"x,y"\n2,');
    await run('market', 'holidays', '--output', 'jsonl');
    expect(out.pop()).toBe('{"a":1,"b":"x,y"}\n{"a":2,"b":null}');
    await run('market', 'holidays', '--jq', '.data[].a');
    expect(out.pop()).toBe('1\n2');
  });

  it('--all streams every page as JSONL', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ day: '2026-01-01' }], 'c2'))
      .mockResolvedValueOnce(page([{ day: '2026-01-19' }]));
    await run('market', 'holidays', '--all');
    expect(out).toEqual(['{"day":"2026-01-01"}', '{"day":"2026-01-19"}']);
    expect(calls()[1]?.url).toBe('https://api.example.com/v1/market-holidays?cursor=c2');
  });

  it('--all that fails after written rows exits 7 with the resume cursor', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ day: '2026-01-01' }], 'c2'))
      .mockResolvedValueOnce(page([{ day: '2026-01-19' }], 'c3'))
      .mockResolvedValueOnce(json({ title: 'Bad', detail: 'boom', code: 'internal' }, 500));
    expect(await exitOf('market', 'holidays', '--all')).toBe(7);
    expect(out).toHaveLength(2);
    expect(err.join('\n')).toContain('resume with --cursor c3');
  });

  it('--all --jq that fails after printed pages also exits 7 with the resume cursor', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ day: '2026-01-01' }], 'c2'))
      .mockResolvedValueOnce(json({ title: 'Bad', detail: 'boom', code: 'internal' }, 500));
    expect(await exitOf('market', 'holidays', '--all', '--jq', '.data[].day')).toBe(7);
    expect(out).toEqual(['2026-01-01']);
    expect(err.join('\n')).toContain('resume with --cursor c2');
  });

  it('a walk cut by 503s after the first page (retries spent) exits 7 with the cursor, no HTTP number', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page([{ day: '2026-01-01' }], 'c2'));
    for (let attempt = 0; attempt <= 5; attempt += 1) {
      vi.mocked(fetch).mockResolvedValueOnce(json({ title: 'Service unavailable', status: 503, detail: 'Try later', code: 'unavailable', remedy: 'Retry after the number of seconds in Retry-After.' }, 503, { 'Retry-After': '0' }));
    }
    expect(await exitOf('market', 'holidays', '--all')).toBe(7);
    expect(calls()).toHaveLength(7);
    const text = err.join('\n');
    expect(text).toContain('✗ Try later  (unavailable)');
    expect(text).toContain('Stopped after 1 row(s) — resume with --cursor c2');
    // stderr is people's text only: no JSON line, no HTTP status.
    expect(err.filter(line => line.startsWith('{'))).toEqual([]);
    expect(text).not.toContain('503');
  });

  it.each([['SIGINT', 130], ['SIGTERM', 143]] as const)('%s in a walk prints the resume cursor and exits %i', async (signal, code) => {
    const exits: number[] = [];
    vi.mocked(process.exit).mockImplementation(((value?: number) => { exits.push(value ?? 0); }) as never);
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ day: '2026-01-01' }], 'c2'))
      .mockImplementationOnce(async () => {
        process.emit(signal, signal);
        throw new Error('aborted');
      });
    await run('market', 'holidays', '--all');
    expect(exits[0]).toBe(code);
    expect(err.join('\n')).toContain('Stopped after 1 row(s) — resume with --cursor c2');
  });

  it('a coverage that is not complete is a yellow stderr note without an old research through guarantee', async () => {
    expect(coverageNote({ meta: { coverage: { state: 'pending', retry_after_s: 30 } } })).toContain('retry in 30s');
    expect(coverageNote({ meta: { coverage: { state: 'complete' } } })).toBeUndefined();
    vi.mocked(fetch).mockResolvedValueOnce(page([], null, { coverage: { state: 'partial', through: '2026-11-09' } }));
    await run('holders', 'AAPL', '--source', '13f', '--json');
    expect(err.join('\n')).toContain('coverage: partial');
    expect(err.join('\n')).not.toContain('2026-11-09');
    expect(JSON.parse(out.join('\n')).meta.coverage.through).toBe('2026-11-09');
  });

  it.each(['partial', 'complete'])('prints a %s answer latest filing date on stderr while retaining its JSON envelope', async state => {
    const coverage = { state, latest_processed_filing_date: '2026-11-25' };
    const body = { data: [{ id: 'reported-holder' }], has_more: false, next_cursor: null, meta: { coverage } };
    vi.mocked(fetch).mockResolvedValueOnce(json(body));
    await run('holders', 'AAPL', '--source', '13f', '--json');
    expect(calls()).toHaveLength(1);
    expect(JSON.parse(out.join('\n'))).toEqual(body);
    expect(err.join('\n')).toContain('Latest processed filing: 2026-11-25');
    expect(err.join('\n')).not.toContain('through');
  });

  it.each([
    ['filers', 'holdings', '0000004962'],
    ['filers', 'holding-changes', '0000004962'],
    ['holders', 'changes', 'AAPL'],
  ])('suppresses legacy research boundaries for %s %s', async (...args) => {
    vi.mocked(fetch).mockResolvedValueOnce(page([], null, { coverage: { state: 'partial', through: '2026-11-25' } }));
    await run(...args, '--json');
    expect(calls()).toHaveLength(1);
    expect(err.join('\n')).toContain('coverage: partial');
    expect(err.join('\n')).not.toContain('through');
  });

  it.each([
    ['holdings', 'pending'],
    ['holding-changes', 'partial'],
  ])('keeps %s %s coverage on stderr without claiming a complete empty table', async (action, state) => {
    const args = ['filers', action, '0001067983', '--period-end', '2026-09-30'];
    const meta = { coverage: { state } };
    for (const flags of [['--output', 'table'], ['--all', '--yes', '--output', 'table']]) {
      vi.mocked(fetch).mockResolvedValueOnce(page([], null, meta));
      await run(...args, ...flags);
      expect(out).toEqual([]);
      expect(err.at(-1)).toContain(`coverage: ${state}`);
    }

    vi.mocked(fetch).mockResolvedValueOnce(page([], null, meta));
    await run(...args, '--json');
    expect(JSON.parse(out.at(-1) ?? '{}')).toEqual({ data: [], has_more: false, next_cursor: null, meta });
    expect(calls()).toHaveLength(3);
  });

  it('still renders a complete empty manager table and populated partial manager table', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([], null, { coverage: { state: 'complete' } }))
      .mockResolvedValueOnce(page([{ security: { symbol: 'AAPL' } }], null, { coverage: { state: 'partial' } }));
    const args = ['filers', 'holdings', '0001067983', '--output', 'table'];
    await run(...args);
    expect(out.at(-1)).toContain('No results.');
    await run(...args);
    expect(out.at(-1)).toContain('AAPL');
    expect(err.at(-1)).toContain('coverage: partial');
  });

  it('keeps latest date omission and explicit null intact in JSON and rejects invalid display dates', async () => {
    for (const coverage of [
      { state: 'partial' },
      { state: 'partial', latest_processed_filing_date: null },
      { state: 'partial', latest_processed_filing_date: '2026-02-30' },
      { state: 'partial', latest_processed_filing_date: '2026-11-25T00:00:00Z' },
    ]) {
      vi.mocked(fetch).mockResolvedValueOnce(page([], null, { coverage }));
      await run('holders', 'AAPL', '--source', '13f', '--json');
      expect(JSON.parse(out.at(-1) ?? '{}').meta.coverage).toEqual(coverage);
    }
    expect(err.join('\n')).not.toContain('Latest processed filing');
    expect(coverageNote({ meta: {} })).toBeUndefined();
  });

  it.each(['nport', 'issuer_file'])('keeps a genuine complete-through boundary for %s separately from a latest filing date', async source => {
    const coverage = { state: 'complete', through: '2026-11-20', latest_processed_filing_date: '2026-11-25' };
    expect(coverageNote({ meta: { coverage } })).toBe('Complete through: 2026-11-20\nLatest processed filing: 2026-11-25');
    vi.mocked(fetch).mockResolvedValueOnce(page([], null, { coverage: { state: 'partial', through: '2026-11-20' } }));
    await run('holders', 'AAPL', '--source', source, '--json');
    expect(calls()).toHaveLength(1);
    expect(err.join('\n')).toContain('Complete through: 2026-11-20');
  });

  it('labels only the overview 13F section date and never its old aggregate research boundary', async () => {
    const meta = {
      coverage: { state: 'partial', through: '2026-11-25' },
      sections: [
        { source: '13f', state: 'partial', as_of: '2026-09-30', latest_processed_filing_date: '2026-11-25' },
        { source: 'nport', state: 'complete', as_of: '2026-08-31', latest_processed_filing_date: '2026-11-24' },
        { source: 'issuer_file', state: 'complete', as_of: '2026-11-28' },
      ],
    };
    vi.mocked(fetch).mockResolvedValueOnce(page([], null, meta));
    await run('holders', 'AAPL', '--json');
    expect(JSON.parse(out.join('\n')).meta).toEqual(meta);
    expect(err.join('\n')).toContain('13F coverage: partial');
    expect(err.join('\n')).toContain('13F latest processed filing: 2026-11-25');
    expect(err.join('\n')).not.toContain('through');
    expect(err.join('\n')).not.toContain('2026-11-24');
    expect(err.join('\n')).not.toContain('Latest processed filing:');
  });

  it.each(['--json', '--all'].flatMap(flag => [undefined, null, []].map(sections => ({ flag, sections }))))(
    'does not attribute legacy aggregate dates to an overview ($flag; sections=$sections)', async ({ flag, sections }) => {
      const meta = {
        coverage: { state: 'partial', through: '2026-11-25', latest_processed_filing_date: '2026-11-25' },
        ...(sections === undefined ? {} : { sections }),
      };
      vi.mocked(fetch).mockResolvedValueOnce(page([{ id: 'reported-holder' }], null, meta));
      await run('holders', 'AAPL', flag);
      expect(calls()).toHaveLength(1);
      expect(err.join('\n')).toContain('coverage: partial');
      expect(err.join('\n')).not.toContain('through');
      expect(err.join('\n')).not.toContain('2026-11-25');
      expect(JSON.parse(out.join('\n'))).toEqual(flag === '--json'
        ? { data: [{ id: 'reported-holder' }], has_more: false, next_cursor: null, meta }
        : { id: 'reported-holder' });
    });

  it('keeps row framing during an all-pages walk and each coverage notice on stderr', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ id: 'first' }], 'page-2', { coverage: { state: 'partial', latest_processed_filing_date: '2026-11-25' } }))
      .mockResolvedValueOnce(page([{ id: 'second' }], null, { coverage: { state: 'complete', latest_processed_filing_date: '2026-11-25' } }));
    await run('holders', 'AAPL', '--source', '13f', '--all');
    expect(out.map(line => JSON.parse(line))).toEqual([{ id: 'first' }, { id: 'second' }]);
    expect(err.filter(line => line.includes('Latest processed filing'))).toHaveLength(2);
    expect(calls()).toHaveLength(2);
  });

  it('keeps explicit JSONL rows and jq selection separate from metadata notices', async () => {
    const meta = { coverage: { state: 'partial', latest_processed_filing_date: '2026-11-25' } };
    vi.mocked(fetch).mockResolvedValueOnce(page([{ id: 'one' }], null, meta));
    await run('holders', 'AAPL', '--source', '13f', '--output', 'jsonl');
    expect(out).toEqual(['{"id":"one"}']);
    vi.mocked(fetch).mockResolvedValueOnce(page([{ id: 'two' }], null, meta));
    await run('holders', 'AAPL', '--source', '13f', '--all', '--jq', '.meta.coverage.latest_processed_filing_date');
    expect(out.at(-1)).toBe('2026-11-25');
    expect(err.filter(line => line.includes('Latest processed filing'))).toHaveLength(2);
    expect(calls()).toHaveLength(2);
  });

  it('a known document without an outline explains its complete empty answer on stderr', async () => {
    const coverage = { state: 'complete', reason: 'no_legacy_outline' };
    expect(coverageNote({ meta: { coverage } })).toBe(`coverage: complete — ${REASON_LABELS.no_legacy_outline}`);
    vi.mocked(fetch).mockResolvedValueOnce(page([], null, { coverage }));
    await run('documents', 'sections', '8be0b759-1a9d-5f89-8308-bd86185f5e1f', '--json');
    expect(err.join('\n')).toContain('this known document has no available item outline');
    expect(err.join('\n')).not.toContain('not in the SEC registry');
  });

  it('invd funds holdings SPY: the table header names source + as-of; the held security is a column', async () => {
    expect(sourceNote({ meta: { source: 'nport', as_of: '2026-09-30', reason: null } })).toBe('source: SEC N-PORT report · as of 2026-09-30');
    expect(sourceNote({ meta: { source: 'issuer_daily', as_of: '2026-11-13', reason: 'single_asset_trust' } })).toContain('holds one asset');
    expect(sourceNote({ meta: { coverage: { state: 'complete' } } })).toBeUndefined();
    const meta = { coverage: { state: 'complete' }, source: 'issuer_daily', as_of: '2026-11-13', reason: null };
    vi.mocked(fetch).mockResolvedValueOnce(page([{ fund: { symbol: 'SPY' }, security: { name: 'NVIDIA CORP', symbol: 'NVDA' }, weight_pct: 7.4, source: 'issuer_daily', as_of: '2026-11-13' }], null, meta));
    await run('funds', 'holdings', 'SPY', '--as-of', '2026-11-13', '--output', 'table');
    const url = new URL(calls()[0]?.url ?? '');
    expect(url.pathname).toBe('/v1/funds/SPY/holdings');
    expect(url.searchParams.get('as_of')).toBe('2026-11-13');
    expect(err.join('\n')).toContain('source: issuer file (daily) · as of 2026-11-13');
    expect(out.join('\n')).toContain('NVIDIA CORP');
    expect(out.join('\n')).toContain('NVDA');
  });

  // Data API 19.0: `Holder` is a union by `source`; a 13dg row is a 5 % holder (percent of class, no value or weight).
  const loopHolder = {
    holder: { name: 'Global Value Investment Corp.', cik: '0001517137' }, source: '13dg', group_size: 6, schedule: '13D',
    percent_of_class: 22.86, shares: 10_870_520, as_of: '2026-11-03', filing_date: '2026-11-05',
    accepted_at: '2026-11-05T16:02:11Z', accession_number: '0001517137-26-000012', filing_url: 'https://www.sec.gov/x',
    details: '/v1/beneficial-ownership?company=LOOP&filer=0001517137',
  };

  it('invd holders LOOP --source 13dg prints the 5 % holder table: schedule and percent of class, not value or weight', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page([loopHolder], null, { coverage: { state: 'complete' }, source: '13dg', coverage_start: '2024-12-18' }));
    await run('holders', 'LOOP', '--source', '13dg', '--output', 'table');
    expect(new URL(calls()[0]?.url ?? '').searchParams.get('source')).toBe('13dg');
    const [header, , row] = out.join('\n').split('\n');
    expect(header?.split(/\s+/).filter(Boolean)).toEqual(['holder.name', 'schedule', 'percent_of_class', 'shares', 'group_size', 'as_of', 'filing_date']);
    expect(row).toContain('Global Value Investment Corp.');
    expect(row).toContain('22.86');
    expect(row).toContain('13D');
    expect(err.join('\n')).toContain('source: current Schedule 13D / 13G filings (5 % holders)');
    // a complete scope states no coverage start
    expect(err.join('\n')).not.toContain('Complete from');
  });

  it('the holders overview adds the percent column and notes only a loading 13D / 13G section', async () => {
    const position = { holder: { name: 'VANGUARD GROUP INC' }, source: '13f', shares: 5_000_000, value_usd: 1e8, weight_pct: 0.1, as_of: '2026-09-30' };
    const sections = (state: string) => [
      { source: '13f', state: 'complete', as_of: '2026-09-30', total: 1, rows: 1, has_more: false },
      { source: '13dg', state, as_of: '2026-11-03', total: 1, rows: 1, has_more: false, coverage_start: '2025-06-02' },
    ];
    vi.mocked(fetch).mockResolvedValueOnce(page([position, loopHolder], null, { coverage: { state: 'partial' }, sections: sections('partial') }));
    await run('holders', 'LOOP', '--output', 'table');
    expect(out.join('\n').split('\n')[0]?.split(/\s+/).filter(Boolean)).toEqual(['holder.name', 'source', 'shares', 'value_usd', 'weight_pct', 'as_of', 'percent_of_class']);
    expect(out.join('\n')).toContain('22.86');
    expect(err.join('\n')).toContain('13D / 13G coverage: partial');
    expect(err.join('\n')).toContain('13D / 13G complete from: 2025-06-02');
    err = [];
    // an ETF's 13dg section is not_covered by design: no note
    vi.mocked(fetch).mockResolvedValueOnce(page([position], null, { coverage: { state: 'complete' }, sections: sections('not_covered') }));
    await run('holders', 'SPY', '--output', 'table');
    expect(err.join('\n')).not.toContain('13D / 13G');
  });

  it('a holders field of either row kind is selectable and listed in --help', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page([loopHolder], null, { source: '13dg' }));
    await run('holders', 'LOOP', '--source', '13dg', '--json', 'holder.name,percent_of_class,schedule');
    expect(JSON.parse(out.join('\n')).data).toEqual([{ 'holder.name': 'Global Value Investment Corp.', percent_of_class: 22.86, schedule: '13D' }]);
    vi.mocked(fetch).mockResolvedValueOnce(page([], null, { source: '13f' }));
    await run('holders', 'NVDA', '--source', '13f', '--json', 'value_usd,weight_pct,accepted_at,acceptance_precision');
    const fields = loadManifest().operations.find(operation => operation.operationId === 'listHolders')?.fields ?? [];
    for (const field of ['value_usd', 'weight_pct', 'accepted_at', 'percent_of_class', 'schedule', 'group_size', 'details']) {
      expect(fields).toContain(field);
    }
  });

  it.each([
    ['beneficial', '/v1/beneficial-ownership'],
    ['sale-notices', '/v1/insider-sale-notices'],
  ])('invd ownership %s without a subject reads the market-wide week and states a partial scope\'s coverage start', async (action, path) => {
    vi.mocked(fetch).mockResolvedValueOnce(page([], null, { coverage: { state: 'partial' }, coverage_start: '2025-02-03' }));
    await run('ownership', action, '--filed-at-gte', '2026-12-01', '--filed-at-lte', '2026-12-07', '--json');
    const url = new URL(calls()[0]?.url ?? '');
    expect(url.pathname).toBe(path);
    expect([...url.searchParams.keys()].sort()).toEqual(['filed_at.gte', 'filed_at.lte']);
    expect(err.join('\n')).toContain('coverage: partial');
    expect(err.join('\n')).toContain('Complete from: 2025-02-03 (earlier filings are still being loaded)');
    expect(coverageNote({ meta: { coverage: { state: 'complete' }, coverage_start: '2024-12-18' } })).toBeUndefined();
  });

  it('invd instruments list --cusip / --isin and invd search filings --exhibit-type send the Data API 19.0 parameters', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ symbol: 'LOOP', cusip: '543518104' }]))
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page([]));
    await run('instruments', 'list', '--cusip', '543518104', '--json');
    await run('instruments', 'list', '--isin', 'US5435181046', '--json');
    await run('search', 'filings', 'Apple Operations', '--symbol', 'AAPL', '--exhibit-type', 'EX-21.1', '--json');
    const [cusip, isin, search] = calls().map(call => new URL(call.url));
    expect(cusip?.searchParams.get('cusip')).toBe('543518104');
    expect(isin?.searchParams.get('isin')).toBe('US5435181046');
    expect(search?.pathname).toBe('/v1/search/filings');
    expect(search?.searchParams.get('exhibit_type')).toBe('EX-21.1');
    expect(search?.searchParams.get('q')).toBe('Apple Operations');
  });

  it('invd funds weights SPY --dimension sector sends the dimension; --json keeps the header off stderr', async () => {
    const meta = { coverage: { state: 'complete' }, source: 'issuer_monthly', as_of: '2026-10-31' };
    vi.mocked(fetch).mockResolvedValueOnce(page([{ dimension: 'sector', bucket: 'Information Technology', weight_pct: 31.2, positions: 68, basis: 'issuer_stated' }], null, meta));
    await run('funds', 'weights', 'SPY', '--dimension', 'sector', '--json');
    const url = new URL(calls()[0]?.url ?? '');
    expect(url.pathname).toBe('/v1/funds/SPY/weights');
    expect(url.searchParams.get('dimension')).toBe('sector');
    expect(err.join('\n')).not.toContain('source:');
    expect(out.join('\n')).toContain('Information Technology');
  });

  it('invd instruments get TQQQ prints the type, structure and datasets first', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({
      symbol: 'TQQQ', name: 'ProShares UltraPro QQQ', type: 'etf', structure: 'registered_fund', exchange: 'XNAS', is_active: true,
      datasets: ['profile', 'filings', 'dividends', 'splits', 'holders', 'fund_holdings', 'fund_weights', 'alerts'],
    }));
    await run('instruments', 'get', 'TQQQ', '--output', 'table');
    expect(calls()[0]?.url).toBe('https://api.example.com/v1/instruments/TQQQ');
    const lines = out.join('\n').split('\n').map(line => line.trim());
    expect(lines[0]).toMatch(/^type\s+etf$/);
    expect(lines[1]).toMatch(/^structure\s+registered_fund$/);
    expect(lines[2]).toMatch(/^datasets\s+profile, filings, dividends, splits, holders, fund_holdings, fund_weights, alerts$/);
  });

  it('invd holders / dividends / funds list send the 7.0 parameters (one held symbol; symbol lists elsewhere)', async () => {
    vi.mocked(fetch).mockImplementation(async () => page([]));
    await run('holders', 'NVDA', '--source', 'nport', '--json');
    await run('holders', 'changes', 'TSLA', '--type', 'sold_out', '--json');
    await run('dividends', 'TQQQ', 'SPY', '--json');
    await run('splits', 'NVDA', '--json');
    await run('funds', 'list', '--type', 'etf', '--json');
    await run('filers', 'holdings', '0001067983', '--json');
    await run('filings', 'holdings', '0001067983-26-000004', '--json');
    expect(calls().map(call => call.url)).toEqual([
      'https://api.example.com/v1/holders?symbol=NVDA&source=nport',
      'https://api.example.com/v1/holder-changes?symbol=TSLA&type=sold_out',
      'https://api.example.com/v1/dividends?symbol=TQQQ%2CSPY',
      'https://api.example.com/v1/splits?symbol=NVDA',
      'https://api.example.com/v1/funds?type=etf',
      'https://api.example.com/v1/filers/0001067983/holdings',
      'https://api.example.com/v1/filings/0001067983-26-000004/holdings',
    ]);
    // ONE held instrument: a second word is a stray argument (usage, exit 2), never a comma list.
    await expect(run('holders', 'NVDA', 'AAPL')).rejects.toThrow("too many arguments for 'list'");
  });

  it('13F period ranges: --period-end-gte / --period-end-lte on the four 13F commands, sent as period_end.gte / .lte', async () => {
    for (const args of [
      ['holders', 'AAPL', '--source', '13f'],
      ['holders', 'changes', 'AAPL', '--filer', '0000102909'],
      ['filers', 'holdings', '0002012383'],
      ['filers', 'holding-changes', '0002012383'],
    ]) {
      vi.mocked(fetch).mockResolvedValueOnce(page([], null, { coverage: { state: 'complete' }, periods: [] }));
      await run(...args, '--period-end-gte', '2026-03-31', '--period-end-lte', '2026-09-30', '--json');
      const url = new URL(calls().at(-1)?.url ?? '');
      expect(url.searchParams.get('period_end.gte'), args.join(' ')).toBe('2026-03-31');
      expect(url.searchParams.get('period_end.lte'), args.join(' ')).toBe('2026-09-30');
      expect(url.searchParams.has('period_end'), args.join(' ')).toBe(false);
    }
  });

  it('names every quarter of a range that is not complete, and a pair with a missing side as comparison unavailable', async () => {
    const periods = [
      { period_end: '2026-09-30', availability: 'complete' },
      { period_end: '2026-06-30', availability: 'complete_empty' },
      { period_end: '2026-03-31', availability: 'quarter_unavailable' },
      { period_end: '2025-12-31', availability: 'pending' },
    ];
    expect(periodsNote({ meta: { periods } })).toBe([
      'range: 4 quarters, newest first; 2 not complete',
      `  2026-03-31: ${PERIOD_AVAILABILITY_LABELS.quarter_unavailable}`,
      `  2025-12-31: ${PERIOD_AVAILABILITY_LABELS.pending}`,
    ].join('\n'));
    const pairs = [
      { period_end: '2026-09-30', prior_period_end: '2026-06-30', availability: 'complete', prior_availability: 'complete' },
      { period_end: '2026-06-30', prior_period_end: '2026-03-31', availability: 'partial', prior_availability: 'quarter_unavailable' },
      { period_end: '2026-03-31', prior_period_end: '2025-12-31', availability: 'partial', prior_availability: 'complete' },
    ];
    expect(periodsNote({ meta: { periods: pairs } })).toBe([
      'range: 3 quarter pairs, newest first; 2 not complete',
      `  2026-06-30 vs 2026-03-31: comparison unavailable (2026-06-30 ${PERIOD_AVAILABILITY_LABELS.partial}; 2026-03-31 ${PERIOD_AVAILABILITY_LABELS.quarter_unavailable})`,
      `  2026-03-31 vs 2025-12-31: comparison partial (2026-03-31 ${PERIOD_AVAILABILITY_LABELS.partial})`,
    ].join('\n'));
    expect(periodsNote({ meta: { coverage: { state: 'complete' } } })).toBeUndefined();
    // On the command: once on stderr (also with --all), the rows on stdout unchanged.
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ security: { symbol: 'AAPL' }, as_of: '2026-09-30' }], 'c1', { coverage: { state: 'partial' }, periods }))
      .mockResolvedValueOnce(page([{ security: { symbol: 'MSFT' }, as_of: '2026-09-30' }], null, { coverage: { state: 'partial' }, periods }));
    await run('filers', 'holdings', '0002012383', '--period-end-gte', '2025-12-31', '--all', '--output', 'table');
    expect(err.filter(line => line.includes('range: 4 quarters'))).toHaveLength(1);
    expect(err.join('\n')).toContain('2026-03-31: unavailable');
    expect(out.join('\n')).toContain('MSFT');
  });

  it('the range note goes to stderr in machine formats too (like the coverage note); stdout keeps meta.periods', async () => {
    const periods = [{ period_end: '2026-03-31', availability: 'quarter_unavailable' }];
    vi.mocked(fetch).mockResolvedValueOnce(page([], null, { coverage: { state: 'partial' }, periods }));
    await run('filers', 'holdings', '0002012383', '--period-end-gte', '2026-03-31', '--json');
    expect(JSON.parse(out.join('\n')).meta.periods).toEqual(periods);
    expect(out.join('\n')).not.toContain('range:');
    expect(err.join('\n')).toContain('range: 1 quarter, newest first; 1 not complete');
  });

  it('every 13F range availability of the contract has a label (MetaPeriod / MetaPeriodPair in openapi.json)', () => {
    const spec = JSON.parse(readFileSync(new URL('../../openapi.json', import.meta.url), 'utf8')) as {
      components: { schemas: Record<string, { properties: Record<string, { enum?: string[] }> }> };
    };
    const values = new Set([
      ...(spec.components.schemas.MetaPeriod?.properties.availability?.enum ?? []),
      ...(spec.components.schemas.MetaPeriodPair?.properties.prior_availability?.enum ?? []),
    ]);
    expect([...values].sort()).toEqual(['complete', 'complete_empty', 'excluded', 'partial', 'pending', 'quarter_unavailable']);
    for (const value of values) expect(PERIOD_AVAILABILITY_LABELS[value], value).toBeTruthy();
  });

  it('every meta.reason value of the contract has a label (the composition / weights enums of openapi.json)', () => {
    const spec = JSON.parse(readFileSync(new URL('../../openapi.json', import.meta.url), 'utf8')) as unknown;
    const reasons = new Set<string>();
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (typeof node !== 'object' || node === null) return;
      const record = node as Record<string, unknown>;
      const meta = (record.properties as Record<string, { properties?: Record<string, { enum?: string[] }> }> | undefined)?.meta;
      for (const value of meta?.properties?.reason?.enum ?? []) reasons.add(value);
      Object.values(record).forEach(visit);
    };
    visit((spec as { paths: unknown }).paths);
    expect([...reasons].sort()).toEqual(['issuer_source_unavailable', 'no_composition', 'single_asset_trust', 'source_stale', 'weights_unavailable']);
    for (const reason of reasons) expect(REASON_LABELS[reason], reason).toBeTruthy();
    expect(sourceNote({ meta: { reason: 'fund_cusip_unknown' } })).toContain('own CUSIP is not known');
  });

  it.each([
    ['holdings', 'invd holders <symbol> --source 13f'],
    ['fund-holdings', 'invd funds holdings <fund>'],
    ['etf-holdings', 'invd funds holdings <fund>'],
    ['etf-weights', 'invd funds weights <fund>'],
  ])('invd %s is gone (invd 8.0) and the error names its replacement', async (removed, replacement) => {
    const program = createProgram();
    let text = '';
    program.configureOutput({ writeErr: (chunk) => { text += chunk; } });
    expect(program.commands.map(command => command.name())).not.toContain(removed);
    await expect(program.parseAsync(['node', 'invd', removed, 'SPY'])).rejects.toThrow(`unknown command '${removed}'`);
    expect(text).toContain(`\`invd ${removed}\` was removed in invd 8.0`);
    expect(text).toContain(replacement);
    expect(text).not.toContain('Did you mean');
  });
});

describe('exit codes from problem codes', () => {
  const problem = (status: number, code: string) => json({ type: 't', title: 'T', status, detail: 'd', code, remedy: 'API remedy.', request_id: 'req_1', docs_url: 'https://x' }, status);

  it.each([
    [400, 'invalid_parameter', 2],
    [400, 'cursor_mismatch', 2],
    [401, 'unauthorized', 4],
    [402, 'insufficient_credits', 6],
    [403, 'plan_required', 6],
    [403, 'excluded', 1],
    [404, 'not_covered', 3],
    [404, 'not_found', 3],
    [500, 'internal', 1],
  ])('%s %s → exit %s', async (status, code, exit) => {
    vi.mocked(fetch).mockResolvedValueOnce(problem(status, code));
    expect(await exitOf('companies', 'get', 'AAPL')).toBe(exit);
    expect(err[0]).toBe(`✗ d  (${code})`);
    expect(err.at(-1)).toBe('  req_1  ·  https://x');
    expect(err.join('\n')).not.toContain(String(status));
  });

  it('prints an ambiguous ticker detail and its CIK remedy on the generated filings command', async () => {
    const detail = 'ABC was the ticker of several delisted registrants: CIK 0000012345 (Old Co), CIK 0000067890 (Other Co).';
    const remedy = 'Send the CIK of the one you mean (company=0000012345).';
    vi.mocked(fetch).mockResolvedValueOnce(json({
      title: 'Not covered', status: 404, code: 'not_covered', detail, remedy,
    }, 404));
    expect(await exitOf('filings', 'ABC')).toBe(3);
    expect(err).toEqual([`✗ ${detail}  (not_covered)`, `  ${remedy}`]);
    expect(out).toEqual([]);
  });

  it('a bare 404 (no problem code) is not found: exit 3', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response('gone', { status: 404 }));
    expect(await exitOf('companies', 'get', 'NOSUCHCO')).toBe(3);
  });

  it('invd filings AAPL --limit 500 is refused before any request, naming the range', async () => {
    expect(await exitOf('filings', 'AAPL', '--limit', '500', '--json')).toBe(2);
    expect(err).toEqual(['✗ --limit expects an integer from 1 to 200 (got "500")', '  Pass --limit as an integer from 1 to 200.']);
    expect(jsonError()).toMatchObject({ errors: [{ param: 'limit', flag: '--limit', reason: 'range', expected: { type: 'integer', minimum: 1, maximum: 200 } }] });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('an API refusal: exit 2, three lines (detail + code, the API remedy, request id + docs), no "400"', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({
      type: 'https://data.invinite.com/docs/errors#invalid_parameter', title: 'Invalid parameter', status: 400,
      detail: 'limit: must be <= 200', code: 'invalid_parameter', param: 'limit',
      errors: [{ param: 'limit', code: 'invalid_parameter', detail: 'limit: must be <= 200' }],
      remedy: 'Pass a limit of at most 200.', request_id: 'req_01JC',
      docs_url: 'https://data.invinite.com/docs/errors#invalid_parameter',
    }, 400));
    expect(await exitOf('filings', 'AAPL', '--limit', '200')).toBe(2);
    expect(err).toEqual([
      '✗ limit: must be <= 200  (invalid_parameter)',
      '  Pass a limit of at most 200.',
      '  req_01JC  ·  https://data.invinite.com/docs/errors#invalid_parameter',
    ]);
  });

  it('several errors[] print one line each, capped at eight, the omitted ones counted; uncovered subjects retain API remedies', async () => {
    const errors = Array.from({ length: 8 }, (_, index) => ({ param: `p${index}`, code: 'invalid_parameter', detail: `p${index}: is invalid` }));
    vi.mocked(fetch).mockResolvedValueOnce(json({ title: 'Invalid parameter', status: 400, detail: 'x', code: 'invalid_parameter', errors, omitted_count: 2, remedy: 'Fix p0.' }, 400));
    expect(await exitOf('filings', 'AAPL')).toBe(2);
    expect(err.slice(0, 9)).toEqual([
      ...errors.map(issue => `✗ ${issue.detail}  (invalid_parameter)`),
      '  … and 2 more',
    ]);
    expect(err[9]).toBe('  Fix p0.');
    err = [];
    vi.mocked(fetch).mockResolvedValueOnce(problem(404, 'not_covered'));
    await exitOf('companies', 'get', 'ZZZZ');
    expect(err[1]).toBe('  API remedy.');
    err = [];
    vi.mocked(fetch).mockResolvedValueOnce(json({ title: 'Not covered', status: 404, code: 'not_covered', detail: 'Unknown subject.' }, 404));
    await exitOf('companies', 'get', 'ZZZZ');
    expect(err[1]).toBe('  Find the company: invd companies list --q <name>');
  });

  it('under --json the problem is the one JSON object on stdout; NO_COLOR prints Error: for ✗', async () => {
    process.env.NO_COLOR = '1';
    try {
      vi.mocked(fetch).mockResolvedValueOnce(problem(404, 'not_found'));
      expect(await exitOf('companies', 'get', 'AAPL', '--json')).toBe(3);
      expect(err[0]).toBe('Error: d  (not_found)');
      expect(jsonError()).toMatchObject({ code: 'not_found', remedy: 'API remedy.', request_id: 'req_1', origin: 'api', exit_code: 3 });
    } finally {
      delete process.env.NO_COLOR;
    }
  });
});

describe('--save', () => {
  it('saves the file a response points to, size and SHA-256 verified', async () => {
    const bytes = Buffer.from('%PDF-1.7 test');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    vi.mocked(fetch)
      .mockResolvedValueOnce(json({ id: 'n1', title: 'T', pdf: { url: 'https://storage.example.com/n1.pdf', sha256, bytes: bytes.length } }))
      .mockResolvedValueOnce(new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/pdf' } }));
    const file = join(mkdtempSync(join(tmpdir(), 'invd-save-')), 'n1.pdf');
    await run('news', 'get', 'n1', '--save', file, '--json', 'title');
    expect(readFileSync(file)).toEqual(bytes);
    expect((calls()[1]?.init?.headers as Record<string, string> | undefined)?.Authorization).toBeUndefined();
    expect(err.join('\n')).toContain(`Saved ${file}`);
  });

  it('a checksum mismatch saves nothing and exits 5', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json({ id: 'n1', pdf: { url: 'https://storage.example.com/n1.pdf', sha256: '0'.repeat(64), bytes: 3 } }))
      .mockResolvedValueOnce(new Response(Buffer.from('abc'), { status: 200 }));
    const file = join(mkdtempSync(join(tmpdir(), 'invd-save-')), 'n1.pdf');
    expect(await exitOf('news', 'get', 'n1', '--save', file)).toBe(5);
  });
});

describe('manifest coverage', () => {
  it('every operation with a download object takes --save; no list does', () => {
    const operations = loadManifest().operations;
    expect(operations.filter(operation => operation.download !== undefined).map(operation => operation.operationId).sort())
      .toEqual(['getAudio', 'getBulkExportDownload', 'getBulkFileDownload', 'getInvestorDocument', 'getNewsItem', 'getSlides', 'getTranscript']);
    expect(operations.some(operation => operation.list && operation.download !== undefined)).toBe(false);
  });
});

describe('US macro generated commands', () => {
  it('discovers all nine operations, preserves market holidays and accepts either series spelling', async () => {
    const macro = loadManifest().operations.filter(o => o.group === 'macro');
    expect(macro).toHaveLength(9);
    const group = createProgram().commands.find(c => c.name() === 'macro');
    for (const op of macro) expect(group?.helpInformation()).toContain(op.action);
    expect(createProgram().helpInformation()).toContain('US inflation');
    expect(loadManifest().operations.find(o => o.operationId === 'listMarketHolidays')?.group).toBe('market');
    for (const args of [['cpi_all_sa'], ['--series', 'cpi_all_sa'], ['cpi_all_sa','--series','cpi_all_sa']]) {
      vi.mocked(fetch).mockResolvedValueOnce(page([{ series_id: 'cpi_all_sa', value: 320, change_1m_pct: null }]));
      await run('macro', 'inflation', ...args, '--reference-date-gte', '2025-01-01', '--json');
      const url = new URL(calls().at(-1)!.url);
      expect(url.pathname).toBe('/v1/macro/inflation');
      expect(url.searchParams.get('series')).toBe('cpi_all_sa');
      expect(url.searchParams.get('reference_date.gte')).toBe('2025-01-01');
    }
    expect(await exitOf('macro','inflation','cpi_all_sa','--series','cpi_core_sa','--json')).not.toBe(0);
    expect(await exitOf('macro','inflation','--series','unrecognized','--json')).not.toBe(0);
    expect(calls()).toHaveLength(3);
  });

  it('completes macro commands and flags and sends the documented raw rule in body-file mode', async () => {
    const shell = completionTable(createProgram());
    expect(shell.get('macro')).toContain('yield-curve-snapshot');
    expect(shell.get('macro labor')).toContain('--series');
    const file = join(mkdtempSync(join(tmpdir(), 'invd-rule-')), 'macro-alert.json');
    const body = {type:'macro', condition:{macro_events:['macro.released','macro.revised'],macro_families:['yield_curve'],
      macro_threshold:{series_id:'treasury_par_y10',field:'value',operator:'gt',value:4}},trigger:{mode:'every_time'},webhook_ids:['whk_macro_test']};
    writeFileSync(file, JSON.stringify(body));
    for (const flags of [['--validate-only'], []]) {
      vi.mocked(fetch).mockResolvedValueOnce(flags.length ? new Response(null,{status:204}) : json({id:'alt_macro',...body},201));
      await run('alerts','create',...flags,'--body-file',file,'--json');
      expect(JSON.parse(String(calls().at(-1)?.init?.body))).toEqual(body);
    }
    for (const [code, param] of [['invalid_parameter','macro_series_ids'], ['invalid_parameter','macro_threshold.field'], ['plan_required','type']]) {
      vi.mocked(fetch).mockResolvedValueOnce(json({title:'Rule refused',detail:'Invalid macro rule',status:code==='plan_required'?403:400,code,param},code==='plan_required'?403:400));
      expect(await exitOf('alerts','create','--body-file',file,'--json')).not.toBe(0);
    }
  });

  it('executes all nine commands and preserves nullable Treasury maturities and weekly dates', async () => {
    const curve = {date:'2025-02-14', agency:'Treasury',m1:4.32,m1_5:null,m2:4.33,m3:4.31,m4:4.28,m6:4.29,y1:4.22,y2:4.26,y3:4.31,y5:4.38,y7:4.44,y10:4.47,y20:4.74,y30:4.69};
    for (const op of loadManifest().operations.filter(o=>o.group==='macro')) {
      const id = op.action === 'inflation' ? 'cpi_all_sa' : op.action === 'gdp' ? 'real_gdp_growth' : 'initial_claims_sa';
      const record = op.action.startsWith('yield-curve') ? curve : {series_id:id, reference_date:'2026-11-14', value:203000,unit:'claims',change_prior:null};
      vi.mocked(fetch).mockResolvedValueOnce(op.list ? page([record]) : json(record));
      await run('macro',op.action,...(op.positional?['--series',id]:[]),'--json');
      expect(calls().at(-1)?.url).toContain(op.path);
      expect(out.at(-1)).toContain(op.action.startsWith('yield-curve')?'m1_5':'2026-11-14');
    }
    vi.mocked(fetch).mockResolvedValueOnce(page([curve],'next+page/2')).mockResolvedValueOnce(page([curve]));
    await run('macro','yield-curve','--all','--json','--yes');
    expect(new URL(calls().at(-1)!.url).searchParams.get('cursor')).toBe('next+page/2');
    vi.mocked(fetch).mockResolvedValueOnce(json({type:'about:blank',title:'Access denied',status:403,code:'plan_required',detail:'This read requires Lite.'},403));
    expect(await exitOf('macro','yield-curve-snapshot','--json')).not.toBe(0);
  });

  it('refuses excess positional arguments on commands without a positional (invd funds SPY / invd companies dividends AAPL)', async () => {
    const program1 = createProgram();
    program1.exitOverride();
    program1.configureOutput({ writeOut: () => undefined, writeErr: () => undefined });
    await expect(program1.parseAsync(['funds', 'SPY'], { from: 'user' })).rejects.toMatchObject({
      code: 'commander.excessArguments',
    });

    const program2 = createProgram();
    program2.exitOverride();
    program2.configureOutput({ writeOut: () => undefined, writeErr: () => undefined });
    await expect(program2.parseAsync(['companies', 'dividends', 'AAPL'], { from: 'user' })).rejects.toMatchObject({
      code: 'commander.excessArguments',
    });

    expect(calls()).toHaveLength(0);
  });

  it('prints per-section total, state and reason in sourceNote for holders overview', () => {
    const note = sourceNote({
      meta: {
        source: null,
        sections: [
          { source: '13f', state: 'partial', reason: null, rows: 2, total: 3078 },
          { source: 'nport', state: 'complete', reason: null, rows: 2, total: 2 },
          { source: 'issuer_file', state: 'not_covered', reason: 'no_etf_holders', rows: 0, total: 0 },
          { source: '13dg', state: 'not_covered', reason: null, rows: 0, total: null },
        ],
      },
    });
    expect(note).toBe(
      'sections: 13f: 2/3078 · partial | nport: 2 | issuer_file: 0 · not_covered · no ETF issuer file holds it | 13dg: 0 · not_covered',
    );
  });

  it('renders the structure column on invd funds list', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page([
      { symbol: 'GLD', name: 'SPDR Gold Trust', type: 'etf', structure: 'exchange_traded_trust', exchange: 'ARCX', is_active: true, net_assets_usd: 75_000_000_000 },
    ]));
    await run('funds', 'list', '--plain');
    expect(out.at(-1)).toContain('structure');
    expect(out.at(-1)).toContain('exchange_traded_trust');
  });
});
