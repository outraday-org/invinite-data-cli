import { describe, expect, it } from 'vitest';
import {
  parseScreenColumns,
  parseScreenFilter as parse,
  parseScreenSort,
  validateMatrixMetrics,
  validateScreenBody,
  type ScreenIdentityField,
} from '../src/screen-filter.js';
import { readFileSync } from 'node:fs';
import { DEFAULT_MANIFEST_PATH } from '../scripts/build-cli-manifest.js';


/** The identity table of the Data API 19.5.0 contract, read from the generated manifest (never hand-listed). */
const released = JSON.parse(readFileSync(DEFAULT_MANIFEST_PATH, 'utf8')) as {
  operations: Array<{ body?: { fields: Array<{ type: string; identity?: ScreenIdentityField[] }> } }>;
};
const contractTable = released.operations
  .flatMap(operation => operation.body?.fields ?? [])
  .find(field => field.type === 'screen-filter')?.identity ?? [];
/** The four text fields CLI 19.4.0 hard-coded: old strings must keep their request bodies byte for byte. */
const legacy: ScreenIdentityField[] = ['sector', 'industry', 'exchange', 'sic'].map(field => ({
  field, valueType: 'text', operators: ['eq', 'ne', 'in', 'not_in', 'is_null', 'not_null'],
}));
const parseScreenFilter = (input: string) => parse(input, contractTable);


