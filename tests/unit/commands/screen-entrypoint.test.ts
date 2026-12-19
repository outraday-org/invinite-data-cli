import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * `invd screen` of the released manifest through the real entry point (`bin/invd.ts` run with tsx) against a local
 * stub of `POST /v1/screen`: repeated `--filter` options become the JSON body, `--all` resends the same body with
 * the cursor in the query, and a malformed filter never reaches the API.
 */

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

interface Seen { method: string; path: string; cursor: string | null; body: unknown }

const pages: Record<string, { cik: string; ticker: string; next: string | null }> = {
  '': { cik: '0000320193', ticker: 'AAPL', next: 'page-2' },
  'page-2': { cik: '0000789019', ticker: 'MSFT', next: null },
};

let server: Server;
let base = '';
let seen: Seen[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let text = '';
    req.on('data', (chunk: Buffer) => { text += chunk.toString(); });
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://local');
      const cursor = url.searchParams.get('cursor');
      seen.push({ method: req.method ?? '', path: url.pathname, cursor, body: text === '' ? null : JSON.parse(text) });
      const page = pages[cursor ?? ''];
      res.setHeader('Content-Type', 'application/json');
      if (page === undefined) {
        res.statusCode = 400;
        res.end(JSON.stringify({ title: 'Bad cursor', status: 400, code: 'cursor_mismatch', detail: 'Unknown cursor.' }));
        return;
      }
      res.end(JSON.stringify({
        data: [{
          company: { cik: page.cik, ticker: page.ticker, name: page.ticker },
          period_end: '2026-09-27', basis: 'ttm', values: { ratio_gross_margin_pct: 46.2 },
        }],
        has_more: page.next !== null, next_cursor: page.next, meta: {},
      }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));
beforeEach(() => { seen = []; });

const runInvd = (
  args: readonly string[],
  options: { stdin?: string } = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'bin/invd.ts', ...args], {
      cwd: ROOT,
      env: { ...process.env, INVD_API_KEY: 'fixture', INVD_BASE_URL: base, INVD_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' },
      stdio: [options.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    if (options.stdin !== undefined) child.stdin?.end(options.stdin);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });

const invd = (...args: string[]) => runInvd(args);

const GROUPED_BODY = {
  where: {
    and: [
      { field: 'is_total_revenue', op: 'gt', value: 100_000_000 },
      {
        or: [
          { field: 'ratio_net_margin_pct', op: 'gt', value: 20 },
          { field: 'growth_total_revenue:yoy', op: 'gt', value: 10 },
        ],
      },
    ],
  },
  columns: ['is_total_revenue', 'ratio_net_margin_pct', 'growth_total_revenue:yoy'],
  sort: '-is_total_revenue',
};

describe('invd screen through bin/invd.ts', () => {
  it('walks both pages with --all, the same body each time and the cursor in the query', async () => {
    const { code, stdout } = await invd(
      'screen', '--filter', 'sector:in:Technology', '--filter', 'ratio_gross_margin_pct:gte:40', '--all', '--plain',
    );
    expect(code).toBe(0);
    const body = { filters: [
      { field: 'sector', op: 'in', value: ['Technology'] },
      { field: 'ratio_gross_margin_pct', op: 'gte', value: 40 },
    ] };
    expect(seen).toEqual([
      { method: 'POST', path: '/v1/screen', cursor: null, body },
      { method: 'POST', path: '/v1/screen', cursor: 'page-2', body },
    ]);
    expect(stdout).toContain('0000320193');
    expect(stdout).toContain('0000789019');
  }, 30_000);

  it('sends suffix-bearing, null-test, list and range filters as typed JSON (explicit list action)', async () => {
    const { code } = await invd(
      'screen', 'list',
      '--filter', 'growth_total_revenue:yoy:gt:10',
      '--filter', 'is_total_revenue:is_null',
      '--filter', 'sic:in:0100,3571',
      '--filter', 'cagr_total_revenue:5y:between:0,20',
      '--basis', 'ttm', '--json',
    );
    expect(code).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.cursor).toBeNull();
    expect(seen[0]?.body).toEqual({ basis: 'ttm', filters: [
      { field: 'growth_total_revenue:yoy', op: 'gt', value: 10 },
      { field: 'is_total_revenue', op: 'is_null' },
      { field: 'sic', op: 'in', value: ['0100', '3571'] },
      { field: 'cagr_total_revenue:5y', op: 'between', value: [0, 20] },
    ] });
  }, 30_000);

  it('sends typed identity filters (text list, boolean, date, SIC range) from the contract table', async () => {
    const { code } = await invd(
      'screen',
      '--filter', 'country_code:in:US,CA',
      '--filter', 'is_spac:eq:false',
      '--filter', 'list_date:gte:2020-01-01',
      '--filter', 'sic:between:3570,3579',
      '--filter', 'closing_price_to_earnings_ratio:lte:15',
      '--json',
    );
    expect(code).toBe(0);
    expect(seen[0]?.body).toEqual({ filters: [
      { field: 'country_code', op: 'in', value: ['US', 'CA'] },
      { field: 'is_spac', op: 'eq', value: false },
      { field: 'list_date', op: 'gte', value: '2020-01-01' },
      { field: 'sic', op: 'between', value: [3570, 3579] },
      { field: 'closing_price_to_earnings_ratio', op: 'lte', value: 15 },
    ] });
  }, 30_000);

  it.each([
    ['a boolean that is not true or false', 'is_spac:eq:maybe'],
    ['an impossible date', 'list_date:gte:2020-02-30'],
    ['an operator the typed field does not list', 'is_spac:ne:true'],
    ['an unordered SIC range', 'sic:between:3579,3570'],
  ])('rejects %s locally', async (_label, filter) => {
    const { code } = await invd('screen', '--filter', filter);
    expect(code).toBe(2);
    expect(seen).toEqual([]);
  }, 30_000);

  it.each([
    ['an unknown operator', 'growth_total_revenue:yoy:bogus:10'],
    ['a reversed range', 'ratio_gross_margin_pct:between:5,1'],
    ['a value on a null test', 'is_total_revenue:is_null:1'],
  ])('rejects %s locally with a usage error and no request', async (_label, filter) => {
    const { code } = await invd('screen', '--filter', filter);
    expect(code).toBe(2);
    expect(seen).toEqual([]);
  }, 30_000);

  describe.each([
    ['screen', ['screen']],
    ['screen list', ['screen', 'list']],
  ])('grouped where via %s', (_label, prefix) => {
    let dir: string;
    let bodyFile: string;

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'invd-screen-test-'));
      bodyFile = join(dir, 'screen.json');
      writeFileSync(bodyFile, `${JSON.stringify(GROUPED_BODY, null, 2)}\n`);
    });

    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('sends grouped JSON from --body-file without --filter and preserves shared flag merges (--basis ttm)', async () => {
      const { code } = await invd(...prefix, '--body-file', bodyFile, '--basis', 'ttm', '--json');
      expect(code).toBe(0);
      expect(seen).toEqual([
        { method: 'POST', path: '/v1/screen', cursor: null, body: { ...GROUPED_BODY, basis: 'ttm' } },
      ]);
    }, 30_000);

    it('sends grouped JSON inline via --body', async () => {
      const { code } = await invd(...prefix, '--body', JSON.stringify(GROUPED_BODY), '--json');
      expect(code).toBe(0);
      expect(seen).toEqual([
        { method: 'POST', path: '/v1/screen', cursor: null, body: GROUPED_BODY },
      ]);
    }, 30_000);

    it('sends grouped JSON from piped stdin (--body-file -) closed with EOF', async () => {
      const { code, stdout } = await runInvd([...prefix, '--body-file', '-', '--json'], {
        stdin: JSON.stringify(GROUPED_BODY),
      });
      expect(code).toBe(0);
      expect(seen).toEqual([
        { method: 'POST', path: '/v1/screen', cursor: null, body: GROUPED_BODY },
      ]);
      expect(JSON.parse(stdout)).toMatchObject({ next_cursor: 'page-2', has_more: true });
    }, 30_000);

    it('walks both pages with --all using identical decoded body content and stops after the terminal page', async () => {
      const { code, stdout } = await invd(...prefix, '--body-file', bodyFile, '--all', '--plain');
      expect(code).toBe(0);
      expect(seen).toHaveLength(2);
      expect(seen[0]).toEqual({ method: 'POST', path: '/v1/screen', cursor: null, body: GROUPED_BODY });
      expect(seen[1]).toEqual({ method: 'POST', path: '/v1/screen', cursor: 'page-2', body: GROUPED_BODY });
      expect(stdout).toContain('0000320193');
      expect(stdout).toContain('0000789019');
    }, 30_000);

    it('supports manual --json single-page retrieval and --cursor resume with identical decoded body', async () => {
      const first = await invd(...prefix, '--body-file', bodyFile, '--basis', 'ttm', '--json');
      expect(first.code).toBe(0);
      const page1 = JSON.parse(first.stdout) as { next_cursor: string | null; has_more: boolean };
      expect(page1.next_cursor).toBe('page-2');
      expect(page1.has_more).toBe(true);

      const second = await invd(
        ...prefix, '--body-file', bodyFile, '--basis', 'ttm', '--cursor', page1.next_cursor ?? '', '--json',
      );
      expect(second.code).toBe(0);
      const page2 = JSON.parse(second.stdout) as { next_cursor: string | null; has_more: boolean };
      expect(page2.next_cursor).toBeNull();
      expect(page2.has_more).toBe(false);

      const expectedBody = { ...GROUPED_BODY, basis: 'ttm' };
      expect(seen).toHaveLength(2);
      expect(seen[0]).toEqual({ method: 'POST', path: '/v1/screen', cursor: null, body: expectedBody });
      expect(seen[1]).toEqual({ method: 'POST', path: '/v1/screen', cursor: 'page-2', body: expectedBody });
    }, 30_000);

    it('previews grouped JSON with --dry-run and sends no request', async () => {
      const { code, stdout } = await invd(...prefix, '--body-file', bodyFile, '--dry-run');
      expect(code).toBe(0);
      expect(seen).toEqual([]);
      expect(stdout).toContain(`POST ${base}/v1/screen`);
      expect(stdout).toContain('dry run: no request was sent');
    }, 30_000);

    it.each([
      ['raw JSON with both filters and where', ['--body', JSON.stringify({ filters: [{ field: 'sector', op: 'eq', value: 'Technology' }], where: GROUPED_BODY.where })]],
      ['raw JSON with falsy filters and where keys (key presence, not truthiness)', ['--body', JSON.stringify({ filters: null, where: null })]],
      ['grouped JSON combined with --filter', ['--body', JSON.stringify(GROUPED_BODY), '--filter', 'sector:in:Technology']],
      ['falsy where key combined with --filter', ['--body', JSON.stringify({ where: null }), '--filter', 'sector:in:Technology']],
    ])('rejects %s locally with exit 2 and zero HTTP requests', async (_caseLabel, extraArgs) => {
      const { code, stderr } = await invd(...prefix, ...extraArgs);
      expect(code).toBe(2);
      expect(seen).toEqual([]);
      expect(stderr).toMatch(/filters.*where|where.*--filter|--filter.*where/i);
    }, 30_000);
  });
});
