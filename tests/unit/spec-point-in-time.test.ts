import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import generated from '../../src/generated/cli-manifest.json';
import { registerSpecCommands } from '../../src/spec-commands.js';
import { parseManifest } from '../../src/spec-manifest.js';
import { setJsonMode } from '../../src/shared/spinner.js';

const manifest = parseManifest(generated);
const day = '2024-10-23';
const accession = '0000320193-25-000079';
const origin = 'http://127.0.0.1:1';
const cursor = 'next+/=';
const filters = [{ field: 'ratio_gross_margin_pct', op: 'gte', value: 40 }];
const fiscalCommands = [
  { args: ['metrics', 'ratios'], path: '/v1/metrics/ratios' },
  { args: ['metrics', 'growth'], path: '/v1/metrics/growth' },
  { args: ['metrics', 'cagr'], path: '/v1/metrics/cagr' },
  { args: ['segments', 'list'], path: '/v1/segments' },
  { args: ['segments', 'list-detailed'], path: '/v1/segments/detailed' },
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
const requests = () => sent.map(({ url, method, body }) => ({
  path: url.pathname, query: Object.fromEntries(url.searchParams), method, body,
}));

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

describe('point-in-time selectors', () => {
  describe.each(fiscalCommands)('$path', ({ args, path }) => {
    it.each([
      { flag: '--as-of', param: 'as_of', value: day },
      { flag: '--filing', param: 'filing', value: accession },
    ])('forwards $flag on every page', async ({ flag, param, value }) => {
      replies.push(page(cursor), page());
      await run(...args, 'AAPL', '-p', 'annual', flag, value, '--all', '--yes', '--output', 'jsonl');
      const query = { company: 'AAPL', period: 'annual', [param]: value };
      expect(requests()).toEqual([
        { path, method: 'GET', body: null, query },
        { path, method: 'GET', body: null, query: { ...query, cursor } },
      ]);
    });

    it('sends neither selector on a current read', async () => {
      replies.push(page());
      await run(...args, 'AAPL', '-p', 'annual', '--json');
      expect(requests().map(request => request.query)).toEqual([{ company: 'AAPL', period: 'annual' }]);
    });
  });

  it('refuses two selectors before any request and asks which one is meant', async () => {
    await expect(run('metrics', 'ratios', 'AAPL', '-p', 'annual', '--as-of', day, '--filing', accession, '--json'))
      .rejects.toThrow('exit 2');
    expect(sent).toHaveLength(0);
    expect(stderr.join('\n')).toContain('--as-of and --filing select a point in time each');
    expect(JSON.parse(out.join('\n'))).toMatchObject({ ok: false, error: { action: 'ask', errors: [{ reason: 'conflict' }] } });
  });

  it('keeps JSON output the response and explains missing prices on stderr', async () => {
    const meta = { point_in_time: { as_of: day, filing: null }, coverage: { state: 'partial', reason: 'missing_price' } };
    replies.push(page(null, meta));
    await run('metrics', 'ratios', 'AAPL', '-p', 'annual', '--as-of', day, '--json');
    expect(JSON.parse(out.join('\n'))).toEqual({ data: [], has_more: false, next_cursor: null, meta });
    expect(stderr.join('\n')).toContain('no eligible closing price');
  });

  it('sends the Screen date in the POST body on every page', async () => {
    replies.push(page(cursor), page());
    await run('screen', '--filter', 'ratio_gross_margin_pct:gte:40', '--as-of', day, '--all', '--yes', '--output', 'jsonl');
    const body = { as_of: day, filters };
    expect(requests()).toEqual([
      { path: '/v1/screen', query: {}, method: 'POST', body },
      { path: '/v1/screen', query: { cursor }, method: 'POST', body },
    ]);
  });

  it('sends the Matrix date in the query on every page', async () => {
    replies.push(page(cursor), page());
    await run('metrics', 'matrix', 'AAPL', 'MSFT', '--metrics', 'is_total_revenue', '--as-of', day, '--all', '--yes', '--output', 'jsonl');
    const query = { company: 'AAPL,MSFT', metrics: 'is_total_revenue', as_of: day };
    expect(requests()).toEqual([
      { path: '/v1/metrics/matrix', query, method: 'GET', body: null },
      { path: '/v1/metrics/matrix', query: { ...query, cursor }, method: 'GET', body: null },
    ]);
  });

  it.each([
    { name: 'Screen', args: ['screen', '--filter', 'ratio_gross_margin_pct:gte:40'] },
    { name: 'Matrix', args: ['metrics', 'matrix', 'AAPL', '--metrics', 'is_total_revenue'] },
  ])('has no --filing on date-only $name', async ({ args }) => {
    await expect(run(...args, '--filing', accession)).rejects.toMatchObject({ code: 'commander.unknownOption' });
    expect(sent).toEqual([]);
  });
});