describe('compact Screener filters', () => {
  it('retains suffixes, stored percentages and numeric lists', () => {
    expect(parseScreenFilter('growth_total_revenue:yoy:gte:10')).toEqual({
      field: 'growth_total_revenue:yoy', op: 'gte', value: 10,
    });
    expect(parseScreenFilter('cagr_total_revenue:5y:between:-0.5,2e1')).toEqual({
      field: 'cagr_total_revenue:5y', op: 'between', value: [-0.5, 20],
    });
    expect(parseScreenFilter('ratio_gross_margin_pct:in:0,40')).toEqual({
      field: 'ratio_gross_margin_pct', op: 'in', value: [0, 40],
    });
  });

  it('keeps identity values as strings and null tests as valueless', () => {
    expect(parseScreenFilter('sic:in:0100,0210')).toEqual({ field: 'sic', op: 'in', value: ['0100', '0210'] });
    expect(parseScreenFilter('is_total_revenue:is_null')).toEqual({ field: 'is_total_revenue', op: 'is_null' });
  });

  it('parses every typed identity field from the contract table', () => {
    expect(contractTable.map(entry => entry.field)).toEqual(expect.arrayContaining(['country_code', 'is_spac', 'list_date', 'sic']));
    expect(parseScreenFilter('country_code:in:US,CA')).toEqual({ field: 'country_code', op: 'in', value: ['US', 'CA'] });
    expect(parseScreenFilter('country_code:ne:US')).toEqual({ field: 'country_code', op: 'ne', value: 'US' });
    expect(parseScreenFilter('is_spac:eq:false')).toEqual({ field: 'is_spac', op: 'eq', value: false });
    expect(parseScreenFilter('is_spac:eq:true')).toEqual({ field: 'is_spac', op: 'eq', value: true });
    expect(parseScreenFilter('list_date:gte:2020-01-01')).toEqual({ field: 'list_date', op: 'gte', value: '2020-01-01' });
    expect(parseScreenFilter('list_date:between:2020-01-01,2021-12-31')).toEqual({
      field: 'list_date', op: 'between', value: ['2020-01-01', '2021-12-31'],
    });
    expect(parseScreenFilter('short_interest_as_of:not_null')).toEqual({ field: 'short_interest_as_of', op: 'not_null' });
    expect(parseScreenFilter('sic:between:3570,3579')).toEqual({ field: 'sic', op: 'between', value: [3570, 3579] });
    expect(parseScreenFilter('fiscal_year_end:in:1231,0630')).toEqual({ field: 'fiscal_year_end', op: 'in', value: ['1231', '0630'] });
  });

  it('keeps numeric keys numeric, including the new catalog keys, with no table entry needed', () => {
    expect(parseScreenFilter('closing_price_to_earnings_ratio:lte:15')).toEqual({
      field: 'closing_price_to_earnings_ratio', op: 'lte', value: 15,
    });
    expect(parseScreenFilter('market_rsi_14d:lt:30')).toEqual({ field: 'market_rsi_14d', op: 'lt', value: 30 });
    expect(parseScreenFilter('market_sma_200d_distance_pct:between:-10,0')).toEqual({
      field: 'market_sma_200d_distance_pct', op: 'between', value: [-10, 0],
    });
    expect(() => parseScreenFilter('closing_price_to_earnings_ratio:lte:cheap')).toThrow(/finite number/);
    expect(parse('some_future_key:gte:1')).toEqual({ field: 'some_future_key', op: 'gte', value: 1 });
  });

  it('gives the same bodies as CLI 19.4.0 for every old filter string', () => {
    expect(parse('sic:in:0100,0210', legacy)).toEqual(parseScreenFilter('sic:in:0100,0210'));
    expect(parse('sector:eq:Energy', legacy)).toEqual(parseScreenFilter('sector:eq:Energy'));
    expect(JSON.stringify(parseScreenFilter('industry:not_in:Banks,Insurance'))).toBe(
      '{"field":"industry","op":"not_in","value":["Banks","Insurance"]}');
    expect(JSON.stringify(parseScreenFilter('ratio_gross_margin_pct:between:10,40.5'))).toBe(
      '{"field":"ratio_gross_margin_pct","op":"between","value":[10,40.5]}');
  });

  it('names the allowed operators when one is refused', () => {
    expect(() => parseScreenFilter('is_spac:ne:true')).toThrow(/use eq/);
    expect(() => parseScreenFilter('sic:between:a,b')).toThrow(/between on sic expects whole numbers/);
  });

  it('parses period-pinned filters without losing metric suffixes or negative bounds', () => {
    expect(parseScreenFilter('growth_total_revenue:yoy@quarterly:gt:20')).toEqual({
      field: 'growth_total_revenue:yoy', basis: 'quarterly', op: 'gt', value: 20,
    });
    expect(parseScreenFilter('is_total_revenue@annual:gt:10000000000')).toEqual({
      field: 'is_total_revenue', basis: 'annual', op: 'gt', value: 10000000000,
    });
    expect(parseScreenFilter('is_total_revenue@annual:between:-5,20')).toEqual({
      field: 'is_total_revenue', basis: 'annual', op: 'between', value: [-5, 20],
    });
    expect(parseScreenFilter('cagr_total_revenue:5y@annual:gte:15')).toEqual({
      field: 'cagr_total_revenue:5y', basis: 'annual', op: 'gte', value: 15,
    });
    expect(parseScreenFilter('cagr_total_revenue:5y@annual:is_null')).toEqual({
      field: 'cagr_total_revenue:5y', basis: 'annual', op: 'is_null',
    });
    expect(parseScreenFilter('is_total_revenue@quarterly:not_null')).toEqual({
      field: 'is_total_revenue', basis: 'quarterly', op: 'not_null',
    });
  });

  it('preserves colons and @ inside typed text values', () => {
    expect(parseScreenFilter('sector:eq:Energy:Oil')).toEqual({
      field: 'sector', op: 'eq', value: 'Energy:Oil',
    });
    expect(parseScreenFilter('city:eq:ops@hq')).toEqual({
      field: 'city', op: 'eq', value: 'ops@hq',
    });
    expect(parseScreenFilter('sector:in:Energy:Oil,Tech@Cloud')).toEqual({
      field: 'sector', op: 'in', value: ['Energy:Oil', 'Tech@Cloud'],
    });
  });

  it.each([
    'growth_total_revenue:yoy:bogus:10', 'sic:gt:10', 'sector:eq:',
    'ratio_gross_margin_pct:in:1,,2', 'ratio_gross_margin_pct:between:5,1',
    'ratio_gross_margin_pct:between:5', 'is_total_revenue:eq:NaN',
    'is_total_revenue:eq:0x10', 'is_total_revenue:eq:1:2', 'is_total_revenue:is_null:1', 'is_total_revenue:is_null:',
    'industry:eq:Oil, Gas',
    'sector@annual:eq:Technology', 'sic@annual:eq:3571', 'cik@annual:eq:1',
    'is_total_revenue@annual@ttm:gt:0', 'is_total_revenue@default:gt:0', 'is_total_revenue@:gt:0',
    'is_spac:eq:yes', 'is_spac:ne:true', 'list_date:gte:2020-13-01', 'list_date:gte:2020-1-1', 'list_date:gte:2020-01-01:00', 'list_date:eq:2020-01-01',
    'list_date:between:2021-01-01,2020-01-01', 'sic:between:3570', 'sic:between:a,b', 'sic:between:3579,3570',
    'country_code:gt:1', 'fiscal_year_end:between:0101,1231',
  ])('rejects malformed or ambiguous syntax: %s', input => {
    expect(() => parseScreenFilter(input)).toThrow();
  });
});

