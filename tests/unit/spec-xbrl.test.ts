import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import generated from '../../src/generated/cli-manifest.json';
import { setMachineMode } from '../../src/shared/json-mode.js';
import { setJsonMode } from '../../src/shared/spinner.js';
import { registerSpecCommands } from '../../src/spec-commands.js';
import { parseManifest } from '../../src/spec-manifest.js';

const manifest = parseManifest(generated);
const origin = 'http://127.0.0.1:1';
const accession = '0000320193-26-000026';
const noteId = '0001050446-26-000020_3f2a9c01d4e7';
const priorNoteId = '0001050446-25-000018_1a2b3c4d5e6f';
const cursor = 'cur_page_2';

let sent: { url: URL; method: string }[];
let replies: Response[];
let out: string[];
let stderr: string[];

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

const listPage = (
  data: unknown[],
  next: string | null = null,
  meta: Record<string, unknown> = { coverage: { state: 'complete' } },
) => jsonResponse({ data, has_more: next !== null, next_cursor: next, meta });

const requests = () => sent.map(({ url, method }) => ({
  path: url.pathname,
  query: Object.fromEntries(url.searchParams),
  method,
}));

const run = async (...args: string[]) => {
  const program = new Command().name('invd').enablePositionalOptions().exitOverride()
    .configureOutput({ writeOut: text => { out.push(text); }, writeErr: text => { stderr.push(text); } });
  registerSpecCommands(program, manifest);
  for (const group of program.commands) {
    group.exitOverride();
    group.commands.forEach(child => child.exitOverride());
  }
  await program.parseAsync(['node', 'invd', ...args]);
};

