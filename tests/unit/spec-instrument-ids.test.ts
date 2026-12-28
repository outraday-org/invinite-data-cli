import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProgram } from '../../src/cli.js';
import { setJsonMode } from '../../src/shared/spinner.js';
import { MAX_INSTRUMENT_ID_LIST } from '../../src/spec-values.js';

const CANONICAL_ID = '019a1234567870008000123456789abc';
const SECOND_ID = '00000000000070009000000000000000';
const ALIAS_ID = '01945f2c8b107abcbf1234567890def0';
const MAX_ID = 'ffffffffffff7fffafffffffffffffff';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const page = (data: unknown[], nextCursor: string | null = null, meta: Record<string, unknown> = {}) =>
  json({ data, has_more: nextCursor !== null, next_cursor: nextCursor, meta });

describe('permanent instrument IDs (Task 10 CLI round trips)', () => {
  let out: string[];
  let err: string[];
  let prevKey: string | undefined;
  let prevBase: string | undefined;

  beforeEach(() => {
    setJsonMode(false);
    out = [];
    err = [];
    prevKey = process.env.INVD_API_KEY;
    prevBase = process.env.INVD_BASE_URL;
    process.env.INVD_API_KEY = 'inv_test_key';
    process.env.INVD_BASE_URL = 'https://api.example.com';
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(console, 'log').mockImplementation((line?: unknown) => {
      out.push(String(line ?? ''));
    });
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      err.push(args.map(String).join(' '));
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (prevKey === undefined) delete process.env.INVD_API_KEY;
    else process.env.INVD_API_KEY = prevKey;
    if (prevBase === undefined) delete process.env.INVD_BASE_URL;
    else process.env.INVD_BASE_URL = prevBase;
  });

  const run = async (...args: string[]) => {
    setJsonMode(false);
    out = [];
    err = [];
    const program = createProgram();
    program.configureOutput({ writeOut: () => undefined, writeErr: () => undefined });
    await program.parseAsync(['node', 'invd', ...args]);
    return { stdout: out.join('\n'), stderr: err.join('\n') };
  };

  const exitOf = async (...args: string[]): Promise<number> => {
    setJsonMode(false);
    out = [];
    err = [];
    let code = 0;
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((c?: number) => {
      code = c ?? 0;
      throw new Error(`__EXIT_${code}__`);
    }) as never);
    try {
      const program = createProgram();
      program.configureOutput({ writeOut: () => undefined, writeErr: () => undefined });
      await program.parseAsync(['node', 'invd', ...args]);
    } catch (error) {
      if (!(error instanceof Error && error.message.startsWith('__EXIT_'))) {
        exitSpy.mockRestore();
        throw error;
      }
    } finally {
      exitSpy.mockRestore();
    }
    return code;
  };

  const calls = () => vi.mocked(fetch).mock.calls.map(([url, init]) => ({
    url: String(url),
    method: init?.method ?? 'GET',
  }));

  it('sends exact lowercase 32-hex ID (preserving leading zero) on all 6 --instrument-id query operations and 4 extended paths', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([{ symbol: 'AAPL', instrument_id: CANONICAL_ID, name: 'Apple Inc.', type: 'stock', exchange: 'XNAS', is_active: true }]))
      .mockResolvedValueOnce(json({ symbol: 'AAPL', instrument_id: CANONICAL_ID, type: 'stock', structure: 'operating_company', datasets: ['dividends'], name: 'Apple Inc.', exchange: 'XNAS', is_active: true }))
      .mockResolvedValueOnce(json({ symbol: 'SPY', instrument_id: CANONICAL_ID, name: 'SPDR S&P 500 ETF', type: 'etf' }))
      .mockResolvedValueOnce(page([{ fund: { symbol: 'SPY', instrument_id: CANONICAL_ID }, security: { symbol: 'AAPL', holding_instrument_id: SECOND_ID }, weight_pct: 7.1 }]))
      .mockResolvedValueOnce(page([{ fund: { symbol: 'SPY', instrument_id: CANONICAL_ID }, dimension: 'sector', bucket: 'Technology', weight_pct: 31.2 }]))
      .mockResolvedValueOnce(page([{ symbol: 'AAPL', instrument_id: CANONICAL_ID, ex_dividend_date: '2026-08-10', cash_amount: 0.25, pay_date: '2026-08-15', currency: 'USD' }]))
      .mockResolvedValueOnce(json({ symbol: 'AAPL', instrument_id: CANONICAL_ID, regular_dividend_per_share: 1.0 }))
      .mockResolvedValueOnce(page([{ symbol: 'AAPL', instrument_id: CANONICAL_ID, execution_date: '2020-08-31', split_from: 1, split_to: 4 }]))
      .mockResolvedValueOnce(page([{ holder: { name: 'Vanguard' }, security: { symbol: 'AAPL', instrument_id: CANONICAL_ID }, source: '13f', shares: 100 }]))
      .mockResolvedValueOnce(page([{ holder: { name: 'Vanguard' }, security: { symbol: 'AAPL', instrument_id: CANONICAL_ID }, type: 'increased', shares_change: 10 }]));

    await run('instruments', 'list', '--instrument-id', CANONICAL_ID, '--json');
    await run('instruments', 'get', CANONICAL_ID, '--json');
    await run('funds', 'get', CANONICAL_ID, '--json');
    await run('funds', 'holdings', CANONICAL_ID, '--json');
    await run('funds', 'weights', CANONICAL_ID, '--json');
    await run('dividends', '--instrument-id', CANONICAL_ID, '--json');
    await run('dividends', 'summary', '--instrument-id', CANONICAL_ID, '--json');
    await run('splits', '--instrument-id', CANONICAL_ID, '--json');
    await run('holders', '--instrument-id', CANONICAL_ID, '--source', '13f', '--json');
    await run('holders', 'changes', '--instrument-id', CANONICAL_ID, '--json');

    const urls = calls().map(c => c.url);
    expect(urls).toEqual([
      `https://api.example.com/v1/instruments?instrument_id=${CANONICAL_ID}`,
      `https://api.example.com/v1/instruments/${CANONICAL_ID}`,
      `https://api.example.com/v1/funds/${CANONICAL_ID}`,
      `https://api.example.com/v1/funds/${CANONICAL_ID}/holdings`,
      `https://api.example.com/v1/funds/${CANONICAL_ID}/weights`,
      `https://api.example.com/v1/dividends?instrument_id=${CANONICAL_ID}`,
      `https://api.example.com/v1/dividends/summary?instrument_id=${CANONICAL_ID}`,
      `https://api.example.com/v1/splits?instrument_id=${CANONICAL_ID}`,
      `https://api.example.com/v1/holders?instrument_id=${CANONICAL_ID}&source=13f`,
      `https://api.example.com/v1/holder-changes?instrument_id=${CANONICAL_ID}`,
    ]);
    // Never sends a dummy symbol placeholder when querying by --instrument-id.
    for (const url of urls) {
      expect(new URL(url).searchParams.has('symbol')).toBe(false);
    }
  });

  it('preserves previous positional symbol and fund-key syntax across all affected operations', async () => {
    vi.mocked(fetch).mockImplementation(async () => page([]));
    await run('instruments', 'get', 'TQQQ', '--json');
    await run('funds', 'get', 'S000024908', '--json');
    await run('funds', 'holdings', 'SPY', '--json');
    await run('funds', 'weights', 'cik:884394', '--json');
    await run('dividends', 'AAPL', 'MSFT', '--json');
    await run('dividends', 'summary', 'AAPL', '--json');
    await run('splits', 'NVDA', 'AAPL', '--json');
    await run('holders', 'NVDA', '--source', '13dg', '--json');
    await run('holders', 'changes', 'TSLA', '--json');

    expect(calls().map(c => c.url)).toEqual([
      'https://api.example.com/v1/instruments/TQQQ',
      'https://api.example.com/v1/funds/S000024908',
      'https://api.example.com/v1/funds/SPY/holdings',
      'https://api.example.com/v1/funds/cik%3A884394/weights',
      'https://api.example.com/v1/dividends?symbol=AAPL%2CMSFT',
      'https://api.example.com/v1/dividends/summary?symbol=AAPL',
      'https://api.example.com/v1/splits?symbol=NVDA%2CAAPL',
      'https://api.example.com/v1/holders?symbol=NVDA&source=13dg',
      'https://api.example.com/v1/holder-changes?symbol=TSLA',
    ]);
    // dividends summary is single-subject: a second positional word is refused locally.
    await expect(run('dividends', 'summary', 'AAPL', 'MSFT')).rejects.toThrow(/too many arguments/);
  });

  it('encodes multiple IDs as one comma-separated query param (never repeated keys), retains first occurrence, and rejects duplicate flags or >50 raw items', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page([]));

    await run('dividends', '--instrument-id', `${CANONICAL_ID},${SECOND_ID},${CANONICAL_ID}`, '--json');
    await run('splits', '--instrument-id', `${SECOND_ID},${MAX_ID}`, '--json');
    const fifty = Array.from({ length: MAX_INSTRUMENT_ID_LIST }, (_, i) => (i % 2 === 0 ? CANONICAL_ID : SECOND_ID)).join(',');
    await run('dividends', '--instrument-id', fifty, '--json');

    const [divUrl, splitUrl, fiftyUrl] = calls().map(c => new URL(c.url));
    expect(divUrl?.searchParams.getAll('instrument_id')).toEqual([`${CANONICAL_ID},${SECOND_ID}`]);
    expect(splitUrl?.searchParams.getAll('instrument_id')).toEqual([`${SECOND_ID},${MAX_ID}`]);
    expect(fiftyUrl?.searchParams.getAll('instrument_id')).toEqual([`${CANONICAL_ID},${SECOND_ID}`]);

    // 51 raw items rejected locally even when they would deduplicate to 2 IDs.
    const fiftyOne = Array.from({ length: MAX_INSTRUMENT_ID_LIST + 1 }, () => CANONICAL_ID).join(',');
    expect(await exitOf('dividends', '--instrument-id', fiftyOne, '--json')).toBe(2);
    expect(await exitOf('splits', '--instrument-id', fiftyOne, '--json')).toBe(2);

    // Duplicate --instrument-id flags rejected locally on both multi-value and single-value operations.
    expect(await exitOf('dividends', '--instrument-id', CANONICAL_ID, '--instrument-id', SECOND_ID, '--json')).toBe(2);
    expect(await exitOf('splits', '--instrument-id', CANONICAL_ID, '--instrument-id', SECOND_ID, '--json')).toBe(2);
    expect(await exitOf('instruments', 'list', '--instrument-id', CANONICAL_ID, '--instrument-id', SECOND_ID, '--json')).toBe(2);
    expect(await exitOf('holders', '--instrument-id', CANONICAL_ID, '--instrument-id', SECOND_ID, '--json')).toBe(2);

    // Comma list rejected locally on single-value operations.
    expect(await exitOf('instruments', 'list', '--instrument-id', `${CANONICAL_ID},${SECOND_ID}`, '--json')).toBe(2);
    expect(await exitOf('dividends', 'summary', '--instrument-id', `${CANONICAL_ID},${SECOND_ID}`, '--json')).toBe(2);
    expect(await exitOf('holders', '--instrument-id', `${CANONICAL_ID},${SECOND_ID}`, '--json')).toBe(2);
    expect(await exitOf('holders', 'changes', '--instrument-id', `${CANONICAL_ID},${SECOND_ID}`, '--json')).toBe(2);

    // Only the 3 valid calls hit fetch.
    expect(calls()).toHaveLength(3);
  });

  it('enforces local XOR errors and --source 13dg refusal without sending HTTP requests', async () => {
    // instruments list: instrument_id XOR q / cusip / isin
    expect(await exitOf('instruments', 'list', '--instrument-id', CANONICAL_ID, '-q', 'apple', '--json')).toBe(2);
    expect(await exitOf('instruments', 'list', '--instrument-id', CANONICAL_ID, '--cusip', '037833100', '--json')).toBe(2);
    expect(await exitOf('instruments', 'list', '--instrument-id', CANONICAL_ID, '--isin', 'US0378331005', '--json')).toBe(2);

    // 5 subject operations: both symbol and --instrument-id refused; neither refused
    for (const cmd of [['dividends'], ['dividends', 'summary'], ['splits'], ['holders'], ['holders', 'changes']]) {
      expect(await exitOf(...cmd, 'AAPL', '--instrument-id', CANONICAL_ID, '--json'), `${cmd.join(' ')} both`).toBe(2);
      expect(await exitOf(...cmd, '--json'), `${cmd.join(' ')} neither`).toBe(2);
    }

    // holders: --source 13dg + --instrument-id refused locally
    expect(await exitOf('holders', '--instrument-id', CANONICAL_ID, '--source', '13dg', '--json')).toBe(2);
    expect(JSON.parse(out.join('')).error).toMatchObject({ code: 'invalid_parameter' });

    expect(calls()).toHaveLength(0);
  });

  it('rejects all malformed Task 1 vectors locally with exit 2 and zero HTTP requests', async () => {
    const malformed = [
      '019A1234567870008000123456789ABC',
      ' 019a1234567870008000123456789abc',
      '019a1234567870008000123456789abc\n',
      '019a1234-5678-7000-8000-123456789abc',
      '019a1234567870008000123456789ab',
      '019a1234567840008000123456789abc',
      '019a123456787000c000123456789abc',
      'bf_01JZZZZZZZZZZZZZZZZZZZZZZZ',
      '',
    ];
    for (const bad of malformed) {
      expect(await exitOf('dividends', '--instrument-id', bad, '--json'), bad).toBe(2);
      expect(await exitOf('instruments', 'list', '--instrument-id', bad, '--json'), bad).toBe(2);
    }
    expect(calls()).toHaveLength(0);
  });

  it('round-trips old alias ID to canonical survivor result and preserves --instrument-id across --all pagination', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json({
        symbol: 'META',
        instrument_id: CANONICAL_ID,
        name: 'Meta Platforms, Inc.',
        type: 'stock',
        structure: 'operating_company',
        exchange: 'XNAS',
        is_active: true,
        datasets: ['dividends'],
      }))
      .mockResolvedValueOnce(page(
        [{ symbol: 'META', instrument_id: CANONICAL_ID, ex_dividend_date: '2026-06-15', cash_amount: 0.5, pay_date: '2026-06-25', currency: 'USD' }],
        'cur_page_2',
      ))
      .mockResolvedValueOnce(page(
        [{ symbol: 'FB', instrument_id: CANONICAL_ID, ex_dividend_date: '2022-03-15', cash_amount: 0.4, pay_date: '2022-03-25', currency: 'USD' }],
        null,
      ));

    // Old alias ID sent on path; canonical survivor ID returned in body.
    const detail = await run('instruments', 'get', ALIAS_ID, '--json');
    expect(calls()[0]?.url).toBe(`https://api.example.com/v1/instruments/${ALIAS_ID}`);
    expect(JSON.parse(detail.stdout).instrument_id).toBe(CANONICAL_ID);

    // Paginated --all query by alias ID carries instrument_id + cursor across pages.
    const paged = await run('dividends', '--instrument-id', ALIAS_ID, '--all', '--json');
    expect(calls()[1]?.url).toBe(`https://api.example.com/v1/dividends?instrument_id=${ALIAS_ID}`);
    expect(calls()[2]?.url).toBe(`https://api.example.com/v1/dividends?instrument_id=${ALIAS_ID}&cursor=cur_page_2`);
    const rows = JSON.parse(paged.stdout).data as Array<{ symbol: string; instrument_id: string }>;
    expect(rows.map(r => [r.symbol, r.instrument_id])).toEqual([
      ['META', CANONICAL_ID],
      ['FB', CANONICAL_ID],
    ]);
  });

  it('renders complete leading-zero ID across JSON, selectable fields, table, plain, and CSV with no truncation, hyphens, wrapping, coercion, or ANSI inside ID', async () => {
    const prevForceColor = process.env.FORCE_COLOR;
    process.env.FORCE_COLOR = '1';
    try {
      const instrumentRow = {
        symbol: 'AAPL',
        instrument_id: CANONICAL_ID,
        name: 'Apple Inc.',
        type: 'stock',
        structure: 'operating_company',
        exchange: 'XNAS',
        is_active: true,
        datasets: ['dividends', 'splits'],
      };
      const fundPositionRow = {
        fund: { symbol: 'SPY', instrument_id: CANONICAL_ID },
        source: 'issuer_daily',
        as_of: '2026-12-20',
        security: { name: 'Apple Inc.', symbol: 'AAPL', holding_instrument_id: SECOND_ID },
        weight_pct: 7.12,
        market_value_usd: 1000000,
        shares: 5000,
      };
      const dividendRow = {
        symbol: 'AAPL',
        instrument_id: CANONICAL_ID,
        ex_dividend_date: '2026-08-10',
        cash_amount: 0.25,
        pay_date: '2026-08-15',
        currency: 'USD',
      };

      // 1. Default table on instruments list includes complete instrument_id with no ANSI inside ID or wrapping.
      vi.mocked(fetch).mockResolvedValueOnce(page([instrumentRow]));
      const listTable = await run('instruments', 'list', '--instrument-id', CANONICAL_ID, '--output', 'table');
      expect(listTable.stdout).toContain(CANONICAL_ID);
      expect(listTable.stdout).not.toContain('019a1234-5678');
      expect(listTable.stdout.split('\n').some(line => line.includes(CANONICAL_ID))).toBe(true);

      // 2. Default key-value on instruments get includes complete instrument_id on a single line.
      vi.mocked(fetch).mockResolvedValueOnce(json(instrumentRow));
      const getTable = await run('instruments', 'get', CANONICAL_ID, '--output', 'table');
      expect(getTable.stdout.split('\n').some(line => line.includes(CANONICAL_ID))).toBe(true);

      // 3. Plain TSV on dividends with --fields symbol,instrument_id preserves exact string.
      vi.mocked(fetch).mockResolvedValueOnce(page([dividendRow]));
      const divPlain = await run('dividends', '--instrument-id', CANONICAL_ID, '--fields', 'symbol,instrument_id', '--plain');
      expect(divPlain.stdout.trim()).toBe(`symbol\tinstrument_id\nAAPL\t${CANONICAL_ID}`);

      // 4. --json <fields> selects exact string (never coerced to number).
      vi.mocked(fetch).mockResolvedValueOnce(page([dividendRow]));
      const divJson = await run('dividends', '--instrument-id', CANONICAL_ID, '--json', 'symbol,instrument_id');
      const parsed = JSON.parse(divJson.stdout);
      expect(typeof parsed.data[0].instrument_id).toBe('string');
      expect(parsed.data[0].instrument_id).toBe(CANONICAL_ID);

      // 5. CSV output includes complete top-level instrument_id and nested holding_instrument_id.
      vi.mocked(fetch).mockResolvedValueOnce(page([dividendRow]));
      const divCsv = await run('dividends', '--instrument-id', CANONICAL_ID, '--output', 'csv');
      const [csvHead, csvData] = divCsv.stdout.trim().split('\n');
      expect(csvHead?.split(',')).toContain('instrument_id');
      expect(csvData?.split(',')).toContain(CANONICAL_ID);

      vi.mocked(fetch).mockResolvedValueOnce(page([fundPositionRow]));
      const holdingsCsv = await run('funds', 'holdings', CANONICAL_ID, '--fields', 'security.symbol,security.holding_instrument_id,fund.instrument_id', '--output', 'csv');
      expect(holdingsCsv.stdout.trim()).toBe(
        `security.symbol,security.holding_instrument_id,fund.instrument_id\nAAPL,${SECOND_ID},${CANONICAL_ID}`,
      );
    } finally {
      if (prevForceColor === undefined) delete process.env.FORCE_COLOR;
      else process.env.FORCE_COLOR = prevForceColor;
    }
  });

  it('hand-written invd api passes leading-zero instrument_id untouched and --help documents --instrument-id <32hex>', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(page([{ symbol: 'AAPL', instrument_id: CANONICAL_ID }]));
    const apiRes = await run('api', '/v1/dividends', '-F', `instrument_id=${CANONICAL_ID}`, '--json');
    expect(calls()[0]?.url).toBe(`https://api.example.com/v1/dividends?instrument_id=${CANONICAL_ID}`);
    expect(JSON.parse(apiRes.stdout).data[0].instrument_id).toBe(CANONICAL_ID);

    let helpText = '';
    const program = createProgram();
    program.configureOutput({ writeOut: chunk => { helpText += chunk; }, writeErr: () => undefined });
    try {
      await program.parseAsync(['node', 'invd', 'dividends', 'list', '--help']);
    } catch {
      // exitOverride on --help
    }
    expect(helpText).toContain('--instrument-id <32hex>');
    expect(helpText).toContain(CANONICAL_ID);
  });
});