describe('mixed-period columns, sort, raw body, and Matrix CSV validation', () => {
  it('lowers pinned --columns to objects while preserving plain strings and order', () => {
    expect(parseScreenColumns('is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue', contractTable)).toEqual([
      { field: 'is_total_revenue', basis: 'annual' },
      { field: 'is_total_revenue', basis: 'quarterly' },
      'is_total_revenue',
    ]);
    // Plain repeats are not silently deduplicated by splitList.
    expect(parseScreenColumns('is_total_revenue,is_total_revenue', contractTable)).toEqual([
      'is_total_revenue',
      'is_total_revenue',
    ]);
    expect(() => parseScreenColumns('is_total_revenue@annual,,is_total_revenue', contractTable)).toThrow(/blank/);
    expect(() => parseScreenColumns('sector@annual', contractTable)).toThrow(/does not support a period pin/);
    expect(() => parseScreenColumns('cik@annual', contractTable)).toThrow(/does not support a period pin/);
    expect(() => parseScreenColumns(Array<string>(31).fill('is_total_revenue').join(','), contractTable)).toThrow(/at most 30/);
  });

  it('drops blank --columns slots on a plain list and rejects them once a pin is present', () => {
    expect(parseScreenColumns('is_total_revenue,ratio_net_margin_pct,', contractTable)).toEqual(['is_total_revenue', 'ratio_net_margin_pct']);
    expect(parseScreenColumns('is_total_revenue, ,is_total_revenue', contractTable)).toEqual(['is_total_revenue', 'is_total_revenue']);
    expect(() => parseScreenColumns('is_total_revenue@annual,ratio_net_margin_pct,', contractTable)).toThrow(/blank/);
    for (const empty of ['', ' ', ',', ' , ']) expect(() => parseScreenColumns(empty, contractTable)).toThrow(/non-empty/);
  });

  it('lowers pinned --sort to objects with direction while preserving plain signed strings', () => {
    expect(parseScreenSort('-is_total_revenue@annual', contractTable)).toEqual({
      field: 'is_total_revenue', basis: 'annual', direction: 'desc',
    });
    expect(parseScreenSort('is_total_revenue@quarterly', contractTable)).toEqual({
      field: 'is_total_revenue', basis: 'quarterly', direction: 'asc',
    });
    expect(parseScreenSort('-is_total_revenue', contractTable)).toBe('-is_total_revenue');
    expect(parseScreenSort('cik', contractTable)).toBe('cik');
    expect(parseScreenSort('-cik', contractTable)).toBe('-cik');
    expect(() => parseScreenSort('-cik@annual', contractTable)).toThrow(/does not support a period pin/);
    expect(() => parseScreenSort('sector@annual', contractTable)).toThrow(/does not support a period pin/);
    expect(() => parseScreenSort('-is_total_revenue@annual@ttm', contractTable)).toThrow(/Duplicate period pin/);
  });

  it('validates final Screen bodies including raw-only mixed duplicate effective projections', () => {
    // Plain repeats remain valid.
    expect(validateScreenBody({
      filters: [{ field: 'is_total_revenue', op: 'gt', value: 0 }],
      columns: ['is_total_revenue', 'is_total_revenue'],
    }, contractTable)).toEqual({ mixed: false, selectors: ['is_total_revenue', 'is_total_revenue'], bases: ['ttm'] });

    // Mixed: pinned-to-default + bare collides on effective (is_total_revenue, ttm).
    expect(() => validateScreenBody({
      basis: 'ttm',
      filters: [{ field: 'is_total_revenue', op: 'gt', value: 0 }],
      columns: [{ field: 'is_total_revenue', basis: 'ttm' }, 'is_total_revenue'],
    }, contractTable)).toThrow(/Duplicate column projection/);

    // Mixed via sort pin: duplicate identity column rejected.
    expect(() => validateScreenBody({
      filters: [{ field: 'is_total_revenue', op: 'gt', value: 0 }],
      columns: ['sector', 'sector'],
      sort: { field: 'is_total_revenue', basis: 'annual', direction: 'desc' },
    }, contractTable)).toThrow(/Duplicate column projection/);

    // Raw JSON with @basis in string column/sort rejected locally.
    expect(() => validateScreenBody({
      filters: [{ field: 'is_total_revenue', op: 'gt', value: 0 }],
      columns: ['is_total_revenue@annual'],
    }, contractTable)).toThrow(/JSON request bodies/);
  });

  const leaf = { field: 'is_total_revenue', basis: 'annual', op: 'gt', value: 10 };
  it.each([
    null, [], {}, { filters: null }, { filters: [] }, { filters: [null] }, { filters: [leaf], where: { or: [leaf] } },
    { where: leaf }, { where: { and: [] } }, { where: { and: [leaf], or: [leaf] } },
    { where: { basis: 'annual', or: [leaf] } }, { where: { and: [{ or: [{ and: [{ or: [leaf] }] }] }] } },
    { where: { and: [{ or: Array(20).fill(leaf) }, leaf] } },
    { filters: [{ op: 'gt', value: 1 }] }, { filters: [{ ...leaf, op: 'bogus' }] },
    { filters: [{ field: 'is_spac', op: 'ne', value: false }] }, { filters: [{ ...leaf, op: 'is_null' }] },
    { filters: [{ ...leaf, value: '10' }] }, { filters: [{ ...leaf, op: 'between', value: [10, 1] }] },
    { filters: [{ field: 'list_date', op: 'gte', value: '2026-02-30' }] },
    { filters: [leaf], columns: [{ field: 'is_total_revenue@annual', basis: 'ttm' }] },
    { filters: [leaf], sort: { field: 'is_total_revenue@annual', basis: 'ttm', direction: 'asc' } },
  ])('rejects invalid raw request %j', body => {
    expect(() => validateScreenBody(body, contractTable)).toThrow();
  });

  it('allows three group levels and repeated predicates without re-parsing JSON text as flags', () => {
    const where = { and: [{ or: [{ and: [leaf, leaf, { field: 'city', op: 'eq', value: 'A,B:C@D' }] }] }] };
    expect(validateScreenBody({ where }, contractTable).bases).toEqual(['annual']);
  });

  it('counts plain Matrix selections after trimming and deduplication', () => {
    const fields = Array.from({ length: 30 }, (_, i) => `metric_${i}`).join(',');
    expect(validateMatrixMetrics(`${fields}, metric_0 ,`, 'annual').shape.selectors).toHaveLength(30);
    expect(() => validateMatrixMetrics(`${fields},metric_30`, 'annual')).toThrow(/30/);
    expect(() => validateMatrixMetrics(' , ', 'annual')).toThrow();
  });

  it('validates Matrix CSV metrics without lossy splitList', () => {
    expect(validateMatrixMetrics(
      'is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue',
      'ttm',
      contractTable,
    )).toEqual({
      wire: 'is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue',
      shape: {
        mixed: true,
        selectors: ['is_total_revenue@annual', 'is_total_revenue@quarterly', 'is_total_revenue'],
        bases: ['annual', 'quarterly', 'ttm'],
      },
    });
    // Plain Matrix compatibility: repeats are not rejected locally.
    expect(validateMatrixMetrics('is_total_revenue,is_total_revenue', 'ttm', contractTable).shape.mixed).toBe(false);
    // Mixed Matrix rejects blank slots, duplicate effective pairs, and identity pins.
    expect(() => validateMatrixMetrics('is_total_revenue@annual,,is_total_revenue', 'ttm', contractTable)).toThrow(/empty entries/);
    expect(() => validateMatrixMetrics('is_total_revenue@ttm,is_total_revenue', 'ttm', contractTable)).toThrow(/Duplicate metric selection/);
    expect(() => validateMatrixMetrics('sector@annual,is_total_revenue', 'ttm', contractTable)).toThrow(/does not support a period pin/);
  });
});

