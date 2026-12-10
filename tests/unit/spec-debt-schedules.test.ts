import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildManifest } from '../../scripts/build-cli-manifest.js';
import { debtScheduleTable, groupDigits } from '../../src/output/debt-schedules.js';
import { setJsonMode } from '../../src/shared/spinner.js';
import { registerSpecCommands } from '../../src/spec-commands.js';
import { parseManifest } from '../../src/spec-manifest.js';

// The committed manifest is generated from the pinned Data API spec; the `financials` group is registered whole, so the
// selector and its subcommand meet exactly as in `invd`.
const full = parseManifest(JSON.parse(readFileSync(new URL('../../src/generated/cli-manifest.json', import.meta.url), 'utf8')));
const manifest = { ...full, operations: full.operations.filter(operation => operation.group === 'financials') };
// AAPL's FY2018 10-K and a Q1 FY2019 10-Q without a table, as the Data API's route test maps them (exact decimal
// strings, one beyond 2^53, a printed dash).
const apple = JSON.parse(readFileSync(new URL('../fixtures/debt-schedules-apple.json', import.meta.url), 'utf8'));
const queue = (...pages: unknown[]) => {
  for (const body of pages) vi.mocked(fetch).mockResolvedValueOnce(Response.json(body));
};

let out: string[];
let errors: string[];
const run = async (...words: string[]) => {
  const program = new Command().name('invd').enablePositionalOptions().exitOverride()
    .configureOutput({ writeOut: text => { out.push(text); }, writeErr: text => { errors.push(text); } });
  registerSpecCommands(program, manifest);
  const financials = program.commands.find(command => command.name() === 'financials');
  financials?.exitOverride();
  financials?.commands.forEach(command => command.exitOverride());
  await program.parseAsync(['node', 'invd', 'financials', ...words]);
};