beforeEach(() => {
  sent = [];
  replies = [];
  out = [];
  stderr = [];
  setJsonMode(false);
  setMachineMode(undefined);
  vi.stubEnv('INVD_API_KEY', 'synthetic-xbrl-key');
  vi.stubEnv('INVD_BASE_URL', origin);
  vi.stubEnv('INVD_NO_UPDATE_NOTIFIER', '1');
  vi.stubEnv('NO_COLOR', '1');
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    expect(url.origin).toBe(origin);
    sent.push({ url, method: init?.method ?? 'GET' });
    const response = replies.shift();
    if (!response) throw new Error('Unexpected request: no fixture response queued');
    return response;
  }));
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => {
    out.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  }) as never);
  vi.spyOn(console, 'log').mockImplementation((value?: unknown) => { out.push(String(value ?? '')); });
  vi.spyOn(console, 'error').mockImplementation((...values: unknown[]) => { stderr.push(values.map(String).join(' ')); });
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code ?? 0}`); }) as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('XBRL and notes commands', () => {
  it.each(['concepts', 'facts', 'notes'] as const)(
    'invd xbrl %s enforces a single company positional before any request',
    async (action) => {
      const op = manifest.operations.find(candidate => candidate.group === 'xbrl' && candidate.action === action);
      expect(op?.positional).toEqual({ name: 'company', required: true });
      await expect(run('xbrl', action, 'AAPL', 'MSFT')).rejects.toThrow(/too many arguments/);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('invd xbrl concepts forwards filters and boolean flags', async () => {
    replies.push(listPage([
      { concept: 'mstr:DigitalAssets', is_custom: true, kind: 'numeric', fact_count: 12, last_period_end: '2026-09-30' },
    ]));
    await run('xbrl', 'concepts', 'MSTR', '-q', 'digital', '--is-custom', '-k', 'numeric', '-a', 'srt:ProductOrServiceAxis', '-l', '10', '--json');
    expect(requests()).toEqual([{
      path: '/v1/xbrl/concepts',
      method: 'GET',
      query: { company: 'MSTR', q: 'digital', is_custom: 'true', kind: 'numeric', axis: 'srt:ProductOrServiceAxis', limit: '10' },
    }]);
    const parsed = JSON.parse(out.join('')) as { data: Array<{ concept: string }> };
    expect(parsed.data[0]?.concept).toBe('mstr:DigitalAssets');
  });

  it('invd xbrl facts forwards filters, cursor and --all across pages', async () => {
    replies.push(
      listPage([{ concept: 'us-gaap:Revenues', period_end: '2025-09-27', value_text: '391035000000', unit: 'USD', form: '10-K', filing_date: '2025-11-01' }], cursor),
      listPage([{ concept: 'us-gaap:Revenues', period_end: '2024-09-28', value_text: '383285000000', unit: 'USD', form: '10-K', filing_date: '2024-11-01' }]),
    );
    await run(
      'xbrl', 'facts', 'AAPL',
      '-c', 'us-gaap:Revenues',
      '-a', 'srt:ProductOrServiceAxis',
      '-m', 'aapl:ProductsMember',
      '--dimensions', 'any',
      '-d', 'year',
      '--period-end-gte', '2024-01-01',
      '--period-end-lte', '2026-12-31',
      '--unit', 'USD',
      '-s', 'latest',
      '-t', '2026-03-01',
      '--all', '--yes', '--json',
    );
    const expectedBase = {
      company: 'AAPL',
      concept: 'us-gaap:Revenues',
      axis: 'srt:ProductOrServiceAxis',
      member: 'aapl:ProductsMember',
      dimensions: 'any',
      duration: 'year',
      'period_end.gte': '2024-01-01',
      'period_end.lte': '2026-12-31',
      unit: 'USD',
      select: 'latest',
      as_of: '2026-03-01',
    };
    expect(requests()).toEqual([
      { path: '/v1/xbrl/facts', method: 'GET', query: expectedBase },
      { path: '/v1/xbrl/facts', method: 'GET', query: { ...expectedBase, cursor } },
    ]);
    const parsed = JSON.parse(out.join('')) as { data: unknown[]; has_more: boolean };
    expect(parsed.data).toHaveLength(2);
    expect(parsed.has_more).toBe(false);
  });

  it('invd xbrl facts and notes refuse --as-of together with --filing locally (exit 2)', async () => {
    await expect(run('xbrl', 'facts', 'AAPL', '--as-of', '2026-03-01', '--filing', accession, '--json')).rejects.toThrow('exit 2');
    expect(fetch).not.toHaveBeenCalled();
    const errObj = JSON.parse(out.join('')) as { ok: boolean; error: { action: string; exit_code: number } };
    expect(errObj.ok).toBe(false);
    expect(errObj.error.action).toBe('ask');
    expect(errObj.error.exit_code).toBe(2);

    out = [];
    await expect(run('xbrl', 'notes', 'AAPL', '--as-of', '2026-03-01', '--filing', accession)).rejects.toThrow('exit 2');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('invd xbrl notes forwards topic, level, form, filing-date-gte, search and cursor', async () => {
    replies.push(listPage([
      { note_id: noteId, filing_date: '2026-02-19', form: '10-K', title: 'Debt', level: 1, characters: 4200 },
    ], null, { coverage: { state: 'partial', through: '2026-01-31' }, missing_accessions: [accession] }));
    await run(
      'xbrl', 'notes', 'MSTR',
      '-t', 'debt',
      '-v', 'note',
      '-f', '10-K',
      '--filing-date-gte', '2025-01-01',
      '-q', 'convertible',
      '--cursor', cursor,
      '--plain',
    );
    expect(requests()).toEqual([{
      path: '/v1/notes',
      method: 'GET',
      query: {
        company: 'MSTR',
        topic: 'debt',
        level: 'note',
        form: '10-K',
        'filing_date.gte': '2025-01-01',
        q: 'convertible',
        cursor,
      },
    }]);
    expect(out.join('')).toContain(noteId);
    expect(stderr.join('\n')).toContain('partial');
  });

  it('invd xbrl note reads one note by note_id and --against validates note_id pattern locally', async () => {
    await expect(run('xbrl', 'note-diff', noteId, '--against', 'bad-note-id')).rejects.toThrow('exit 2');
    expect(fetch).not.toHaveBeenCalled();

    replies.push(jsonResponse({
      note_id: noteId,
      filing_date: '2026-02-19',
      form: '10-K',
      title: 'Debt',
      characters: 4200,
      text: '## Debt\nConvertible notes...',
      source_url: 'https://www.sec.gov/Archives/edgar/data/1050446/000105044626000020/mstr-20251231.htm',
    }));
    await run('xbrl', 'note', noteId, '--json');
    expect(requests()).toEqual([{ path: `/v1/notes/${noteId}`, method: 'GET', query: {} }]);
    const parsed = JSON.parse(out.join('')) as { note_id: string; text: string };
    expect(parsed.note_id).toBe(noteId);
    expect(parsed.text).toContain('Convertible notes');
  });

  it('invd xbrl note-diff renders changes[] in human plain mode and keeps full object under --json', async () => {
    const diffBody = {
      note: { note_id: noteId, title: 'Debt', form: '10-K', filing_date: '2026-02-19' },
      against: { note_id: priorNoteId, title: 'Debt', form: '10-K', filing_date: '2025-02-18' },
      summary: { added: 1, removed: 0, changed: 1, unchanged: 4, numbers_only_changes: 1 },
      changes: [
        { op: 'changed', numbers_only: true, before: 'Total debt was $4.2B.', after: 'Total debt was $8.2B.' },
        { op: 'added', numbers_only: false, before: null, after: 'Issued 2032 convertible notes.' },
      ],
    };
    replies.push(jsonResponse(diffBody), jsonResponse(diffBody));

    await run('xbrl', 'note-diff', noteId, '-a', priorNoteId, '--plain');
    expect(requests()).toEqual([{ path: `/v1/notes/${noteId}/diff`, method: 'GET', query: { against: priorNoteId } }]);
    const plain = out.join('');
    expect(plain).toContain('op\tnumbers_only\tbefore\tafter');
    expect(plain).toContain('changed\ttrue\tTotal debt was $4.2B.\tTotal debt was $8.2B.');
    expect(plain).toContain('added\tfalse\t\tIssued 2032 convertible notes.');

    out = [];
    await run('xbrl', 'note-diff', noteId, '--json');
    const parsed = JSON.parse(out.join('')) as { summary: { added: number }; changes: unknown[] };
    expect(parsed.summary.added).toBe(1);
    expect(parsed.changes).toHaveLength(2);
  });

  it('invd catalog note-topics lists topics and forwards limit and cursor', async () => {
    replies.push(listPage([
      { topic: 'debt', label: 'Debt and borrowings', caveat: 'Includes credit facilities and convertible notes.' },
    ]));
    await run('catalog', 'note-topics', '-l', '20', '--cursor', cursor, '--json');
    expect(requests()).toEqual([{ path: '/v1/catalog/note-topics', method: 'GET', query: { limit: '20', cursor } }]);
    const parsed = JSON.parse(out.join('')) as { data: Array<{ topic: string }> };
    expect(parsed.data[0]?.topic).toBe('debt');
  });

  it.each([
    { action: 'facts', path: `/v1/filings/${accession}/facts` },
    { action: 'notes', path: `/v1/filings/${accession}/notes` },
  ] as const)('invd filings $action forwards all extended XBRL filters', async ({ action, path }) => {
    replies.push(listPage([{ tag: 'us-gaap:Revenues', period_end: '2026-09-26' }]));
    await run(
      'filings', action, accession,
      '-t', 'us-gaap:Revenues',
      '--axis', 'srt:ProductOrServiceAxis',
      '--member', 'aapl:ProductsMember',
      '--period-end-gte', '2025-01-01',
      '--period-end-lte', '2026-12-31',
      '--dimensions', 'any',
      '--no-is-custom',
      '-l', '25',
      '--cursor', cursor,
      '--json',
    );
    expect(requests()).toEqual([{
      path,
      method: 'GET',
      query: {
        tag: 'us-gaap:Revenues',
        axis: 'srt:ProductOrServiceAxis',
        member: 'aapl:ProductsMember',
        'period_end.gte': '2025-01-01',
        'period_end.lte': '2026-12-31',
        dimensions: 'any',
        is_custom: 'false',
        limit: '25',
        cursor,
      },
    }]);
  });

  it.each(['facts', 'notes'] as const)('invd filings %s requests totals without dimension selectors', async action => {
    replies.push(listPage([]));
    await run('filings', action, accession, '--dimensions', 'none', '--json');
    expect(requests()).toEqual([{
      path: `/v1/filings/${accession}/${action}`,
      method: 'GET',
      query: { dimensions: 'none' },
    }]);
  });

  it('exits 7 (partial) when --all hits --max-pages or fails after page 1, keeping rows and resume cursor', async () => {
    replies.push(listPage([{ concept: 'us-gaap:Revenues', period_end: '2025-09-27' }], cursor));
    await expect(run('xbrl', 'facts', 'AAPL', '-c', 'us-gaap:Revenues', '--all', '--max-pages', '1', '--yes', '--json'))
      .rejects.toThrow('exit 7');
    const maxPagesOut = JSON.parse(out.join('')) as { ok: boolean; data: unknown[]; has_more: boolean; next_cursor: string; error: { exit_code: number } };
    expect(maxPagesOut.ok).toBe(false);
    expect(maxPagesOut.data).toHaveLength(1);
    expect(maxPagesOut.has_more).toBe(true);
    expect(maxPagesOut.next_cursor).toBe(cursor);
    expect(maxPagesOut.error.exit_code).toBe(7);

    out = [];
    stderr = [];
    replies.push(
      listPage([{ concept: 'us-gaap:Revenues', period_end: '2025-09-27' }], cursor),
      jsonResponse({
        type: 'https://api.data.invinite.com/errors/invalid_parameter',
        title: 'Invalid parameter',
        status: 400,
        detail: 'cursor expired',
        code: 'cursor_mismatch',
        retryable: false,
      }, 400),
    );
    await expect(run('xbrl', 'facts', 'AAPL', '-c', 'us-gaap:Revenues', '--all', '--yes', '--json'))
      .rejects.toThrow('exit 7');
    const midWalkOut = JSON.parse(out.join('')) as { ok: boolean; data: unknown[]; next_cursor: string; error: { code: string; exit_code: number } };
    expect(midWalkOut.ok).toBe(false);
    expect(midWalkOut.data).toHaveLength(1);
    expect(midWalkOut.next_cursor).toBe(cursor);
    expect(midWalkOut.error.code).toBe('cursor_mismatch');
    expect(midWalkOut.error.exit_code).toBe(7);
  });

  it('maps API error codes cleanly: 400 -> exit 2, 404 -> exit 3, 503 -> exit 1', async () => {
    replies.push(jsonResponse({
      title: 'Invalid parameter',
      status: 400,
      detail: 'concept is required unless filing or filing_date.gte is set',
      code: 'invalid_parameter',
      action: 'edit',
    }, 400));
    await expect(run('xbrl', 'facts', 'AAPL', '--json')).rejects.toThrow('exit 2');
    expect((JSON.parse(out.join('')) as { error: { code: string; exit_code: number } }).error).toMatchObject({
      code: 'invalid_parameter',
      exit_code: 2,
    });

    out = [];
    replies.push(jsonResponse({
      title: 'Not found',
      status: 404,
      detail: 'Note not found',
      code: 'not_found',
      action: 'discover',
    }, 404));
    await expect(run('xbrl', 'note', noteId, '--json')).rejects.toThrow('exit 3');
    expect((JSON.parse(out.join('')) as { error: { code: string; exit_code: number } }).error).toMatchObject({
      code: 'not_found',
      exit_code: 3,
    });

    out = [];
    replies.push(jsonResponse({
      title: 'Service unavailable',
      status: 503,
      detail: 'XBRL reads are temporarily disabled',
      code: 'unavailable',
      retryable: false,
      action: 'stop',
    }, 503));
    await expect(run('xbrl', 'concepts', 'AAPL', '--json')).rejects.toThrow('exit 1');
    expect((JSON.parse(out.join('')) as { error: { code: string; exit_code: number } }).error).toMatchObject({
      code: 'unavailable',
      exit_code: 1,
    });
  });
});
