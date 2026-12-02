import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerSpecCommands } from '../../src/spec-commands.js';
import { parseManifest } from '../../src/spec-manifest.js';
import { setJsonMode } from '../../src/shared/spinner.js';

// Generated with buildManifest from a local API candidate. The published CLI contract stays pinned separately.
const candidate = JSON.parse(readFileSync(new URL('../fixtures/point-in-time-candidate-manifest.json', import.meta.url), 'utf8')) as {
  provenance: { apiBaseRevision: string; specSha256: string; generator: string };
  manifest: unknown;
};
const manifest = parseManifest(candidate.manifest);
const day = '2024-10-23';
const accession = '0000320193-25-000079';
const origin = 'http://127.0.0.1:1';
const cursor = 'next+/=';
const filters = [{ field: 'ratio_gross_margin_pct', op: 'gte', value: 40 }];
const fiscalCommands = [
  { args: ['metrics', 'ratios'], path: '/v1/metrics/ratios', operationId: 'listRatios' },
  { args: ['metrics', 'growth'], path: '/v1/metrics/growth', operationId: 'listGrowth' },
  { args: ['metrics', 'cagr'], path: '/v1/metrics/cagr', operationId: 'listCagr' },
  { args: ['segments', 'list'], path: '/v1/segments', operationId: 'listSegments' },
  { args: ['segments', 'list-detailed'], path: '/v1/segments/detailed', operationId: 'listSegmentsDetailed' },
] as const;

let sent: { url: URL; method: string; body: unknown }[];
let replies: Response[];
let out: string[];
let stderr: string[];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});
const page = (next: string | null = null, meta: Record<string, unknown> = {}) => json({
  data: [], has_more: next !== null, next_cursor: next, meta,
});

const run = async (...flags: string[]) => {
  const program = new Command().name('invd').enablePositionalOptions().exitOverride()
    .configureOutput({ writeOut: text => { out.push(text); }, writeErr: text => { stderr.push(text); } });
  registerSpecCommands(program, manifest);
  await program.parseAsync(['node', 'invd', ...flags]);
};

