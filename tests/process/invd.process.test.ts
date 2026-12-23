import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CompiledCli, type Outcome } from './compiled-cli.js';
import { answer, StubApi } from './stub-api.js';

/**
 * The compiled binary as scripts and people run it: exact stdout, stderr and exit code, through pipes and on a real
 * terminal, against a local stub. No key of the person and no live API is ever used (`CompiledCli.sandbox`).
 */

interface ProblemVector {
  id: string;
  kind: string;
  response?: { status: number; headers: Record<string, string>; body: unknown };
}

const vectors: ProblemVector[] = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../api-contract.json', import.meta.url)), 'utf8'),
).problem_vectors.vectors;

const holiday = (day: string) => ({ day, event_name: 'Closed' });
const page = (rows: unknown[], next: string | null, meta: unknown = { request_id: 'r' }) =>
  ({ data: rows, has_more: next !== null, next_cursor: next, meta });
const ANSI = /\u001b\[/;
const TIMEOUT = 60_000;

let cli: CompiledCli;
let api: StubApi;

beforeAll(async () => {
  cli = new CompiledCli();
  api = await new StubApi().start();
}, 180_000);

afterAll(async () => {
  await api?.stop();
  cli?.dispose();
});

beforeEach(() => { api.take(); });

const keyed = (extra: Record<string, string> = {}) => cli.sandbox({ INVD_API_KEY: 'k', INVD_BASE_URL: api.base, ...extra });
const run = (...args: string[]): Promise<Outcome> => cli.run(args, keyed());

/** stdout as the one JSON object it must be: compact, one line feed at the end, nothing else. */
const oneObject = (outcome: Outcome): Record<string, any> => {
  expect(outcome.stdout.endsWith('\n')).toBe(true);
  const text = outcome.stdout.slice(0, -1);
  expect(text).not.toContain('\n');
  const value = JSON.parse(text);
  expect(JSON.stringify(value)).toBe(text);
  return value;
};
const records = (outcome: Outcome): Array<Record<string, any>> => outcome.stdout.trimEnd().split('\n').map(line => JSON.parse(line));

/** Three pages; `cut` answers the request for that cursor instead. */
const serveHolidays = (cut: { at: string; status: number; body: unknown } | undefined = undefined, meta?: Record<string, unknown>) => {
  api.handler = (_request, response, url) => {
    const cursor = url.searchParams.get('cursor') ?? 'c1';
    if (cut?.at === cursor) {
      answer(response, cut.status, cut.body);
      return;
    }
    const next = { c1: 'c2', c2: 'c3', c3: null }[cursor] ?? null;
    answer(response, 200, page([holiday(cursor)], next, meta ? { request_id: 'r', coverage: meta[cursor] } : undefined));
  };
};
const refusal = (status: number, code: string, rest: Record<string, unknown> = {}) => ({
  type: `https://data.invinite.com/docs/errors#${code}`, title: 'T', status, detail: 'What happened.', code,
  remedy: 'What to do.', action: 'stop', retryable: false, request_id: 'req_1', docs_url: `https://data.invinite.com/docs/errors#${code}`, ...rest,
});

describe('through pipes', () => {
  it('success: the API body as one compact object, stderr empty, exit 0', async () => {
    const body = { ticker: 'AAPL', cik: '0000320193', market_cap: '3512345678901.25', nested: { a: null } };
    api.handler = (_request, response) => answer(response, 200, body);
    expect(await run('companies', 'get', 'AAPL', '--json')).toEqual({ code: 0, stdout: `${JSON.stringify(body)}\n`, stderr: '' });
    expect(api.take()).toEqual(['GET /v1/companies/AAPL']);
  }, TIMEOUT);

  it('a large answer arrives whole on a failure exit (a pipe takes 64 KiB at a time)', async () => {
    const long = 'x'.repeat(400_000);
    api.handler = (_request, response) => answer(response, 409, refusal(409, 'conflict', { detail: long }));
    const outcome = await run('companies', 'get', 'AAPL', '--json');
    expect(outcome.code).toBe(1);
    expect(oneObject(outcome).error.detail).toHaveLength(400_000);
  }, TIMEOUT);

  it('local usage errors: one object, no request, no invented server ids', async () => {
    const cases: Array<[string[], Record<string, unknown>, Record<string, unknown>]> = [
      [['filings', 'AAPL', '--limti', '5', '--json'], { code: 'unknown_parameter' }, { param: '--limti', reason: 'unknown_key', suggestion: '--limit' }],
      [['filngs', 'AAPL', '--json'], { code: 'unknown_parameter' }, { param: 'filngs', reason: 'unknown_key', suggestion: 'filings' }],
      [['companies', 'get', '--json'], {}, { param: 'company', reason: 'required' }],
      [['financials', 'AAPL', '--basis', 'standardised', '--json'], {}, { flag: '--basis', reason: 'enum', suggestion: 'standardized' }],
      [['filings', 'AAPL', '--limit', '--json'], {}, { reason: 'required', flag: '--limit' }],
      [['filings', 'AAPL', '--filed-at-gte', '2026-02-30', '--json'], {}, { flag: '--filed-at-gte', reason: 'format', expected: { format: 'date' } }],
      [['financials', 'AAPL', '-p', 'annual', '--as-of', '2026-01-02', '--filing', '0000320193-25-000079', '--json'], { action: 'ask' }, { reason: 'conflict' }],
      [['companies', 'get', 'AAPL', 'MSFT', '--json'], {}, { reason: 'limit' }],
      [['alerts', '--output', 'json', 'nonsense', 'x'], {}, {}],
    ];
    for (const [args, error, issue] of cases) {
      const outcome = await run(...args);
      const answered = oneObject(outcome);
      expect(outcome.code, args.join(' ')).toBe(2);
      expect(answered, args.join(' ')).toMatchObject({ ok: false, error: { origin: 'cli', exit_code: 2, retryable: false, ...error } });
      for (const member of ['status', 'request_id', 'docs_url', 'type']) expect(answered.error).not.toHaveProperty(member);
      if (Object.keys(issue).length > 0) expect(answered.error.errors[0], args.join(' ')).toMatchObject(issue);
      expect(outcome.stderr).not.toMatch(ANSI);
      expect(outcome.stderr).not.toContain('{"');
      expect(outcome.stderr.length).toBeGreaterThan(0);
    }
    expect(api.take()).toEqual([]);
  }, TIMEOUT);

  it('the same failure for a person: the message on stderr, nothing on stdout', async () => {
    const outcome = await run('financials', 'AAPL', '-p', 'quaterly');
    expect(outcome).toMatchObject({ code: 2, stdout: '' });
    expect(outcome.stderr).toContain('Did you mean quarterly?');
    const removed = await run('holdings', 'AAPL');
    expect(removed.stderr).toContain('was removed in invd 8.0');
    expect(removed.stdout).toBe('');
  }, TIMEOUT);

  it('no key: exit 4 without a request', async () => {
    const outcome = await cli.run(['companies', 'get', 'AAPL', '--json'], cli.sandbox({ INVD_BASE_URL: api.base }));
    expect(outcome.code).toBe(4);
    expect(oneObject(outcome)).toEqual({
      ok: false,
      error: {
        title: 'Unauthorized', detail: 'No API key configured. Run: invd auth login', code: 'unauthorized', retryable: false,
        action: 'authenticate', remedy: 'Run: invd auth login', origin: 'cli', exit_code: 4,
      },
    });
    expect(api.take()).toEqual([]);
  }, TIMEOUT);

  it('every refusal vector of the API contract reaches a script with the members REST sent', async () => {
    const expected: Record<string, number> = {
      unauthorized: 4, plan_required: 6, insufficient_credits: 6, not_covered: 3, rate_limited: 1, unavailable: 1, internal: 1,
      conflict: 1, future_code: 1, invalid_parameter: 2, unknown_parameter: 2,
    };
    const refusals = vectors.filter(vector => (vector.response?.status ?? 0) >= 400);
    expect(refusals.length).toBeGreaterThan(15);
    for (const { id, response } of refusals) {
      if (!response) continue;
      api.handler = (_request, reply) => {
        reply.writeHead(response.status, response.headers);
        reply.end(typeof response.body === 'string' ? response.body : JSON.stringify(response.body));
      };
      const outcome = await run('companies', 'get', 'AAPL', '--json');
      const { error, ok } = oneObject(outcome);
      expect(ok).toBe(false);
      if (id === 'non-json-upstream') {
        expect(error).toEqual({
          title: 'Unavailable', status: 502, detail: 'Request failed with status 502', code: 'unavailable', action: 'wait',
          retryable: false, retry_after_ms: 0, upstream: true, origin: 'api', exit_code: 1,
        });
        expect(outcome.stdout).not.toContain('html');
        continue;
      }
      const body = response.body as Record<string, unknown>;
      expect(error, id).toMatchObject(body);
      expect(error.exit_code, id).toBe(outcome.code);
      expect(outcome.code, id).toBe(expected[String(body.code)]);
      expect(outcome.stderr, id).toContain(`(${String(body.code)})`);
      expect(api.take(), id).toHaveLength(1);
    }
  }, 180_000);

  it('a refusal without --json: three stderr lines with the support id, stdout empty', async () => {
    api.handler = (_request, response) => answer(response, 403, refusal(403, 'plan_required', { detail: 'This endpoint needs the Pro plan.' }));
    expect(await run('companies', 'get', 'AAPL')).toEqual({
      code: 6, stdout: '',
      stderr: '✗ This endpoint needs the Pro plan.  (plan_required)\n  This operation needs the Pro plan: invd me show\n  req_1  ·  https://data.invinite.com/docs/errors#plan_required\n',
    });
  }, TIMEOUT);

  it('credits: exit 6, asked once', async () => {
    api.handler = (_request, response) => answer(response, 402, refusal(402, 'insufficient_credits'));
    const outcome = await run('market', 'holidays', '--all', '--json');
    expect(outcome.code).toBe(6);
    expect(oneObject(outcome)).toMatchObject({ ok: false, error: { code: 'insufficient_credits', action: 'stop', request_id: 'req_1', exit_code: 6 } });
    expect(api.take()).toHaveLength(1);
  }, TIMEOUT);

  it('integrity: a download whose bytes differ saves nothing, exit 5, one object', async () => {
    const good = createHash('sha256').update('good').digest('hex');
    api.handler = (_request, response, url) => {
      if (url.pathname === '/file.pdf') response.writeHead(200, { 'Content-Type': 'application/pdf' }).end('evil');
      else answer(response, 200, { id: 'n1', title: 'T', pdf: { url: `${api.base}/file.pdf`, sha256: good, bytes: 4 } });
    };
    const sandbox = keyed();
    const outcome = await cli.run(['news', 'get', 'n1', '--save', 'n1.pdf', '--json'], sandbox);
    expect(outcome.code).toBe(5);
    expect(oneObject(outcome)).toMatchObject({ id: 'n1', title: 'T', ok: false, error: { code: 'integrity_failed', action: 'stop', origin: 'cli', exit_code: 5 } });
    expect(readdirSync(sandbox.cwd)).toEqual([]);
  }, TIMEOUT);

  it('a background job that failed is still one object: the job with its id, ok and error', async () => {
    api.handler = (_request, response) => answer(response, 202, { export_id: 'bx_1', status: 'failed', error_code: 'internal' });
    const outcome = await run('bulk', 'export', '--dataset', 'f13', '--company', 'AAPL', '--from', '2026-01-01', '--to', '2026-06-30', '--wait', '--json');
    expect(outcome.code).toBe(1);
    expect(oneObject(outcome)).toMatchObject({ export_id: 'bx_1', status: 'failed', ok: false, error: { code: 'job_failed', action: 'stop', origin: 'cli' } });
    expect(api.take()).toEqual(['POST /v1/bulk/exports']);
  }, TIMEOUT);

  it('--json --all: every row in ONE object; each page asked for once', async () => {
    serveHolidays(undefined, { c1: { state: 'complete' }, c2: { state: 'partial' }, c3: { state: 'complete' } });
    const outcome = await run('market', 'holidays', '--all', '--json');
    expect(outcome.code).toBe(0);
    const value = oneObject(outcome);
    expect(value).toMatchObject({ data: [holiday('c1'), holiday('c2'), holiday('c3')], has_more: false, next_cursor: null, pages: 3 });
    // The second page said its coverage is partial: not lost behind the first page's meta.
    expect(value.page_meta.map((meta: { coverage: { state: string } }) => meta.coverage.state)).toEqual(['complete', 'partial', 'complete']);
    expect(value).not.toHaveProperty('ok');
    expect(api.take()).toEqual(['GET /v1/market-holidays', 'GET /v1/market-holidays?cursor=c2', 'GET /v1/market-holidays?cursor=c3']);
  }, TIMEOUT);

  it('a partial walk: the rows, the exact cursor and the error; exit 7 in every format', async () => {
    const cut = { at: 'c3', status: 500, body: refusal(500, 'internal') };
    serveHolidays(cut);
    const json = await run('market', 'holidays', '--all', '--json');
    expect(json.code).toBe(7);
    expect(oneObject(json)).toMatchObject({
      data: [holiday('c1'), holiday('c2')], has_more: true, next_cursor: 'c3', pages: 2, ok: false,
      error: { code: 'internal', request_id: 'req_1', origin: 'api', exit_code: 7 },
    });
    const jsonl = await run('market', 'holidays', '--all', '--jsonl');
    expect(jsonl.code).toBe(7);
    expect(records(jsonl)).toEqual([
      { type: 'row', data: holiday('c1') }, { type: 'row', data: holiday('c2') },
      expect.objectContaining({ type: 'partial', rows: 2, pages: 2, has_more: true, next_cursor: 'c3', ok: false, error: expect.objectContaining({ code: 'internal', exit_code: 7 }) }),
    ]);
    // People's formats keep the billed rows too.
    const plain = await run('market', 'holidays', '--all', '--plain');
    expect(plain.code).toBe(7);
    expect(plain.stdout).toContain('c1');
    expect(plain.stdout).toContain('c2');
    expect(plain.stderr).toContain('Stopped after 2 row(s) — resume with --cursor c3');
    const raw = await run('market', 'holidays', '--all');
    expect([raw.code, raw.stdout]).toEqual([7, `${JSON.stringify(holiday('c1'))}\n${JSON.stringify(holiday('c2'))}\n`]);
    // Resumed from the cursor: only the missing page is asked for.
    serveHolidays();
    api.take();
    expect(oneObject(await run('market', 'holidays', '--all', '--json', '--cursor', 'c3')).data).toEqual([holiday('c3')]);
    expect(api.take()).toEqual(['GET /v1/market-holidays?cursor=c3']);
  }, TIMEOUT);

  it('--jsonl ends with exactly one record: complete, error, or partial at --max-pages', async () => {
    serveHolidays();
    const complete = await run('market', 'holidays', '--all', '--jsonl');
    expect([complete.code, records(complete).at(-1)]).toEqual([0, { type: 'complete', rows: 3, has_more: false, next_cursor: null, pages: 3, meta: { request_id: 'r' } }]);
    const first = await run('market', 'holidays', '--jsonl');
    expect([first.code, records(first).at(-1)]).toEqual([0, { type: 'complete', rows: 1, has_more: true, next_cursor: 'c2', pages: 1, meta: { request_id: 'r' } }]);
    api.take();
    const bounded = await run('market', 'holidays', '--all', '--jsonl', '--max-pages', '2');
    expect(bounded.code).toBe(7);
    expect(records(bounded).at(-1)).toMatchObject({ type: 'partial', rows: 2, next_cursor: 'c3', error: { code: 'result_too_large', action: 'edit', origin: 'cli' } });
    expect(api.take()).toHaveLength(2);
    api.handler = (_request, response) => answer(response, 401, refusal(401, 'unauthorized', { action: 'authenticate' }));
    const failed = await run('market', 'holidays', '--all', '--jsonl');
    expect(failed.code).toBe(4);
    expect(records(failed)).toEqual([expect.objectContaining({ type: 'error', rows: 0, ok: false })]);
    const usage = await run('market', 'holidays', '--jsonl', '--nope');
    expect(usage.code).toBe(2);
    expect(records(usage)).toEqual([expect.objectContaining({ type: 'error', rows: 0, ok: false })]);
  }, TIMEOUT);

  it('an API that repeats its cursor is asked no third time', async () => {
    api.handler = (_request, response) => answer(response, 200, page([holiday('x')], 'same'));
    const outcome = await run('market', 'holidays', '--all', '--json');
    expect(outcome.code).toBe(7);
    expect(oneObject(outcome)).toMatchObject({ data: [holiday('x'), holiday('x')], ok: false });
    expect(api.take()).toHaveLength(2);
    // Also when the walk started at that cursor, and when the API claims more rows without naming a cursor.
    expect((await run('market', 'holidays', '--all', '--json', '--cursor', 'same')).code).toBe(7);
    expect(api.take()).toHaveLength(1);
    api.handler = (_request, response) => answer(response, 200, { data: [], has_more: true, next_cursor: null, meta: {} });
    const nameless = await run('market', 'holidays', '--all', '--json');
    expect(nameless.code).toBe(1);
    expect(oneObject(nameless)).toMatchObject({ has_more: true, next_cursor: null, ok: false });
    const namelessStream = await run('market', 'holidays', '--all', '--jsonl');
    expect(records(namelessStream).at(-1)).toMatchObject({ type: 'error', has_more: true, next_cursor: null, ok: false });
    api.handler = (_request, response) => answer(response, 200, page([holiday('x')], 'same'));
    api.take();
    expect((await run('api', '/v1/market-holidays?cursor=same', '--paginate', '--json')).code).toBe(7);
    expect(api.take()).toHaveLength(1);
    // An empty page is no reason to lose the cursor.
    api.handler = (_request, response) => answer(response, 200, page([], 'c2'));
    const empty = await run('market', 'holidays', '--all', '--max-pages', '1');
    expect([empty.code, empty.stdout]).toEqual([7, '']);
    expect(empty.stderr).toContain('--cursor c2');
  }, TIMEOUT);

  it.each([['SIGINT', 130], ['SIGTERM', 143]] as const)('%s during a walk: the rows so far, the cursor, exit %i; the page is not asked again', async (signal, code) => {
    for (const format of ['--json', '--jsonl', '--plain']) {
      let waiting: () => void = () => undefined;
      const asked = new Promise<void>(resolve => { waiting = resolve; });
      api.handler = (_request, response, url) => {
        if (url.searchParams.get('cursor') === 'c2') waiting(); // never answered
        else answer(response, 200, page([holiday('c1')], 'c2'));
      };
      const { child, done } = cli.start(['market', 'holidays', '--all', format], keyed());
      await asked;
      child.kill(signal);
      const outcome = await done;
      expect(outcome.code, format).toBe(code);
      expect(outcome.stderr).toContain('Stopped after 1 row(s) — resume with --cursor c2');
      if (format === '--json') {
        expect(oneObject(outcome)).toMatchObject({ data: [holiday('c1')], has_more: true, next_cursor: 'c2', ok: false, error: { code: 'interrupted', action: 'stop', exit_code: code } });
      } else if (format === '--jsonl') {
        expect(records(outcome).at(-1)).toMatchObject({ type: 'partial', rows: 1, next_cursor: 'c2', error: { code: 'interrupted' } });
      } else {
        expect(outcome.stdout).toContain('c1');
      }
      expect(api.take()).toHaveLength(2);
    }
  }, TIMEOUT);

  it('an interrupted or unanswered write is outcome_unknown and sent once', async () => {
    let waiting: () => void = () => undefined;
    const asked = new Promise<void>(resolve => { waiting = resolve; });
    api.handler = () => waiting();
    const { child, done } = cli.start(['alerts', 'pause', 'alt_1', '--json'], keyed());
    await asked;
    child.kill('SIGINT');
    const interrupted = await done;
    expect(interrupted.code).toBe(130);
    expect(oneObject(interrupted).error).toMatchObject({ code: 'outcome_unknown', action: 'discover', retryable: false });
    expect(api.take()).toEqual(['POST /v1/alerts/alt_1:pause']);

    const timedOut = await cli.run(['alerts', 'pause', 'alt_1', '--json'], keyed({ INVD_TIMEOUT_SECONDS: '1' }));
    expect(timedOut.code).toBe(1);
    expect(oneObject(timedOut).error).toMatchObject({ code: 'outcome_unknown', action: 'discover', retryable: false });
    expect(api.take()).toHaveLength(1);

    const read = await cli.run(['companies', 'get', 'AAPL', '--json'], keyed({ INVD_TIMEOUT_SECONDS: '1' }));
    expect(oneObject(read).error).toMatchObject({ code: 'timeout', action: 'wait', retryable: true });
    expect(api.take()).toHaveLength(1);

    api.handler = (_request, response) => answer(response, 503, refusal(503, 'unavailable', { action: 'wait' }), { 'Retry-After': '0' });
    expect((await run('alerts', 'pause', 'alt_1', '--json')).code).toBe(1);
    expect(api.take()).toHaveLength(1);
  }, TIMEOUT);

  it('a delete, a secret rotation and a test never run in a pipe, with --yes neither, through invd api neither', async () => {
    const commands = [
      ['webhooks', 'delete', 'whk_1'], ['webhooks', 'rotate-secret', 'whk_1'], ['webhooks', 'test', 'whk_1'], ['alerts', 'test', 'alt_1'],
      ['api', 'DELETE', '/v1/webhooks/whk_1'], ['api', 'POST', '/v1/webhooks/whk_1:rotate-secret'], ['api', 'POST', '/v1/webhooks/whk_1%3Atest'],
      ['api', 'POST', '/v1/me/change-approvals/chg_1:approve'], ['api', 'POST', '/v1//me/change-approvals/chg_1%3Aapprove/'],
    ];
    for (const command of commands) {
      const outcome = await run(...command, '--yes', '--json');
      expect(outcome.code, command.join(' ')).toBe(2);
      expect(oneObject(outcome), command.join(' ')).toMatchObject({ ok: false, error: { action: 'ask', origin: 'cli' } });
    }
    const batch = JSON.stringify({ items: [{ op: 'pause', id: 'alt_1' }, { op: 'delete', id: 'alt_2' }] });
    const deletes = await run('alerts', 'batch', '--body', batch, '--yes', '--json');
    expect([deletes.code, oneObject(deletes).error.code]).toEqual([2, 'approval_required']);
    // A base_url that already holds /v1 (or a prefix) hides nothing.
    for (const prefix of ['/v1', '/proxy/v1']) {
      for (const path of ['/webhooks/whk_1:test', '/webhooks/whk_1:rotate-secret', '/me/change-approvals/chg_1:approve']) {
        expect((await cli.run(['api', 'POST', path, '--json'], keyed({ INVD_BASE_URL: `${api.base}${prefix}` }))).code, prefix + path).toBe(2);
      }
    }
    expect(api.take()).toEqual([]);
  }, TIMEOUT);

  it('a batch with refused items is no success: one line per item, exit 7, and exit 1 when every item was refused', async () => {
    const done = { index: 0, op: 'pause', ok: true, result: 'paused', alert: { id: 'alt_1' }, error: null };
    const refused = { index: 1, op: 'pause', ok: false, result: null, alert: null, error: { code: 'not_found', detail: 'No alert alt_2.', param: null, remedy: 'List them.' } };
    const items = JSON.stringify({ items: [{ op: 'pause', id: 'alt_1' }, { op: 'pause', id: 'alt_2' }] });
    const send = (results: unknown[], ...flags: string[]) => {
      api.handler = (_request, response) => answer(response, 200, { results });
      return run('alerts', 'batch', '--body', items, ...flags);
    };
    for (const [results, code] of [[[done], 0], [[done, refused], 7], [[refused], 1]] as const) {
      const json = await send([...results], '--json');
      expect(json.code).toBe(code);
      expect(oneObject(json)).toMatchObject(code === 0
        ? { results }
        : { ok: false, results, error: { code: 'batch_items_refused', action: 'edit', retryable: false, exit_code: code } });
      const piped = await send([...results]);
      expect(piped.code).toBe(code);
      expect(piped.stdout.trimEnd().split('\n')).toHaveLength(1 + results.length);
      expect(piped.stdout.includes('No alert alt_2.')).toBe(code !== 0);
    }
    const jq = await send([done, refused], '--jq', '.results[].ok');
    expect([jq.code, jq.stdout]).toEqual([7, 'true\nfalse\n']);
    const users = [{ index: 0, ok: false, result: null, alert_user: null, error: refused.error }];
    api.handler = (_request, response) => answer(response, 200, { results: users });
    expect((await run('alert-users', 'batch', '--body', '{"items":[{"external_user_id":"u"}]}')).code).toBe(1);
  }, TIMEOUT);

  it('a page that is not the API is never a success, and a gateway failure of a write is outcome_unknown', async () => {
    const html = (status: number) => (_request: unknown, response: import('node:http').ServerResponse) => { response.writeHead(status, { 'Content-Type': 'text/html' }).end('<html>Sign in</html>'); };
    api.handler = html(200);
    for (const args of [['companies', 'get', 'AAPL'], ['market', 'holidays', '--all'], ['api', '/v1/me']]) {
      const outcome = await run(...args, '--json');
      expect(outcome.code, args.join(' ')).toBe(1);
      expect(oneObject(outcome)).toMatchObject({ ok: false, error: { code: 'unavailable', action: 'stop' } });
      expect(outcome.stdout).not.toContain('Sign in');
    }
    api.handler = html(504);
    api.take();
    const write = await run('alerts', 'pause', 'alt_1', '--json');
    expect(oneObject(write).error).toMatchObject({ code: 'outcome_unknown', action: 'discover', retryable: false });
    expect(api.take()).toHaveLength(1);
  }, TIMEOUT);

  it('reads no page ahead of a slow reader, and none after the interrupt', async () => {
    let served = 0;
    api.handler = (_request, response) => {
      served += 1;
      answer(response, 200, page([holiday('x'.repeat(300_000))], `c${served}`));
    };
    const { child, done } = cli.start(['market', 'holidays', '--all', '--jsonl'], keyed());
    child.stdout?.pause();
    await new Promise(resolve => setTimeout(resolve, 1500));
    const before = served;
    expect(before).toBeLessThanOrEqual(2);
    child.kill('SIGINT');
    await new Promise(resolve => setTimeout(resolve, 500));
    child.stdout?.resume();
    expect((await done).code).toBe(130);
    expect(served).toBe(before);
  }, TIMEOUT);

  it('a long walk into a slow pipe arrives whole and without a warning', async () => {
    let served = 0;
    api.handler = (_request, response) => {
      served += 1;
      answer(response, 200, page([holiday(`${served}`.padEnd(100_000, 'x'))], served < 25 ? `c${served}` : null));
    };
    const { child, done } = cli.start(['market', 'holidays', '--all', '--jsonl'], keyed());
    child.stdout?.pause();
    setTimeout(() => child.stdout?.resume(), 300);
    const outcome = await done;
    expect([outcome.code, outcome.stderr]).toEqual([0, '']);
    expect(records(outcome).at(-1)).toMatchObject({ type: 'complete', rows: 25, pages: 25 });
  }, TIMEOUT);

  it('refuses what would cost a request first: a wrong --jq; a call that does not exist is exit 3', async () => {
    api.handler = (_request, response) => answer(response, 200, page([], null));
    expect((await run('filings', 'AAPL', '--jq', 'foo(')).code).toBe(2);
    expect(api.take()).toEqual([]);
    const missing = await run('events', 'transcript', 'AAPL', '2031Q1', '--json');
    expect(missing.code).toBe(3);
    expect(oneObject(missing).error).toMatchObject({ code: 'not_found', action: 'discover', origin: 'cli' });
  }, TIMEOUT);

  it('a billed answer survives the jq binary: more than 1 MB passes, a failing filter leaves it in a private file', async () => {
    api.handler = (_request, response) => answer(response, 200, page([holiday('a')], null));
    /** Any `jq` on PATH: accepts every expression when it is checked (`-n`), then does `body` with the answer. */
    const withJq = (body: string) => {
      const sandbox = keyed();
      const bin = join(sandbox.cwd, 'bin');
      const temp = join(sandbox.cwd, 'tmp');
      mkdirSync(bin);
      mkdirSync(temp);
      writeFileSync(join(bin, 'jq'), `#!/bin/sh\n[ "$1" = -n ] && exit 0\ncat > /dev/null\n${body}\n`);
      chmodSync(join(bin, 'jq'), 0o755);
      return { ...sandbox, env: { ...sandbox.env, PATH: `${bin}:/usr/bin:/bin`, TMPDIR: temp } };
    };
    const filter = ['market', 'holidays', '--jq', '.data | map(.day)'];
    const large = await cli.run(filter, withJq('head -c 3000000 /dev/zero | tr "\\0" x'));
    expect([large.code, large.stdout.length, large.stderr]).toEqual([0, 3_000_001, '']);

    for (const [body, code, cause] of [['echo "jq: error: boom" >&2; exit 5', 2, 'boom'], ['kill -9 $$', 2, 'SIGKILL']] as const) {
      api.take();
      const failed = await cli.run(filter, withJq(body));
      expect([failed.code, failed.stdout], cause).toEqual([code, '']);
      expect(failed.stderr).toContain(cause);
      expect(failed.stderr).not.toContain('install jq');
      const file = /kept in (\S+answer\.json)/.exec(failed.stderr)?.[1] ?? '';
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(page([holiday('a')], null));
      expect(statSync(file).mode & 0o077).toBe(0);
      expect(api.take()).toHaveLength(1);
    }

    const sandbox = keyed();
    const none = await cli.run(filter, { ...sandbox, env: { ...sandbox.env, PATH: sandbox.cwd } });
    expect(none.code).toBe(2);
    expect(none.stderr).toContain('install jq');
    // A jq that is there but cannot run is not a missing one.
    const broken = withJq('');
    chmodSync(join(broken.cwd, 'bin/jq'), 0o644);
    const refused = await cli.run(filter, { ...broken, env: { ...broken.env, PATH: join(broken.cwd, 'bin') } });
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain('EACCES');
    expect(refused.stderr).not.toContain('install jq');
    expect(api.take()).toEqual([]);
  }, TIMEOUT);

  it('invd api --json: one object for a body, a refusal, an empty answer and every page', async () => {
    api.handler = (_request, response) => answer(response, 200, { a: 1 });
    expect(await run('api', '/v1/me', '--json')).toEqual({ code: 0, stdout: '{"a":1}\n', stderr: '' });
    expect((await run('api', '/v1/me')).stdout).toBe('{\n  "a": 1\n}\n');
    api.handler = (_request, response) => answer(response, 404, refusal(404, 'not_found', { action: 'discover' }));
    const refused = await run('api', '/v1/companies/NOPE', '--json');
    expect(refused.code).toBe(3);
    expect(oneObject(refused)).toMatchObject({ ok: false, error: { code: 'not_found', request_id: 'req_1', origin: 'api', exit_code: 3 } });
    api.handler = (_request, response) => { response.writeHead(204).end(); };
    expect((await run('api', 'POST', '/v1/alerts/alt_1:pause', '--json')).stdout).toBe('{"ok":true,"status":204}\n');
    serveHolidays();
    expect(oneObject(await run('api', '/v1/market-holidays', '--paginate', '--json')).data).toHaveLength(3);
    expect(records(await run('api', '/v1/market-holidays', '--paginate', '--jsonl')).map(record => record.type)).toEqual(['row', 'row', 'row', 'complete']);
    api.take();
    const plan = await run('api', 'DELETE', '/v1/webhooks/whk_1', '--dry-run', '--json');
    expect(oneObject(plan)).toMatchObject({ dry_run: true, operation: 'deleteWebhook', needs_person: expect.any(String) });
    expect(api.take()).toEqual([]);
  }, TIMEOUT);

  it('alert-events tail --jsonl: records, and a last one with the event to resume after', async () => {
    const event = { id: 'evt_2', type: 'alert.fired' };
    let printed: () => void = () => undefined;
    const second = new Promise<void>(resolve => { printed = resolve; });
    api.handler = (_request, response, url) => {
      const after = url.searchParams.get('after');
      answer(response, 200, page(after === 'evt_1' ? [event] : [], null));
      if (after === 'evt_2') printed();
    };
    const { child, done } = cli.start(['alert-events', 'tail', '--after', 'evt_1', '--interval', '1', '--jsonl'], keyed());
    await second;
    child.kill('SIGINT');
    const outcome = await done;
    expect(outcome.code).toBe(130);
    expect(records(outcome)).toEqual([
      { type: 'row', data: event },
      expect.objectContaining({ type: 'partial', rows: 1, has_more: true, after: 'evt_2', ok: false }),
    ]);
    expect(outcome.stderr).toContain('resume with --after evt_2');
  }, TIMEOUT);

  it('a reader that goes away stops the walk: no page is billed for nobody', async () => {
    let served = 0;
    api.handler = (_request, response) => {
      served += 1;
      setTimeout(() => answer(response, 200, page([holiday('x'.repeat(1000))], `c${served}`)), 20);
    };
    const { child, done } = cli.start(['market', 'holidays', '--all'], keyed());
    child.stdout?.once('data', () => child.stdout?.destroy());
    const outcome = await done;
    expect(outcome.code).toBe(7);
    expect(outcome.stderr).not.toContain('EPIPE');
    expect(served).toBeLessThan(6);
  }, TIMEOUT);

  it('reads and writes only its own config file, also in the directory shared with the Web CLI', async () => {
    const sandbox = keyed();
    const set = await cli.run(['config', 'set', 'output', 'json'], sandbox);
    expect(set).toMatchObject({ code: 0, stdout: '' });
    expect(readdirSync(sandbox.env.INVD_CONFIG_DIR ?? '')).toEqual(['invd.toml']);
    expect(existsSync(join(sandbox.env.HOME ?? '', '.config'))).toBe(false);
    // `output = json` is the machine channel too: a local error is an object, also before a command is known.
    const usage = await cli.run(['companies', 'get', 'AAPL', '--nope'], sandbox);
    expect(oneObject(usage)).toMatchObject({ ok: false, error: { code: 'unknown_parameter' } });
    const listed = await cli.run(['config', 'list', '--json'], sandbox);
    expect(oneObject(listed).settings.find((row: { key: string }) => row.key === 'api_key').value).toBe('k…');
  }, TIMEOUT);
});

describe('on a terminal', () => {
  const everything = ['stdin', 'stdout', 'stderr'] as const;

  it('prints a coloured table for a person; --json on the same terminal is the plain object', async () => {
    serveHolidays();
    const table = await cli.terminal(['market', 'holidays'], { tty: everything, sandbox: keyed() });
    expect(table.code).toBe(0);
    expect(table.terminal).toMatch(ANSI);
    const json = await cli.terminal(['market', 'holidays', '--json'], { tty: everything, sandbox: keyed() });
    expect(json.code).toBe(0);
    expect(json.terminal.trim()).toBe(JSON.stringify(page([holiday('c1')], 'c2')));
  }, TIMEOUT);

  it('stderr to a file holds no colour while stdout is the terminal', async () => {
    api.handler = (_request, response) => answer(response, 404, refusal(404, 'not_found'));
    const outcome = await cli.terminal(['companies', 'get', 'NOPE'], { tty: ['stdin', 'stdout'], sandbox: keyed() });
    expect(outcome.code).toBe(3);
    expect(outcome.stderr).toContain('✗ What happened.  (not_found)');
    expect(outcome.stderr).not.toMatch(ANSI);
  }, TIMEOUT);

  it('invd api keeps --input <file> and --no-input apart, in either order', async () => {
    const sandbox = keyed();
    const file = join(sandbox.cwd, 'body.json');
    writeFileSync(file, '{"items":[{"op":"delete","id":"alt_1"}]}');
    for (const flags of [['--input', file, '--no-input'], ['--no-input', '--input', file]]) {
      const plan = await cli.run(['api', 'POST', '/v1/alerts:batch', ...flags, '--dry-run', '--json'], sandbox);
      expect(oneObject(plan).body, flags.join(' ')).toEqual({ items: [{ op: 'delete', id: 'alt_1' }] });
      const refused = await cli.terminal(['api', 'POST', '/v1/alerts:batch', ...flags], { tty: ['stdin', 'stdout', 'stderr'], sandbox });
      expect([refused.code, refused.timedOut], flags.join(' ')).toEqual([2, false]);
    }
    expect(api.take()).toEqual([]);
  }, TIMEOUT);

  it('asks a person before a delete, --yes or not, on stderr; yes sends it once, no sends nothing', async () => {
    api.handler = (_request, response) => { response.writeHead(204).end(); };
    const yes = await cli.terminal(['webhooks', 'delete', 'whk_1', '--yes', '--json'], { tty: ['stdin', 'stderr'], answers: [['Continue?', 'y\r']], sandbox: keyed() });
    expect(yes).toMatchObject({ code: 0, timedOut: false, stdout: '{"ok":true,"status":204}\n' });
    expect(yes.terminal).toContain('It deletes the webhook for good');
    expect(api.take()).toEqual(['DELETE /v1/webhooks/whk_1']);
    const no = await cli.terminal(['webhooks', 'delete', 'whk_1', '--json'], { tty: ['stdin', 'stderr'], answers: [['Continue?', '\r']], sandbox: keyed() });
    expect(no.code).toBe(2);
    expect(oneObject(no)).toMatchObject({ ok: false, error: { code: 'approval_declined', action: 'stop' } });
    const quiet = await cli.terminal(['webhooks', 'delete', 'whk_1', '--no-input'], { tty: everything, sandbox: keyed() });
    expect([quiet.code, quiet.timedOut]).toEqual([2, false]);
    expect(api.take()).toEqual([]);
  }, TIMEOUT);

  it('Ctrl-C at the question exits 130 and sends nothing', async () => {
    const outcome = await cli.terminal(['webhooks', 'delete', 'whk_1', '--json'], { tty: ['stdin', 'stderr'], answers: [['Continue?', '\u0003']], sandbox: keyed() });
    expect(outcome.code).toBe(130);
    expect(oneObject(outcome)).toMatchObject({ ok: false, error: { code: 'interrupted' } });
    expect(api.take()).toEqual([]);
  }, TIMEOUT);
});