beforeEach(() => {
  out = [];
  errors = [];
  setJsonMode(false);
  vi.stubEnv('INVD_API_KEY', 'synthetic-debt-key');
  vi.stubEnv('INVD_BASE_URL', 'http://127.0.0.1:1');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected request without a queued synthetic response')));
  vi.spyOn(console, 'log').mockImplementation((line?: unknown) => { out.push(String(line ?? '')); });
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { errors.push(parts.map(String).join(' ')); });
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code ?? 0}`); }) as never);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const urls = () => vi.mocked(fetch).mock.calls.map(([url]) => new URL(String(url)));

describe('invd financials debt-schedules', () => {
  it('is a subcommand of the financials selector over ONE company', () => {
    const operation = manifest.operations.find(candidate => candidate.operationId === 'listDebtSchedules');
    expect(operation).toMatchObject({ group: 'financials', action: 'debt-schedules', list: true, positional: { name: 'company', required: true } });
    expect(operation?.positional?.variadic).toBeUndefined();
    expect(operation?.select).toBeUndefined();
  });

  it('the single-company rule comes from the builder, not from the spec', () => {
    const spec = JSON.parse(readFileSync(new URL('../../openapi.json', import.meta.url), 'utf8'));
    const built = buildManifest(spec, '{}').operations;
    expect(built.find(candidate => candidate.operationId === 'listDebtSchedules')?.positional?.variadic).toBeUndefined();
    // The selector's own operations keep their company list.
    expect(built.filter(candidate => candidate.group === 'financials' && candidate.action === '')
      .every(candidate => candidate.positional?.variadic === 'comma')).toBe(true);
  });

  it('refuses a second company before any request', async () => {
    await expect(run('debt-schedules', 'AAPL', 'MSFT')).rejects.toThrow(/too many arguments/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends the company, period, window and accession as the contract names them', async () => {
    queue(apple);
    await run('debt-schedules', 'AAPL', '-p', 'annual', '--period-end-gte', '2018-01-01', '--period-end-lte', '2019-03-31', '-l', '5', '--json');
    const [url] = urls();
    expect(url?.pathname).toBe('/v1/financials/debt-schedules');
    expect(Object.fromEntries(url?.searchParams ?? [])).toEqual({
      company: 'AAPL', period: 'annual', 'period_end.gte': '2018-01-01', 'period_end.lte': '2019-03-31', limit: '5',
    });
  });

  it('refuses a malformed accession by flag name', async () => {
    await expect(run('debt-schedules', 'AAPL', '--accession', '320193-18-145')).rejects.toThrow('exit 2');
    expect(errors.join('\n')).toContain('--accession expects a value matching');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['table', 'plain'])('prints one %s line per printed bucket of the AAPL fixture', async format => {
    queue(apple);
    await run('debt-schedules', 'AAPL', '--output', format);
    const text = out.join('\n');
    for (const header of ['Report date', 'Form', 'Status', 'Table', 'Row', 'Bucket', 'Amount', 'Unit']) expect(text).toContain(header);
    const lines = text.split('\n').filter(line => line.includes('2018-'));
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/2018-12-29\s+10-Q\s+no_disclosure \(no_maturity_disclosure\)/);
    expect(lines[1]).toMatch(/2018-09-29\s+10-K\s+ready\s+term_notes\s+Term debt\s+2019\s+8,784,000,000\s+USD/);
    expect(lines[2]).toContain('9,007,199,254,740,993.125');
    expect(lines[3]).toMatch(/Thereafter\s+printed dash\s+USD/);
  });

  it('--json keeps the whole response: accession, source URL, concepts and the exact strings', async () => {
    queue(apple);
    await run('debt-schedules', 'AAPL', '--json');
    expect(JSON.parse(out.join('\n'))).toEqual(apple);
  });

  it('CSV and --json fields stay the raw contract rows', async () => {
    queue(apple, apple);
    await run('debt-schedules', 'AAPL', '--json', 'accession,status');
    expect(JSON.parse(out.join('\n')).data).toEqual([
      { accession: '0000320193-19-000010', status: 'no_disclosure' },
      { accession: '0000320193-18-000145', status: 'ready' },
    ]);
    out = [];
    await run('debt-schedules', 'AAPL', '--output', 'csv', '--fields', 'accession,period_end');
    expect(out.join('\n').split('\n')[0]).toBe('accession,period_end');
  });

  it('--all expands the buckets of every page into one table', async () => {
    const [noTable, tenK] = apple.data;
    queue({ ...apple, data: [noTable], has_more: true, next_cursor: 'c2' }, { ...apple, data: [tenK] });
    await run('debt-schedules', 'AAPL', '--all', '--output', 'table');
    expect(urls()[1]?.searchParams.get('cursor')).toBe('c2');
    expect(out.join('\n').split('\n').filter(line => line.includes('2018-'))).toHaveLength(4);
  });

  it('an unread --accession names its reason on stderr, in every format', async () => {
    const unread = { data: [], has_more: false, next_cursor: null, meta: { coverage: { state: 'partial', reason: 'debt_schedule_projection_unsupported' } } };
    queue(unread, unread);
    await run('debt-schedules', 'AAPL', '--accession', '0000320193-18-000145', '--output', 'table');
    expect(errors.join('\n')).toContain('reason: the filing\'s maturity table could not be read in full (debt_schedule_projection_unsupported)');
    errors = [];
    await run('debt-schedules', 'AAPL', '--accession', '0000320193-18-000145', '--all', '--json');
    expect(errors.join('\n')).toContain('(debt_schedule_projection_unsupported)');
  });

  it('refuses a selector flag placed before the subcommand instead of dropping it', async () => {
    await expect(run('-p', 'annual', 'debt-schedules', 'AAPL')).rejects.toThrow(/-p|--period/);
    expect(errors.join('\n')).toContain('put the flags after `invd financials debt-schedules <company>`');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('a pending window prints its coverage note on stderr', async () => {
    queue({ data: [], has_more: false, next_cursor: null, meta: { coverage: { state: 'pending' } } });
    await run('debt-schedules', 'AAPL', '--output', 'table');
    expect(errors.join('\n')).toContain('coverage: pending');
  });

  it('a pending page names debt_schedule_publication_missing in words, not as the raw code', async () => {
    queue({ data: [], has_more: false, next_cursor: null, meta: { coverage: { state: 'pending', reason: 'debt_schedule_publication_missing' } } });
    await run('debt-schedules', 'AAPL', '--accession', '0000320193-18-000145', '--output', 'table');
    expect(errors.join('\n')).toContain(
      'reason: no published schedule for this company or filing (coverage: a limited set of large US companies) (debt_schedule_publication_missing)',
    );
  });
});

describe('invd financials stays the statement selector', () => {
  it('routes a company to the standardized summary with the implied period', async () => {
    queue({ data: [], has_more: false, next_cursor: null, meta: {} });
    await run('AAPL', 'MSFT', '--json');
    const [url] = urls();
    expect(url?.pathname).toBe('/v1/financials/standardized');
    expect(url?.searchParams.get('company')).toBe('AAPL,MSFT');
    expect(url?.searchParams.get('period')).toBe('annual');
  });

  it('picks the as-reported detailed operation by --basis / --view', async () => {
    queue({ data: [], has_more: false, next_cursor: null, meta: {} });
    await run('AAPL', '--basis', 'as-reported', '--view', 'detailed', '-s', 'income-statement', '--json');
    expect(urls()[0]?.pathname).toBe('/v1/financials/as-reported/detailed');
  });
});

describe('debtScheduleTable', () => {
  it('groups digits of exact decimals without a float', () => {
    expect(groupDigits('8784000000')).toBe('8,784,000,000');
    expect(groupDigits('9007199254740993.125')).toBe('9,007,199,254,740,993.125');
    expect(groupDigits('-1500')).toBe('-1,500');
    expect(groupDigits('999')).toBe('999');
    expect(groupDigits('0.5')).toBe('0.5');
    expect(groupDigits('n/a')).toBe('n/a');
  });

  it('keeps a partial filing\'s reason on every bucket line and marks the filer\'s subtotal', () => {
    const { rows } = debtScheduleTable([{
      period_end: '2025-12-31', form: '10-K', status: 'partial', reason: 'unproved_schedule',
      schedules: [{
        scope: 'aggregate_debt', basis: 'principal', currency: 'USD', rows: [
          { label: 'Notes', kind: 'reported_category', parent_label: null, buckets: [{ label: '2026', amount: '100', amount_status: 'reported' }] },
          { label: null, kind: 'reported_subtotal', parent_label: null, buckets: [{ label: '2026', amount: '100', amount_status: 'reported' }] },
        ],
      }],
    }]);
    expect(rows.map(row => [row.Status, row.Row])).toEqual([
      ['partial (unproved_schedule)', 'Notes'],
      ['partial (unproved_schedule)', 'Total (subtotal)'],
    ]);
  });

  it('names a nested row by its parent and a cash-payment basis in the unit', () => {
    const { rows } = debtScheduleTable([{
      period_end: '2025-12-31', form: '10-K', status: 'ready', reason: null,
      schedules: [{
        scope: 'aggregate_debt', basis: 'expected_cash_payments_excluding_noncash_debt', currency: 'EUR',
        rows: [{ label: 'Fixed-rate', parent_label: 'Notes', buckets: [{ label: '2027-2028', amount: '0', amount_status: 'reported' }] }],
      }],
    }]);
    expect(rows).toEqual([{
      'Report date': '2025-12-31', Form: '10-K', Status: 'ready', Table: 'aggregate_debt', Row: 'Notes › Fixed-rate',
      Bucket: '2027-2028', Amount: '0', Unit: 'EUR, expected cash payments',
    }]);
  });
});
