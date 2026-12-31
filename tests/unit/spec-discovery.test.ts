import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProgram, loadManifest } from '../../src/cli.js';
import { setJsonMode } from '../../src/shared/spinner.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TASK9_OPENAPI_SHA256 = '166049788b47b8a4f2450c211c78ba624307bda497db1ff8aab46e314c755790';
const TASK9_CONTRACT_SHA256 = '080a31a84b502b7d50a5c3196cc170c1fbbffef90e799489f3d835e55efd3c10';
const TASK9_CONTRACT_FINGERPRINT = 'b92a1908a62080a4f79b28413bd9f9ca9fe074103d173d936082a3ac83e404b0';

const sha256File = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

const jsonResponse = (body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) =>
  new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });

let out: string[];
let err: string[];
let exitCode: number | undefined;

const run = async (...args: string[]) => {
  const program = createProgram()
    .exitOverride()
    .configureOutput({
      writeOut: text => { out.push(text); },
      writeErr: text => { err.push(text); },
    });
  for (const child of program.commands) {
    child.configureOutput({
      writeOut: text => { out.push(text); },
      writeErr: text => { err.push(text); },
    });
    for (const sub of child.commands) {
      sub.configureOutput({
        writeOut: text => { out.push(text); },
        writeErr: text => { err.push(text); },
      });
    }
  }
  await program.parseAsync(['node', 'invd', ...args]);
};

const calls = () => vi.mocked(fetch).mock.calls.map(([url, init]) => ({ url: new URL(String(url)), init }));