beforeEach(() => {
  sent = [];
  replies = [];
  out = [];
  stderr = [];
  setJsonMode(false);
  vi.stubEnv('INVD_API_KEY', 'synthetic-test-key');
  vi.stubEnv('INVD_BASE_URL', origin);
  vi.stubEnv('INVD_NO_UPDATE_NOTIFIER', '1');
  vi.stubEnv('NO_COLOR', '1');
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    expect(url.origin).toBe(origin);
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    const response = replies.shift();
    if (!response) throw new Error('Unexpected request: no fixture response queued');
    return response;
  }));
  vi.spyOn(console, 'log').mockImplementation((value?: unknown) => { out.push(String(value ?? '')); });
  vi.spyOn(console, 'error').mockImplementation((...values: unknown[]) => { stderr.push(values.map(String).join(' ')); });
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code ?? 0}`); }) as never);
});

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('generated candidate point-in-time selectors', () => {
  it('pins the reviewed local bytes and derives the distinct Screen body and Matrix query flags', () => {
    expect(candidate.provenance).toEqual({
      apiBaseRevision: 'a5ac469a571fef495b1ec9b9461ea6531f5ff779',
      specSha256: 'e633262cfcda9ccd68f7cc253515d008a48b7ac1760e3db4e8fadda52edd2447',
      generator: 'scripts/build-cli-manifest.ts::buildManifest',
    });
    expect(manifest.specSha256).toBe(candidate.provenance.specSha256);
    expect(manifest.operations.map(operation => operation.operationId).sort())
      .toEqual([...fiscalCommands.map(item => item.operationId), 'listMetricsMatrix', 'screenCompanies'].sort());
    const screen = manifest.operations.find(operation => operation.operationId === 'screenCompanies');
    expect(screen?.body?.fields).toContainEqual(expect.objectContaining({ flag: 'as-of', path: ['as_of'], required: false }));
    expect(screen?.params.some(parameter => parameter.name === 'as_of')).toBe(false);
    const matrix = manifest.operations.find(operation => operation.operationId === 'listMetricsMatrix');
    expect(matrix?.params).toContainEqual(expect.objectContaining({ flag: 'as-of', name: 'as_of', in: 'query', required: false }));
  });

  describe.each(fiscalCommands)('$operationId', ({ args, path }) => {
    it.each([
      { flag: '--as-of', param: 'as_of', value: day, other: 'filing' },
      { flag: '--filing', param: 'filing', value: accession, other: 'as_of' },
    ])('forwards $flag on each page without adding $other', async ({ flag, param, value, other }) => {
      replies.push(page(cursor), page());
      await run(...args, 'AAPL', '-p', 'annual', flag, value, '--all', '--yes', '--output', 'jsonl');
      expect(sent.map(({ url, method, body }) => ({ path: url.pathname, method, body, query: Object.fromEntries(url.searchParams) })))
        .toEqual([
          { path, method: 'GET', body: null, query: { company: 'AAPL', period: 'annual', [param]: value } },
          { path, method: 'GET', body: null, query: { company: 'AAPL', period: 'annual', [param]: value, cursor } },
        ]);
      expect(sent.every(({ url }) => !url.searchParams.has(other))).toBe(true);
    });

    it('sends an unselected read with neither selector', async () => {
      replies.push(page());
      await run(...args, 'AAPL', '-p', 'annual', '--json');
      expect(sent.map(({ url }) => Object.fromEntries(url.searchParams))).toEqual([{ company: 'AAPL', period: 'annual' }]);
    });
  });

  it('reports the API refusal for two selectors and sends no fallback request', async () => {
    replies.push(json({ status: 400, title: 'Invalid parameter', code: 'invalid_parameter', detail: 'Send one selector.' }, 400));
    await expect(run('metrics', 'ratios', 'AAPL', '-p', 'annual', '--as-of', day, '--filing', accession, '--json'))
      .rejects.toThrow('exit 2');
    expect(sent).toHaveLength(1);
    expect(stderr.join('\n')).toContain('Send one selector.');
  });

  it('preserves partial valuation coverage in JSON and explains missing prices on stderr', async () => {
    const meta = { point_in_time: { as_of: day, filing: null }, coverage: { state: 'partial', reason: 'missing_price' } };
    replies.push(page(null, meta));
    await run('metrics', 'ratios', 'AAPL', '-p', 'annual', '--as-of', day, '--json');
    expect(JSON.parse(out.join('\n'))).toMatchObject({ meta });
    expect(stderr.join('\n')).toContain('eligible closing price is missing');
  });

  it('keeps the Screen cutoff in its normalized POST body across cursor pages', async () => {
    replies.push(page(cursor), page());
    await run('screen', '--filter', 'ratio_gross_margin_pct:gte:40', '--as-of', day, '--all', '--yes', '--output', 'jsonl');
    expect(sent.map(({ url, method, body }) => ({ path: url.pathname, query: Object.fromEntries(url.searchParams), method, body })))
      .toEqual([
        { path: '/v1/screen', query: {}, method: 'POST', body: { as_of: day, filters } },
        { path: '/v1/screen', query: { cursor }, method: 'POST', body: { as_of: day, filters } },
      ]);
  });

  it('keeps the Matrix cutoff, named companies and metrics in the GET query across cursor pages', async () => {
    replies.push(page(cursor), page());
    await run('metrics', 'matrix', 'AAPL', 'MSFT', '--metrics', 'is_total_revenue', '--as-of', day, '--all', '--yes', '--output', 'jsonl');
    const query = { company: 'AAPL,MSFT', metrics: 'is_total_revenue', as_of: day };
    expect(sent.map(({ url, method, body }) => ({ path: url.pathname, query: Object.fromEntries(url.searchParams), method, body })))
      .toEqual([
        { path: '/v1/metrics/matrix', query, method: 'GET', body: null },
        { path: '/v1/metrics/matrix', query: { ...query, cursor }, method: 'GET', body: null },
      ]);
  });

  it.each([
    { name: 'Screen', args: ['screen', '--filter', 'ratio_gross_margin_pct:gte:40'] },
    { name: 'Matrix', args: ['metrics', 'matrix', 'AAPL', '--metrics', 'is_total_revenue'] },
  ])('refuses --filing for date-only $name locally', async ({ args }) => {
    await expect(run(...args, '--filing', accession)).rejects.toMatchObject({ code: 'commander.unknownOption' });
    expect(sent).toEqual([]);
  });
});
