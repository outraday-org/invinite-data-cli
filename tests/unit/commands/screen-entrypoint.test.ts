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

interface Seen { method: string; path: string; rawQuery: string; cursor: string | null; body: unknown }

const pages: Record<string, { cik: string; ticker: string; next: string | null }> = {
  '': { cik: '0000320193', ticker: 'AAPL', next: 'page-2' },
  'page-2': { cik: '0000789019', ticker: 'MSFT', next: null },
};

const mixedPages: Record<string, { rows: Record<string, unknown>[]; next: string | null }> = {
  '': {
    rows: [
      {
        company: { cik: '0000000001', ticker: 'SYN1', name: 'Synthetic 01' },
        basis: 'ttm',
        period_end: '2026-10-31',
        default_basis: 'ttm',
        period_ends: { annual: '2026-01-31', quarterly: '2026-10-31', ttm: '2026-10-31' },
        values: {
          'is_total_revenue@annual': 12_000_000_000,
          'is_total_revenue@quarterly': 3_100_000_000,
          is_total_revenue: 12_500_000_000,
          ratio_net_margin_pct: 18,
        },
        value_flags: { 'is_total_revenue@quarterly': ['quality_estimated'] },
      },
      {
        company: { cik: '0000000002', ticker: 'SYN2', name: 'Synthetic 02' },
        basis: 'ttm',
        period_end: '2026-10-31',
        default_basis: 'ttm',
        period_ends: { annual: '2026-01-31', quarterly: null, ttm: '2026-10-31' },
        values: {
          'is_total_revenue@annual': 11_000_000_000,
          is_total_revenue: 11_600_000_000,
          ratio_net_margin_pct: 16,
        },
      },
    ],
    next: 'mixed-page-2',
  },
  'mixed-page-2': {
    rows: [
      {
        company: { cik: '0000000003', ticker: 'SYN3', name: 'Synthetic 03' },
        basis: 'ttm',
        period_end: '2026-10-31',
        default_basis: 'ttm',
        period_ends: { annual: '2026-01-31', quarterly: '2026-10-31', ttm: '2026-10-31' },
        values: {
          'is_total_revenue@annual': 9_000_000_000,
          'is_total_revenue@quarterly': 4_000_000_000,
          is_total_revenue: 15_000_000_000,
          ratio_net_margin_pct: 0,
        },
      },
    ],
    next: null,
  },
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
      const body = text === '' ? null : JSON.parse(text) as Record<string, unknown>;
      seen.push({ method: req.method ?? '', path: url.pathname, rawQuery: url.search, cursor, body });
      res.setHeader('Content-Type', 'application/json');

      if (url.pathname === '/v1/metrics/matrix') {
        const metrics = url.searchParams.get('metrics') ?? '';
        if (metrics.includes('unsupported_metric')) {
          res.statusCode = 400;
          res.end(JSON.stringify({
            title: 'Invalid parameter',
            status: 400,
            code: 'invalid_parameter',
            detail: 'Metric unsupported_metric does not support basis annual.',
          }));
          return;
        }
        const mixed = metrics.includes('@');
        const page = mixed ? mixedPages[cursor ?? ''] : undefined;
        if (mixed && page) {
          res.end(JSON.stringify({ data: page.rows, has_more: page.next !== null, next_cursor: page.next, meta: {} }));
          return;
        }
        res.end(JSON.stringify({
          data: [{
            company: { cik: '0000320193', ticker: 'AAPL', name: 'AAPL' },
            period_end: '2026-09-27', basis: 'ttm', values: { is_total_revenue: 100 },
          }],
          has_more: false, next_cursor: null, meta: {},
        }));
        return;
      }

      if (body && JSON.stringify(body).includes('unsupported_metric')) {
        res.statusCode = 400;
        res.end(JSON.stringify({
          title: 'Invalid parameter',
          status: 400,
          code: 'invalid_parameter',
          detail: 'Metric unsupported_metric does not support basis annual.',
        }));
        return;
      }

      // Whole-universe 5,500-row fixture when filters and where are both omitted.
      if (body !== null && !('filters' in body) && !('where' in body)) {
        const limit = Number(url.searchParams.get('limit') ?? '25');
        const offset = cursor && cursor.startsWith('u:') ? Number(cursor.slice(2)) : 0;
        const total = 5_500;
        const end = Math.min(total, offset + limit);
        const rows = [];
        for (let i = offset; i < end; i += 1) {
          const cik = String(i + 1).padStart(10, '0');
          rows.push({
            company: { cik, ticker: `C${i + 1}`, name: `Company ${i + 1}` },
            period_end: '2026-09-27',
            basis: 'ttm',
            values: { is_total_revenue: (i + 1) * 1000 },
          });
        }
        const nextCursor = end < total ? `u:${end}` : null;
        res.setHeader('X-Credits-Charged', '5');
        res.end(JSON.stringify({
          data: rows,
          has_more: nextCursor !== null,
          next_cursor: nextCursor,
          meta: { universe: { rows: total, as_of: '2026-12-27' }, consistency: body.consistency ?? 'strict' },
        }));
        return;
      }

      const isMixedBody = body !== null && (
        (Array.isArray(body.filters) && body.filters.some((f: Record<string, unknown>) => 'basis' in f))
        || (Array.isArray(body.columns) && body.columns.some(c => typeof c === 'object' && c !== null))
        || (typeof body.sort === 'object' && body.sort !== null)
      );
      if (isMixedBody) {
        const page = mixedPages[cursor ?? ''];
        if (!page) {
          res.statusCode = 400;
          res.end(JSON.stringify({ title: 'Bad cursor', status: 400, code: 'cursor_mismatch', detail: 'Unknown cursor.' }));
          return;
        }
        // Only 01 passes all three predicates. 02 has no quarter; 03 fails revenue and margin.
        const groupedOr = typeof body.where === 'object' && body.where !== null && 'or' in body.where;
        if (!groupedOr && !cursor) {
          const count = Array.isArray(body.filters) && body.filters.length === 1 ? 2 : 1;
          res.end(JSON.stringify({ data: page.rows.slice(0, count), has_more: false, next_cursor: null, meta: {} }));
          return;
        }
        res.end(JSON.stringify({ data: page.rows, has_more: page.next !== null, next_cursor: page.next, meta: {} }));
        return;
      }

      const page = pages[cursor ?? ''];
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
      { method: 'POST', path: '/v1/screen', rawQuery: '', cursor: null, body },
      { method: 'POST', path: '/v1/screen', rawQuery: '?cursor=page-2', cursor: 'page-2', body },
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
        { method: 'POST', path: '/v1/screen', rawQuery: '', cursor: null, body: { ...GROUPED_BODY, basis: 'ttm' } },
      ]);
    }, 30_000);

    it('sends grouped JSON inline via --body', async () => {
      const { code } = await invd(...prefix, '--body', JSON.stringify(GROUPED_BODY), '--json');
      expect(code).toBe(0);
      expect(seen).toEqual([
        { method: 'POST', path: '/v1/screen', rawQuery: '', cursor: null, body: GROUPED_BODY },
      ]);
    }, 30_000);

    it('sends grouped JSON from piped stdin (--body-file -) closed with EOF', async () => {
      const { code, stdout } = await runInvd([...prefix, '--body-file', '-', '--json'], {
        stdin: JSON.stringify(GROUPED_BODY),
      });
      expect(code).toBe(0);
      expect(seen).toEqual([
        { method: 'POST', path: '/v1/screen', rawQuery: '', cursor: null, body: GROUPED_BODY },
      ]);
      expect(JSON.parse(stdout)).toMatchObject({ next_cursor: 'page-2', has_more: true });
    }, 30_000);

    it('walks both pages with --all using identical decoded body content and stops after the terminal page', async () => {
      const { code, stdout } = await invd(...prefix, '--body-file', bodyFile, '--all', '--plain');
      expect(code).toBe(0);
      expect(seen).toHaveLength(2);
      expect(seen[0]).toEqual({ method: 'POST', path: '/v1/screen', rawQuery: '', cursor: null, body: GROUPED_BODY });
      expect(seen[1]).toEqual({ method: 'POST', path: '/v1/screen', rawQuery: '?cursor=page-2', cursor: 'page-2', body: GROUPED_BODY });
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
      expect(seen[0]).toEqual({ method: 'POST', path: '/v1/screen', rawQuery: '', cursor: null, body: expectedBody });
      expect(seen[1]).toEqual({ method: 'POST', path: '/v1/screen', rawQuery: '?cursor=page-2', cursor: 'page-2', body: expectedBody });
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

  describe('mixed-period Screen and Matrix', () => {
    const MIXED_BODY = {
      basis: 'ttm',
      filters: [
        { field: 'is_total_revenue', basis: 'annual', op: 'gt', value: 10_000_000_000 },
        { field: 'growth_total_revenue:yoy', basis: 'quarterly', op: 'gt', value: 20 },
        { field: 'ratio_net_margin_pct', op: 'gt', value: 15 },
      ],
      columns: [
        { field: 'is_total_revenue', basis: 'annual' },
        { field: 'is_total_revenue', basis: 'quarterly' },
        'is_total_revenue',
        'ratio_net_margin_pct',
      ],
      sort: { field: 'is_total_revenue', basis: 'annual', direction: 'desc' },
    };

    it('produces identical AND bodies from flags and raw JSON and returns only Company 01', async () => {
      const fromFlags = await invd(
        'screen',
        '--basis', 'ttm',
        '--filter', 'is_total_revenue@annual:gt:10000000000',
        '--filter', 'growth_total_revenue:yoy@quarterly:gt:20',
        '--filter', 'ratio_net_margin_pct:gt:15',
        '--columns', 'is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue,ratio_net_margin_pct',
        '--sort', '-is_total_revenue@annual',
        '--json',
      );
      expect(fromFlags.code).toBe(0);
      const fromRaw = await invd('screen', '--body', JSON.stringify(MIXED_BODY), '--json');
      expect(fromRaw.code).toBe(0);
      expect(seen).toHaveLength(2);
      expect(seen[0]?.body).toEqual(MIXED_BODY);
      expect(seen[1]?.body).toEqual(MIXED_BODY);

      const parsed = JSON.parse(fromFlags.stdout) as { data: Array<{ period_ends: Record<string, string | null>; values: Record<string, number>; value_flags?: Record<string, string[]> }> };
      expect(parsed.data[0]?.values['is_total_revenue@annual']).toBe(12_000_000_000);
      expect(parsed.data[0]?.values['is_total_revenue@quarterly']).toBe(3_100_000_000);
      expect(parsed.data[0]?.values.is_total_revenue).toBe(12_500_000_000);
      expect(parsed.data[0]?.value_flags).toEqual({ 'is_total_revenue@quarterly': ['quality_estimated'] });
      expect(parsed).toMatchObject({ data: [{ company: { ticker: 'SYN1' }, default_basis: 'ttm' }], has_more: false, next_cursor: null });
      expect(JSON.parse(fromRaw.stdout)).toEqual(parsed);
    }, 30_000);

    const { filters, ...selection } = MIXED_BODY;
    const orBody = { ...selection, where: { or: filters } };

    it('returns Company 02 on the first OR page without inventing a quarterly date or value', async () => {
      const result = await invd('screen', '--body', JSON.stringify(orBody), '--limit', '2', '--json');
      expect(result.code).toBe(0);
      const response = JSON.parse(result.stdout);
      expect(response).toMatchObject({
        data: [{ company: { ticker: 'SYN1' } }, { company: { ticker: 'SYN2' }, period_ends: { quarterly: null } }],
        has_more: true, next_cursor: 'mixed-page-2',
      });
      expect(response.data[1].values).not.toHaveProperty('is_total_revenue@quarterly');
    }, 30_000);

    it('renders grouped OR across pages with ordered selectors, nullable dates, zero and value_flags', async () => {
      const { code, stdout } = await invd(
        'screen', '--body', JSON.stringify(orBody), '--limit', '2', '--all', '--plain',
      );
      expect(code).toBe(0);
      expect(seen).toHaveLength(2);
      expect(seen[0]?.body).toEqual(orBody);
      for (const request of seen) expect(new URLSearchParams(request.rawQuery).get('limit')).toBe('2');
      expect(seen[0]?.cursor).toBeNull();
      expect(seen[1]?.cursor).toBe('mixed-page-2');
      expect(seen[0]?.body).toEqual(seen[1]?.body);

      const lines = stdout.replace(/\n$/, '').split('\n');
      expect(lines[0]).toBe('company\tdefault_basis\tannual_end\tquarterly_end\tttm_end\tis_total_revenue@annual\tis_total_revenue@quarterly\tis_total_revenue\tratio_net_margin_pct\tvalue_flags');
      // Flagged numbers stay exact; the flags sit in their own trailing column.
      expect(lines[1]).toBe('SYN1 (0000000001)\tttm\t2026-01-31\t2026-10-31\t2026-10-31\t12000000000\t3100000000\t12500000000\t18\tis_total_revenue@quarterly=quality_estimated');
      // Company 02: nullable quarterly_end and absent quarterly value stay empty (never filled from period_end or 0).
      expect(lines[2]).toBe('SYN2 (0000000002)\tttm\t2026-01-31\t\t2026-10-31\t11000000000\t\t11600000000\t16\t');
      // Company 03: zero margin retained.
      expect(lines[3]).toBe('SYN3 (0000000003)\tttm\t2026-01-31\t2026-10-31\t2026-10-31\t9000000000\t4000000000\t15000000000\t0\t');
    }, 30_000);

    it('preserves explicit --fields projection on mixed responses', async () => {
      const { code, stdout } = await invd(
        'screen',
        '--filter', 'is_total_revenue@annual:gt:10000000000',
        '--columns', 'is_total_revenue@annual,is_total_revenue',
        '--fields', 'company,period_ends',
        '--plain',
      );
      expect(code).toBe(0);
      const lines = stdout.trim().split('\n');
      expect(lines[0]).toBe('company\tperiod_ends');
    }, 30_000);

    it('encodes mixed Matrix CSV in GET query, pages cleanly, and renders mixed human output', async () => {
      const { code, stdout } = await invd(
        'metrics', 'matrix', 'SYN1', 'SYN2', 'SYN3',
        '--metrics', 'is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue',
        '--basis', 'ttm',
        '--all', '--plain',
      );
      expect(code).toBe(0);
      expect(seen).toHaveLength(2);
      expect(seen[0]?.method).toBe('GET');
      expect(seen[0]?.path).toBe('/v1/metrics/matrix');
      expect(seen[0]?.rawQuery).toContain('metrics=is_total_revenue%40annual%2Cis_total_revenue%40quarterly%2Cis_total_revenue');
      expect(seen[0]?.rawQuery).toContain('basis=ttm');
      expect(seen[1]?.cursor).toBe('mixed-page-2');

      const lines = stdout.trim().split('\n');
      expect(lines[0]).toBe('company\tdefault_basis\tannual_end\tquarterly_end\tttm_end\tis_total_revenue@annual\tis_total_revenue@quarterly\tis_total_revenue\tvalue_flags');
      expect(lines[2]).toBe('SYN2 (0000000002)\tttm\t2026-01-31\t\t2026-10-31\t11000000000\t\t11600000000\t');
    }, 30_000);

    it.each([
      ['missing predicates after merging', ['screen', '--body', '{}', '--basis', 'annual']],
      ['missing predicates in raw JSON', ['screen', '--body', '{}']],
      ['unknown nested operator', ['screen', '--body', JSON.stringify({ where: { or: [{ field: 'sector', op: 'gt', value: 1 }] } })]],
      ['four group levels', ['screen', '--body', JSON.stringify({ where: { and: [{ or: [{ and: [{ or: MIXED_BODY.filters }] }] }] } })]],
      ['double-qualified sort', ['screen', '--body', JSON.stringify({ ...MIXED_BODY, sort: { ...MIXED_BODY.sort, field: 'is_total_revenue@annual' } })]],
      ['31 distinct plain Matrix fields', ['metrics', 'matrix', 'AAPL', '--metrics', Array.from({ length: 31 }, (_, i) => `metric_${i}`).join(',')]],
      ['identity pin in --filter', ['screen', '--filter', 'sector@annual:eq:Technology']],
      ['duplicate pin in --filter', ['screen', '--filter', 'is_total_revenue@annual@ttm:gt:0']],
      ['duplicate effective --columns', ['screen', '--basis', 'ttm', '--filter', 'is_total_revenue:gt:0', '--columns', 'is_total_revenue@ttm,is_total_revenue']],
      ['raw --body duplicate effective columns', ['screen', '--body', JSON.stringify({ basis: 'ttm', filters: [{ field: 'is_total_revenue', op: 'gt', value: 0 }], columns: [{ field: 'is_total_revenue', basis: 'ttm' }, 'is_total_revenue'] })]],
      ['duplicate effective Matrix --metrics', ['metrics', 'matrix', 'AAPL', '--metrics', 'is_total_revenue@ttm,is_total_revenue', '--basis', 'ttm']],
      ['blank slot in mixed Matrix --metrics', ['metrics', 'matrix', 'AAPL', '--metrics', 'is_total_revenue@annual,,is_total_revenue']],
      ['identity pin in Matrix --metrics', ['metrics', 'matrix', 'AAPL', '--metrics', 'sector@annual,is_total_revenue']],
    ])('rejects %s locally with exit 2 and zero HTTP requests', async (_label, args) => {
      const { code, stdout, stderr } = await invd(...args);
      expect(code).toBe(2);
      expect(seen).toEqual([]);
      expect(stdout + stderr).not.toContain('fixture');
    }, 30_000);

    it('surfaces API-side 400 refusal with exit 2 and no secret leakage', async () => {
      const { code, stdout, stderr } = await invd(
        'screen',
        '--filter', 'unsupported_metric@annual:gt:0',
      );
      expect(code).toBe(2);
      expect(seen).toHaveLength(1);
      expect(stderr).toContain('invalid_parameter');
      expect(stdout + stderr).not.toContain('fixture');
    }, 30_000);
  });

  describe('whole-universe filterless Screen walk', () => {
    it('walks 5,500 fixture rows in 28 pages / 140 credits with CIK relaxed and limit 200 when --yes is passed', async () => {
      const { code, stdout, stderr } = await invd(
        'screen', '--columns', 'is_total_revenue', '--all', '--yes', '--output', 'jsonl',
      );
      expect(code).toBe(0);
      expect(seen).toHaveLength(28);
      expect(seen[0]?.body).toEqual({ columns: ['is_total_revenue'], sort: 'cik', consistency: 'relaxed' });
      expect(seen[0]?.body).not.toHaveProperty('filters');
      expect(seen[0]?.body).not.toHaveProperty('where');
      expect(new URLSearchParams(seen[0]?.rawQuery).get('limit')).toBe('200');
      const lines = stdout.trim().split('\n');
      expect(lines).toHaveLength(5_500);
      expect(stderr).toContain('28 pages, 140 credits');
    }, 30_000);

    it('refuses non-interactive overrun before cumulative spend exceeds 50 credits without --yes', async () => {
      const { code, stderr } = await invd(
        'screen', '--columns', 'is_total_revenue', '--all', '--output', 'jsonl',
      );
      expect(code).toBe(2);
      expect(seen).toHaveLength(10); // 10 pages * 5 credits = 50 credits; stopped before page 11
      expect(stderr).toContain('exceed 50 credits');
    }, 30_000);

    it('preserves explicit --sort, --consistency, --limit, and --as-of on filterless Screen requests', async () => {
      const { code } = await invd(
        'screen', 'list', '--columns', 'is_total_revenue', '--sort', '-is_total_revenue', '--consistency', 'strict', '--limit', '50', '--as-of', '2025-12-31', '--json',
      );
      expect(code).toBe(0);
      expect(seen).toHaveLength(1);
      expect(seen[0]?.body).toEqual({
        columns: ['is_total_revenue'],
        sort: '-is_total_revenue',
        consistency: 'strict',
        as_of: '2025-12-31',
      });
      expect(new URLSearchParams(seen[0]?.rawQuery).get('limit')).toBe('50');
    }, 30_000);
  });
});
