import { describe, expect, it } from 'vitest';
import { parseScreenFilter } from '../src/screen-filter.js';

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

  it.each([
    'growth_total_revenue:yoy:bogus:10', 'sic:gt:10', 'sector:eq:',
    'ratio_gross_margin_pct:in:1,,2', 'ratio_gross_margin_pct:between:5,1',
    'ratio_gross_margin_pct:between:5', 'is_total_revenue:eq:NaN',
    'is_total_revenue:eq:0x10', 'is_total_revenue:is_null:1', 'is_total_revenue:is_null:',
    'sector:eq:Energy:Oil', 'industry:eq:Oil, Gas',
  ])('rejects malformed or ambiguous syntax: %s', input => {
    expect(() => parseScreenFilter(input)).toThrow();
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