beforeEach(() => {
  out = [];
  err = [];
  exitCode = undefined;
  setJsonMode(false);
  vi.stubEnv('INVD_API_KEY', 'synthetic-discovery-key');
  vi.stubEnv('INVD_BASE_URL', 'http://127.0.0.1:1');
  vi.stubEnv('NO_COLOR', '1');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected request without a queued synthetic response')));
  vi.spyOn(console, 'log').mockImplementation((line?: unknown) => { out.push(String(line ?? '')); });
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { err.push(parts.map(String).join(' ')); });
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    exitCode = code ?? 0;
    throw new Error(`exit ${code ?? 0}`);
  }) as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('Discovery contract adoption & build-time digest guard', () => {
  it('matches Task 9 candidate digests and maps all three Discovery operations in the manifest', () => {
    expect(sha256File(join(REPO_ROOT, 'openapi.json'))).toBe(TASK9_OPENAPI_SHA256);
    expect(sha256File(join(REPO_ROOT, 'api-contract.json'))).toBe(TASK9_CONTRACT_SHA256);

    const contract = JSON.parse(readFileSync(join(REPO_ROOT, 'api-contract.json'), 'utf8'));
    expect(contract.provenance.specSha256).toBe(TASK9_OPENAPI_SHA256);
    expect(contract.provenance.fingerprint).toBe(TASK9_CONTRACT_FINGERPRINT);

    const manifest = loadManifest();
    expect(manifest.specSha256).toBe(TASK9_OPENAPI_SHA256);
    expect(manifest.operations).toHaveLength(189);
    expect(manifest.groups.find(group => group.name === 'discovery')?.description).toContain('Grouped search');

    const byId = new Map(manifest.operations.map(op => [op.operationId, op]));
    expect(byId.get('searchTranscriptGroups')).toMatchObject({
      group: 'discovery',
      action: 'transcripts',
      method: 'get',
      path: '/v1/search/transcripts/grouped',
      credits: 2,
      tier: 'lite',
      freeTrial: true,
      list: true,
      view: 'table',
      positional: { name: 'q', required: true, variadic: 'space' },
      columns: ['event.symbol', 'event.conference_date', 'matched_passages', 'best_hit.score'],
    });
    expect(byId.get('searchFilingGroups')).toMatchObject({
      group: 'discovery',
      action: 'filings',
      method: 'get',
      path: '/v1/search/filings/grouped',
      credits: 2,
      tier: 'lite',
      freeTrial: true,
      list: true,
      view: 'table',
      positional: { name: 'q', required: true, variadic: 'space' },
      columns: ['accession', 'form', 'filing_date', 'matched_units'],
    });
    expect(byId.get('getDiscoveryEvidence')).toMatchObject({
      group: 'discovery',
      action: 'evidence',
      method: 'get',
      path: '/v1/discovery/evidence',
      credits: 1,
      tier: 'lite',
      freeTrial: true,
      list: false,
      view: 'keyValue',
      columns: ['direction', 'primary.kind', 'primary.id', 'links.relation'],
    });
  });

  it('refuses mismatched openapi.json or tampered api-contract.json at build time (no runtime negotiation)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'invd-digest-guard-'));
    try {
      mkdirSync(join(dir, 'scripts'), { recursive: true });
      copyFileSync(join(REPO_ROOT, 'scripts/check-api-contract.mjs'), join(dir, 'scripts/check-api-contract.mjs'));
      copyFileSync(join(REPO_ROOT, 'openapi.json'), join(dir, 'openapi.json'));
      copyFileSync(join(REPO_ROOT, 'api-contract.json'), join(dir, 'api-contract.json'));

      // 1. Valid pair passes.
      const ok = execFileSync(process.execPath, [join(dir, 'scripts/check-api-contract.mjs')], { encoding: 'utf8' });
      expect(ok).toContain('CLI OpenAPI matches its versioned API owner contract');

      // 2. Mutated openapi.json fails with digest mismatch.
      writeFileSync(join(dir, 'openapi.json'), `${readFileSync(join(dir, 'openapi.json'), 'utf8')}\n`);
      expect(() => execFileSync(process.execPath, [join(dir, 'scripts/check-api-contract.mjs')], { stdio: 'pipe' }))
        .toThrow(/CLI OpenAPI differs from its versioned API contract/);

      // 3. Restored openapi.json + tampered api-contract.json fails fingerprint check.
      copyFileSync(join(REPO_ROOT, 'openapi.json'), join(dir, 'openapi.json'));
      const tampered = JSON.parse(readFileSync(join(dir, 'api-contract.json'), 'utf8'));
      tampered.provenance.fingerprint = '0'.repeat(64);
      writeFileSync(join(dir, 'api-contract.json'), JSON.stringify(tampered));
      expect(() => execFileSync(process.execPath, [join(dir, 'scripts/check-api-contract.mjs')], { stdio: 'pipe' }))
        .toThrow(/API contract fingerprint is invalid/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Discovery grouped search commands (offline)', () => {
  const unicodeQuery = 'café 🚀 margin';
  const unicodeExcerpt = 'Guidance: cafe\u0301 🚀 margin expanded 120 bps';
  const transcriptPage1 = {
    data: [
      {
        event_id: 'evt_01JC8M2X',
        event: { symbol: 'AAPL', conference_date: '2026-10-30' },
        matched_passages: 3,
        more_hits: 2,
        sources_matched: ['spoken'],
        best_hit: {
          score: 0.94,
          excerpt: unicodeExcerpt,
          spans: [{ start: 10, end: 17 }],
        },
        hits: [],
        filings: [],
        target: { status: 'pinned' },
        expand: { cursor: 'exp_1' },
      },
    ],
    has_more: true,
    next_cursor: 'cur_t_2',
    meta: {
      coverage: { state: 'partial', reason: 'history_incomplete' },
      source: 'earnings_transcripts',
      query: unicodeQuery,
    },
  };
  const transcriptPage2 = {
    data: [
      {
        event_id: 'evt_01JC8M2Y',
        event: { symbol: 'MSFT', conference_date: '2026-10-29' },
        matched_passages: 1,
        more_hits: 0,
        sources_matched: ['slides'],
        best_hit: {
          score: 0.81,
          excerpt: 'Cloud margin trajectory',
          spans: [{ start: 6, end: 12 }],
        },
        hits: [],
        filings: [],
        target: { status: 'pinned' },
        expand: null,
      },
    ],
    has_more: false,
    next_cursor: null,
    meta: { coverage: { state: 'complete' }, source: 'earnings_transcripts', query: unicodeQuery },
  };

  it('parses variadic Unicode query, exact scope, partial coverage notice, and --cursor continuation', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(transcriptPage1, { headers: { 'X-Credits-Charged': '2', 'X-Credits-Remaining': '98' } }));
    await run(
      'discovery', 'transcripts', 'café', '🚀', 'margin',
      '-c', 'AAPL,MSFT',
      '--mode', 'literal',
      '--hits-per-group', '2',
      '--conference-date-gte', '2026-01-01',
      '--cursor', 'cur_t_1',
      '--show-cost',
      '--json',
    );

    const req = calls()[0]!;
    expect(req.url.pathname).toBe('/v1/search/transcripts/grouped');
    expect(req.url.searchParams.get('q')).toBe(unicodeQuery);
    expect(req.url.searchParams.get('company')).toBe('AAPL,MSFT');
    expect(req.url.searchParams.get('mode')).toBe('literal');
    expect(req.url.searchParams.get('hits_per_group')).toBe('2');
    expect(req.url.searchParams.get('conference_date.gte')).toBe('2026-01-01');
    expect(req.url.searchParams.get('cursor')).toBe('cur_t_1');

    const parsed = JSON.parse(out.join('\n'));
    expect(parsed.data[0].best_hit.excerpt).toBe(unicodeExcerpt);
    expect(parsed.data[0].best_hit.spans).toEqual([{ start: 10, end: 17 }]);
    expect(parsed.next_cursor).toBe('cur_t_2');
    expect(parsed.meta.coverage.state).toBe('partial');

    const stderrText = err.join('\n');
    expect(stderrText).toContain('partial');
    expect(stderrText).toContain('credits: 2');
  });

  it('walks --all --yes across pages for discovery transcripts and sums actual credits', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse(transcriptPage1, { headers: { 'X-Credits-Charged': '2', 'X-Credits-Remaining': '98' } }))
      .mockResolvedValueOnce(jsonResponse({ code: 'rate_limited', detail: 'Slow down' }, { status: 429, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(jsonResponse(transcriptPage2, { headers: { 'X-Credits-Charged': '2', 'X-Credits-Remaining': '96' } }));

    await run('discovery', 'transcripts', 'margin', '-c', 'AAPL,MSFT', '--all', '--yes', '--show-cost');

    expect(calls().map(c => [c.url.pathname, c.url.searchParams.get('cursor')])).toEqual([
      ['/v1/search/transcripts/grouped', null],
      ['/v1/search/transcripts/grouped', 'cur_t_2'],
      ['/v1/search/transcripts/grouped', 'cur_t_2'],
    ]);
    const rows = out.map(line => JSON.parse(line));
    expect(rows.map(r => r.event_id)).toEqual(['evt_01JC8M2X', 'evt_01JC8M2Y']);
    expect(err.join('\n')).toContain('credits: 4 · remaining: 96');
  });

  it('parses discovery filings flags, renders plain table, and refuses invalid field selectors locally', async () => {
    const filingPage = {
      data: [
        {
          accession: '0000320193-26-000026',
          form: '10-K',
          filing_date: '2026-11-01',
          filer: { cik: '0000320193', name: 'Apple Inc.' },
          filers: [],
          matched_units: 4,
          more_hits: 3,
          more_hits_is_lower_bound: false,
          matched_filenames: ['aapl-20260926.htm'],
          best_hit: { excerpt: 'Supply chain risk 🚀', spans: [{ start: 18, end: 19 }] },
          hits: [],
          target: { status: 'pinned' },
          expand: null,
        },
      ],
      has_more: false,
      next_cursor: null,
      meta: { coverage: { state: 'complete' }, source: 'sec_filings', query: 'supply chain', mode: 'lexical' },
    };
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(filingPage));

    await run('discovery', 'filings', 'supply', 'chain', '-s', 'AAPL', '-f', '10-K', '--case-sensitive', '--plain');

    const req = calls()[0]!;
    expect(req.url.pathname).toBe('/v1/search/filings/grouped');
    expect(req.url.searchParams.get('q')).toBe('supply chain');
    expect(req.url.searchParams.get('symbol')).toBe('AAPL');
    expect(req.url.searchParams.get('form')).toBe('10-K');
    expect(req.url.searchParams.get('case_sensitive')).toBe('true');
    expect(out.join('\n')).toBe('accession\tform\tfiling_date\tmatched_units\n0000320193-26-000026\t10-K\t2026-11-01\t4');

    // Invalid selector refused locally with exit 2 (no extra fetch).
    await expect(run('discovery', 'filings', 'supply', '--json', 'nonexistent_field')).rejects.toThrow('exit 2');
    expect(exitCode).toBe(2);
    expect(err.join('\n')).toContain('unknown field nonexistent_field');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('Discovery evidence command & error codes (offline)', () => {
  const evidenceEnvelope = {
    data: {
      direction: 'event_to_filing',
      primary: { kind: 'event', id: 'evt_01JC8M2X' },
      links: { relation: 'related_document', filings: [{ accession: '0000320193-26-000026', link_kind: 'results_filing' }] },
      excerpt: 'Gross margin cafe\u0301 🚀 46.2%',
      spans: [{ start: 13, end: 20 }],
    },
    meta: {
      as_of: '2026-12-29T00:00:00Z',
      coverage: { state: 'partial' },
      source: 'discovery_evidence',
    },
  };

  it('renders real data.* values in human table/plain mode while preserving the raw { data, meta } JSON envelope', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse(evidenceEnvelope))
      .mockResolvedValueOnce(jsonResponse(evidenceEnvelope))
      .mockResolvedValueOnce(jsonResponse(evidenceEnvelope));

    await run('discovery', 'evidence', '-e', 'evt_01JC8M2X', '-i', 'qa,guidance', '--related-link-kind', 'results_filing', '--plain');
    expect(calls()[0]!.url.pathname).toBe('/v1/discovery/evidence');
    expect(calls()[0]!.url.searchParams.get('event_id')).toBe('evt_01JC8M2X');
    expect(calls()[0]!.url.searchParams.get('include')).toBe('qa,guidance');
    expect(calls()[0]!.url.searchParams.get('related_link_kind')).toBe('results_filing');
    expect(out.join('\n')).toBe('direction\tprimary.kind\tprimary.id\tlinks.relation\nevent_to_filing\tevent\tevt_01JC8M2X\trelated_document');
    expect(err.join('\n')).toContain('partial');

    out = [];
    await run('discovery', 'evidence', '-e', 'evt_01JC8M2X', '--json');
    expect(JSON.parse(out.join('\n'))).toEqual(evidenceEnvelope);

    out = [];
    await run('discovery', 'evidence', '-e', 'evt_01JC8M2X', '--json', 'data.direction,data.primary.id');
    expect(JSON.parse(out.join('\n'))).toEqual({
      'data.direction': 'event_to_filing',
      'data.primary.id': 'evt_01JC8M2X',
    });
  });

  it('refuses invalid enum values and invalid --json selectors locally without calling the API', async () => {
    await expect(run('discovery', 'evidence', '-e', 'evt_01JC8M2X', '--related-link-kind', 'guessed_link')).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();

    await expect(run('discovery', 'evidence', '-e', 'evt_01JC8M2X', '--json', 'not_a_field')).rejects.toThrow('exit 2');
    expect(exitCode).toBe(2);
    expect(err.join('\n')).toContain('unknown field not_a_field');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['cursor_mismatch', 400, 2],
    ['not_found', 404, 3],
    ['plan_required', 403, 6],
    ['insufficient_credits', 402, 6],
    ['rate_limited', 429, 1],
  ] as const)('maps API problem %s (HTTP %i) to exit code %i', async (code, status, expectedExit) => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ code, title: code, detail: `Synthetic ${code}` }, { status }),
    );
    await expect(run('discovery', 'transcripts', 'margin', '--json')).rejects.toThrow(`exit ${expectedExit}`);
    expect(exitCode).toBe(expectedExit);
    const parsed = JSON.parse(out.join('\n'));
    expect(parsed.ok).toBe(false);
    expect(parsed.error.code).toBe(code);
    expect(parsed.error.exit_code).toBe(expectedExit);
  });
});