describe('generated screen command', () => {
  it('sends repeated filters and renders both pages from the default screen command', async () => {
    const { Command } = await import('commander');
    const { vi } = await import('vitest');
    const { buildManifest } = await import('../scripts/build-cli-manifest.js');
    const { registerSpecCommands } = await import('../src/spec-commands.js');
    const spec = {
      openapi: '3.0.0',
      info: { title: 'local screen fixture', version: '2026-11-29' },
      security: [{ bearerAuth: [] }],
      tags: [{ name: 'Screen', description: 'Screens' }],
      paths: {
        '/v1/screen': {
          post: {
            operationId: 'screenCompanies',
            summary: 'Screen companies',
            tags: ['Screen'],
            'x-credits': 5,
            'x-tier': 'pro',
            'x-cli': { group: 'screen', action: 'list', columns: ['company', 'period_end', 'basis', 'values'] },
            requestBody: {
              required: true,
              content: { 'application/json': { schema: {
                type: 'object',
                properties: { filters: {
                  type: 'array', items: { type: 'object' }, 'x-cli-screen-filter': true,
                  'x-cli-screen-identity': legacy.map(entry => ({
                    field: entry.field, value_type: entry.valueType, operators: entry.operators,
                  })),
                } },
              } } },
            },
            parameters: [{ name: 'cursor', in: 'query', schema: { type: 'string' } }],
            responses: {
              200: { description: 'Screen page', content: { 'application/json': { schema: {
                type: 'object',
                properties: {
                  data: { type: 'array', items: { type: 'object', properties: {
                    company: { type: 'object', properties: { cik: { type: 'string' }, ticker: { type: 'string' } } },
                    period_end: { type: 'string' },
                    basis: { type: 'string' },
                    values: { type: 'object', additionalProperties: { type: 'number' } },
                  } } },
                  has_more: { type: 'boolean' }, next_cursor: { type: 'string', nullable: true },
                  meta: { type: 'object' },
                },
              } } } },
            },
          },
        },
      },
    };
    const manifest = buildManifest(spec, JSON.stringify(spec));
    expect(manifest.operations[0]?.body?.fields).toMatchObject([{ flag: 'filter', type: 'screen-filter' }]);
    const rows = [
      {
        company: { cik: '0000123456', ticker: 'FIRST' },
        period_end: '2026-09-30',
        basis: 'ttm',
        values: { 'growth_total_revenue:yoy': 12 },
      },
      {
        company: { cik: '0000654321', ticker: 'SECOND' },
        period_end: '2026-06-30',
        basis: 'ttm',
        values: { 'growth_total_revenue:yoy': 15 },
      },
    ];
    const reply = (row: typeof rows[number], nextCursor: string | null) => new Response(JSON.stringify({
      data: [row], has_more: nextCursor !== null, next_cursor: nextCursor, meta: {},
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(reply(rows[0], 'next-page'))
      .mockResolvedValueOnce(reply(rows[1], null));
    vi.stubGlobal('fetch', fetcher);
    vi.stubEnv('INVD_API_KEY', 'fixture');
    vi.stubEnv('INVD_BASE_URL', 'https://screen.test');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const program = new Command().exitOverride();
      registerSpecCommands(program, manifest);
      await program.parseAsync([
        'screen',
        '--filter', 'sector:in:Technology',
        '--filter', 'growth_total_revenue:yoy:gte:10',
        '--filter', 'cagr_total_revenue:5y:between:0,20',
        '--filter', 'sic:in:0100,0210',
        '--filter', 'is_total_revenue:is_null',
        '--all', '--yes', '--plain',
      ], { from: 'user' });
      expect(fetcher).toHaveBeenCalledTimes(2);
      for (const [url, request] of fetcher.mock.calls) {
        expect(new URL(String(url)).pathname).toBe('/v1/screen');
        expect(request?.method).toBe('POST');
        expect(JSON.parse(String(request?.body))).toEqual({ filters: [
          { field: 'sector', op: 'in', value: ['Technology'] },
          { field: 'growth_total_revenue:yoy', op: 'gte', value: 10 },
          { field: 'cagr_total_revenue:5y', op: 'between', value: [0, 20] },
          { field: 'sic', op: 'in', value: ['0100', '0210'] },
          { field: 'is_total_revenue', op: 'is_null' },
        ] });
      }
      expect(new URL(String(fetcher.mock.calls[0]?.[0])).searchParams.get('cursor')).toBeNull();
      expect(new URL(String(fetcher.mock.calls[1]?.[0])).searchParams.get('cursor')).toBe('next-page');
      expect(log.mock.calls.flatMap(([output]) => String(output).split('\n'))).toEqual([
        'company\tperiod_end\tbasis\tvalues',
        '{"cik":"0000123456","ticker":"FIRST"}\t2026-09-30\tttm\t{"growth_total_revenue:yoy":12}',
        '{"cik":"0000654321","ticker":"SECOND"}\t2026-06-30\tttm\t{"growth_total_revenue:yoy":15}',
      ]);
      const { requestBody } = await import('../src/spec-body.js');
      const operation = manifest.operations[0];
      expect(operation).toBeDefined();
      if (!operation) throw new Error('Missing screen fixture operation');
      await expect(requestBody(
        operation, { filter: Array<string>(21).fill('sector:eq:Technology') }, async () => '',
      )).rejects.toThrow('Pass 1 to 20 --filter options');
    } finally {
      log.mockRestore();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
