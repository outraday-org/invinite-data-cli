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
  it('collects repeated filters and sends the same body on both cursor pages', async () => {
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
            'x-cli': { group: 'screen', action: 'list', columns: ['cik'] },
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
                  data: { type: 'array', items: { type: 'object', properties: { cik: { type: 'string' } } } },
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
    const reply = (cik: string, next_cursor: string | null) => new Response(JSON.stringify({
      data: [{ cik }], has_more: next_cursor !== null, next_cursor, meta: {},
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(reply('1', 'next-page')).mockResolvedValueOnce(reply('2', null));
    vi.stubGlobal('fetch', fetcher);
    vi.stubEnv('INVD_API_KEY', 'fixture');
    vi.stubEnv('INVD_BASE_URL', 'https://screen.test');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const program = new Command().exitOverride();
      registerSpecCommands(program, manifest);
      await program.parseAsync([
        'screen', '--filter', 'sector:in:Technology', '--filter', 'growth_total_revenue:yoy:gte:10',
        '--all', '--yes',
      ], { from: 'user' });
      expect(fetcher).toHaveBeenCalledTimes(2);
      for (const [, request] of fetcher.mock.calls) {
        expect(request?.method).toBe('POST');
        expect(JSON.parse(String(request?.body))).toEqual({ filters: [
          { field: 'sector', op: 'in', value: ['Technology'] },
          { field: 'growth_total_revenue:yoy', op: 'gte', value: 10 },
        ] });
      }
      expect(new URL(String(fetcher.mock.calls[0]?.[0])).searchParams.get('cursor')).toBeNull();
      expect(new URL(String(fetcher.mock.calls[1]?.[0])).searchParams.get('cursor')).toBe('next-page');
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