describe('Additive browse flags & legacy regression checks', () => {
  it('wires --merge on filings list and --call-at-* / --transcript-published-at-* on events list without altering legacy calls', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ data: [], has_more: false, next_cursor: null, meta: {} }))
      .mockResolvedValueOnce(jsonResponse({ data: [], has_more: false, next_cursor: null, meta: {} }))
      .mockResolvedValueOnce(jsonResponse({ data: [], has_more: false, next_cursor: null, meta: {} }))
      .mockResolvedValueOnce(jsonResponse({ data: [], has_more: false, next_cursor: null, meta: {} }));

    await run('filings', 'list', 'AAPL', '--merge', '--json');
    await run('filings', 'list', 'AAPL', '--form', '10-K', '--json');
    await run(
      'events', 'list', 'AAPL',
      '--call-at-gte', '2026-01-01T00:00:00Z',
      '--transcript-published-at-lte', '2026-02-01T00:00:00Z',
      '--json',
    );
    await run('events', 'list', 'AAPL', '--json');

    const [filingsNew, filingsLegacy, eventsNew, eventsLegacy] = calls();
    expect(filingsNew!.url.pathname).toBe('/v1/filings');
    expect(filingsNew!.url.searchParams.get('merge')).toBe('true');
    expect(filingsLegacy!.url.searchParams.has('merge')).toBe(false);
    expect(filingsLegacy!.url.searchParams.get('form')).toBe('10-K');

    expect(eventsNew!.url.pathname).toBe('/v1/events');
    expect(eventsNew!.url.searchParams.get('call_at.gte')).toBe('2026-01-01T00:00:00Z');
    expect(eventsNew!.url.searchParams.get('transcript_published_at.lte')).toBe('2026-02-01T00:00:00Z');
    expect(eventsLegacy!.url.searchParams.has('call_at.gte')).toBe(false);
    expect(eventsLegacy!.url.searchParams.has('transcript_published_at.lte')).toBe(false);
  });
});
