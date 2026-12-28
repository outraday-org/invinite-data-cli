import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  buildManifest,
  DEFAULT_MANIFEST_PATH,
  DEFAULT_SPEC_PATH,
  runBuildCliManifest,
  serializeManifest,
} from '../../../scripts/build-cli-manifest.js';
import { registerSpecCommands } from '../../../src/spec-commands.js';
import { acceptsField } from '../../../src/output/field-selection.js';

const envelope = (row: string) => ({
  200: {
    description: 'page',
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: {
            data: { type: 'array', items: { $ref: `#/components/schemas/${row}` } },
            has_more: { type: 'boolean' },
            next_cursor: { type: 'string', nullable: true },
            meta: { type: 'object' },
          },
        },
      },
    },
  },
});
const object = (ref: string) => ({ 200: { description: 'one', content: { 'application/json': { schema: { $ref: `#/components/schemas/${ref}` } } } } });
const stamps = { 'x-credits': 1, 'x-tier': 'standard' };

const fixture = () => ({
  openapi: '3.1.0',
  info: { title: 'fixture', version: '2026-11-09' },
  security: [{ bearerAuth: [] }],
  tags: [{ name: 'Things', description: 'Things and more' }, { name: 'Shared', description: 'Shared tag' }],
  components: {
    parameters: { Limit: { name: 'limit', in: 'query', schema: { type: 'integer', default: 25 }, example: 25 } },
    schemas: {
      Thing: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } },
      ThingDoc: {
        type: 'object',
        properties: { id: { type: 'string' }, pdf: { type: 'object', properties: { url: { type: 'string' }, sha256: { type: 'string' } } } },
      },
    },
  },
  paths: {
    '/status/legacy': { get: { operationId: 'legacy', responses: object('Thing'), 'x-cli': { group: 'legacy', action: 'get', pagination: 'none' } } },
    '/v1/things': {
      get: {
        operationId: 'listThings', summary: 'List things', tags: ['Things'], ...stamps,
        parameters: [
          { name: 'company', in: 'query', required: true, description: 'Ticker or CIK', schema: { type: 'string' }, example: 'AAPL' },
          { name: 'filed_at.gte', in: 'query', schema: { type: 'string', format: 'date' }, example: '2026-01-01' },
          { name: 'statement', in: 'query', schema: { type: 'string', pattern: '^(a|b)(,(a|b))*$' } },
          { name: 'reported_only', in: 'query', schema: { type: 'boolean' } },
          { name: 'fields', in: 'query', schema: { type: 'string' } },
          { $ref: '#/components/parameters/Limit' },
        ],
        responses: envelope('Thing'),
        'x-cli': { group: 'things', action: 'list', positional: 'company', flags: { limit: 'l' }, columns: ['id', 'name'] },
        'x-example-params': ['filed_at.gte'],
      },
      post: {
        operationId: 'createThing', summary: 'Create a thing', tags: ['Things'], ...stamps,
        parameters: [{ name: 'Idempotency-Key', in: 'header', schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['url'],
                properties: {
                  url: { type: 'string' }, events: { type: 'array', items: { type: 'string' } },
                  filters: { type: 'object', properties: { ciks: { type: 'array', items: { type: 'string' } } } },
                },
              },
              example: { url: 'https://x' },
            },
          },
        },
        responses: object('Thing'),
        'x-cli': { group: 'things', action: 'create', flags: { url: 'u' }, columns: ['id'] },
      },
    },
    '/v1/things/{id}': {
      get: {
        operationId: 'getThing', summary: 'Get a thing', tags: ['Things'], ...stamps,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 't1' }],
        responses: object('ThingDoc'),
        'x-cli': { group: 'things', action: 'get', positional: 'id' },
      },
    },
    '/v1/sums/a': {
      get: {
        operationId: 'getSumA', summary: 'Sum A', tags: ['Shared'], 'x-credits': 1, 'x-tier': 'free',
        parameters: [{ name: 'company', in: 'query', required: true, schema: { type: 'string' } }],
        responses: envelope('Thing'),
        'x-cli': { group: 'sums', action: 'get', positional: 'company', command: 'sums', select: { basis: 'a' } },
      },
    },
    '/v1/sums/b': {
      get: {
        operationId: 'getSumB', summary: 'Sum B', tags: ['Shared'], 'x-credits': 2, 'x-tier': 'pro',
        parameters: [{ name: 'company', in: 'query', required: true, schema: { type: 'string' } }],
        responses: envelope('Thing'),
        'x-cli': { group: 'sums', action: 'get', positional: 'company', command: 'sums', select: { basis: 'b' } },
      },
      ws: { operationId: 'stream' },
    },
  },
});

const build = (spec: unknown = fixture()) => buildManifest(spec, JSON.stringify(spec));
const op = (manifest: ReturnType<typeof build>, id: string) => manifest.operations.find(operation => operation.operationId === id);

describe('buildManifest', () => {
  it('keeps nested closed paths, union variants, nullable objects, compositions, maps and recursive references', () => {
    const spec = fixture();
    const schemas = spec.components.schemas as Record<string, unknown>;
    schemas.ThingDoc = {
      allOf: [
        { type: 'object', properties: { id: { type: 'string' } } },
        { type: 'object', properties: {
          deck: { type: 'object', nullable: true, properties: { url: { type: 'string' } } },
          quality: { anyOf: [{ type: 'null' }, { type: 'object', properties: { printed_labels_trusted: { type: 'boolean', nullable: true } } }] },
          variant: { oneOf: [
            { type: 'object', properties: { a: { type: 'string' } } },
            { type: 'object', properties: { b: { type: 'number' } } },
          ] },
          free: { type: 'object', additionalProperties: true },
          map: { type: 'object', additionalProperties: { type: 'object', properties: { value: { type: 'number' } } } },
          children: { type: 'array', items: { $ref: '#/components/schemas/ThingDoc' } },
        } },
      ],
    };
    const selection = op(build(spec), 'getThing')?.fieldSelection;
    expect(selection).toBeDefined();
    if (!selection) throw new Error('Missing selector graph');
    for (const field of ['id', 'deck.url', 'quality.printed_labels_trusted', 'variant.a', 'variant.b', 'free.any.path', 'map.custom.value', 'children.0.children.1.deck.url']) {
      expect(acceptsField(selection, field), field).toBe(true);
    }
    for (const field of ['deck.trust_tier', 'quality.diagnostics', 'variant.removed', 'id.foo', 'map.custom.removed', 'children.0.children.1.deck.trust_tier', 'children.deck.url', 'children.00.deck.url', 'deck..url']) {
      expect(acceptsField(selection, field), field).toBe(false);
    }
  });

  it('the adopted contract removes internal fields while preserving evidence and printed label trust', () => {
    const text = readFileSync(DEFAULT_SPEC_PATH, 'utf8');
    const manifest = buildManifest(JSON.parse(text), text);
    const guidance = op(manifest, 'listGuidance');
    expect(guidance?.params.some(param => param.name === 'review')).toBe(false);
    expect(guidance?.fields).not.toContain('review_status');
    expect(guidance?.fields).toEqual(expect.arrayContaining(['confidence', 'cross_validated', 'sources']));
    for (const [id, retained, removed] of [
      ['getSlides', 'deck.url', 'deck.trust_tier'],
      ['getDocumentVersion', 'quality.printed_labels_trusted', 'quality.diagnostics'],
      ['getAudio', 'url', 'capture_path'],
    ]) {
      const selection = op(manifest, id ?? '')?.fieldSelection;
      expect(selection, id).toBeDefined();
      if (!selection) throw new Error(`Missing selector graph for ${id}`);
      expect(acceptsField(selection, retained ?? '')).toBe(true);
      expect(acceptsField(selection, removed ?? '')).toBe(false);
    }
  });
  it('skips the paths outside /v1 and non-HTTP operations, groups by x-cli, describes single-tag groups by their tag', () => {
    const manifest = build();
    expect(manifest.operations.map(operation => operation.operationId).sort()).toEqual(['createThing', 'getSumA', 'getSumB', 'getThing', 'listThings']);
    expect(manifest.groups).toEqual([{ name: 'sums', description: 'Shared tag' }, { name: 'things', description: 'Things and more' }]);
    expect(manifest.specVersion).toBe('2026-11-09');
  });

  it('an operation with x-cli.exclude gets no command; one without x-cli fails the build by name', () => {
    const spec = fixture();
    const paths = spec.paths as Record<string, unknown>;
    paths['/v1/me/change-approvals/{preview_id}'] = {
      get: {
        operationId: 'getChangeApproval', summary: 'Get a change to approve', tags: ['Account'], ...stamps, responses: object('Thing'),
        'x-cli': { exclude: 'human approval route: no invd command' },
      },
    };
    expect(op(build(spec), 'getChangeApproval')).toBeUndefined();
    expect(build(spec).operations).toEqual(build(fixture()).operations);
    paths['/v1/unlabelled'] = { get: { operationId: 'unlabelled', ...stamps, responses: object('Thing') } };
    expect(() => build(spec)).toThrow('GET /v1/unlabelled: no x-cli');
  });

  it('the approval routes of the adopted contract are its only excluded operations', () => {
    const text = readFileSync(DEFAULT_SPEC_PATH, 'utf8');
    const spec = JSON.parse(text) as { paths: Record<string, Record<string, { operationId?: string; 'x-cli'?: { exclude?: string } }>> };
    const excluded = Object.values(spec.paths).flatMap(item => Object.values(item)).filter(operation => operation['x-cli']?.exclude);
    expect(excluded.map(operation => operation.operationId).sort()).toEqual(['approveChange', 'declineChange', 'getChangeApproval']);
    const manifest = buildManifest(JSON.parse(text), text);
    for (const { operationId } of excluded) expect(op(manifest, operationId ?? '')).toBeUndefined();
  });

  it('carries the dates and ranges the spec demands of a value, on parameters and body fields', () => {
    const text = readFileSync(DEFAULT_SPEC_PATH, 'utf8');
    const manifest = buildManifest(JSON.parse(text), text);
    const filings = op(manifest, 'listFilings')?.params;
    expect(filings?.find(param => param.name === 'limit')).toMatchObject({ minimum: 1, maximum: 200 });
    expect(filings?.find(param => param.name === 'filed_at.gte')).toMatchObject({ format: 'date' });
    expect(op(manifest, 'screenCompanies')?.body?.fields.find(field => field.flag === 'as-of')).toMatchObject({ format: 'date' });
  });

  it('a list: positional company (comma-variadic), flags with dots → dashes, pattern, boolean, alias, row fields, table view', () => {
    const list = op(build(), 'listThings');
    expect(list).toMatchObject({ group: 'things', action: 'list', list: true, view: 'table', columns: ['id', 'name'], fields: ['id', 'name'], credits: 1, tier: 'standard', auth: true });
    expect(list?.positional).toEqual({ name: 'company', required: true, variadic: 'comma' });
    expect(list?.params.map(param => param.flag)).toEqual(['company', 'filed-at-gte', 'statement', 'reported-only', 'fields', 'limit']);
    expect(list?.params.find(param => param.name === 'statement')?.pattern).toBe('^(a|b)(,(a|b))*$');
    expect(list?.params.find(param => param.name === 'limit')).toMatchObject({ alias: 'l', default: 25, example: 25 });
    expect(list?.exampleParams).toEqual(['filed_at.gte']);
  });

  it('a member: path positional (never variadic), key/value only with columns, the download object', () => {
    const get = op(build(), 'getThing');
    expect(get).toMatchObject({ list: false, view: 'json', download: 'pdf', fields: ['id', 'pdf'] });
    expect(get?.signedDownload).toBeUndefined();
    expect(get?.positional).toEqual({ name: 'id', required: true });
  });

  it('a body: flags for its scalar / list properties one object deep, a header parameter, the example', () => {
    const create = op(build(), 'createThing');
    expect(create?.body?.fields).toEqual([
      { path: ['url'], type: 'string', required: true, flag: 'url', alias: 'u' },
      { path: ['events'], type: 'array', items: 'string', required: false, flag: 'events' },
      { path: ['filters', 'ciks'], type: 'array', items: 'string', required: false, flag: 'ciks' },
    ]);
    expect(create?.body?.example).toEqual({ url: 'https://x' });
    expect(create?.params[0]).toMatchObject({ name: 'Idempotency-Key', in: 'header', flag: 'idempotency-key' });
    expect(create?.view).toBe('keyValue');
  });

  it('a nested name two parent objects share is prefixed with its parent on every side', () => {
    const shared = fixture();
    const body = shared.paths['/v1/things'].post.requestBody.content['application/json'].schema as {
      properties: Record<string, unknown>;
    };
    body.properties.scope = { type: 'object', properties: { ciks: { type: 'array', items: { type: 'string' } } } };
    const fields = op(build(shared), 'createThing')?.body?.fields ?? [];
    expect(fields.filter(field => field.path.length > 1).map(field => [field.path.join('.'), field.flag])).toEqual([
      ['filters.ciks', 'filters-ciks'],
      ['scope.ciks', 'scope-ciks'],
    ]);
  });

  it('a download object stating expires_at is a signed download (its URL is a short-lived credential)', () => {
    const signed = fixture();
    signed.components.schemas.ThingDoc.properties.pdf.properties = {
      ...signed.components.schemas.ThingDoc.properties.pdf.properties,
      expires_at: { type: 'string' },
    } as typeof signed.components.schemas.ThingDoc.properties.pdf.properties;
    expect(op(build(signed), 'getThing')).toMatchObject({ download: 'pdf', signedDownload: true });
  });

  it('x-cli.command: one command (action "") over several operations told apart by select', () => {
    const manifest = build();
    expect(manifest.operations.filter(operation => operation.group === 'sums').map(operation => [operation.action, operation.select, operation.credits]))
      .toEqual([['', { basis: 'a' }, 1], ['', { basis: 'b' }, 2]]);
  });

  it('refuses what the manifest would get wrong, by name', () => {
    const clash = fixture();
    clash.paths['/v1/things'].get.parameters.push({ name: 'json', in: 'query', schema: { type: 'string' } } as never);
    expect(() => build(clash)).toThrow('--json collides with an invd flag of its own');

    const alias = fixture();
    alias.paths['/v1/things'].get['x-cli'].flags = { limit: 'h' };
    expect(() => build(alias)).toThrow('-h collides');

    const twice = fixture();
    (twice.paths['/v1/things/{id}'].get['x-cli'] as Record<string, unknown>).action = 'list';
    expect(() => build(twice)).toThrow('invd things list is also GET /v1/things');

    const stampless = fixture();
    delete (stampless.paths['/v1/things/{id}'].get as Record<string, unknown>)['x-credits'];
    expect(() => build(stampless)).toThrow('x-credits / x-tier missing');

    const positional = fixture();
    positional.paths['/v1/things/{id}'].get['x-cli'].positional = 'nope';
    expect(() => build(positional)).toThrow('x-cli.positional names no parameter: nope');

    const shared = fixture();
    shared.paths['/v1/things/{id}'].get.tags = ['Shared'];
    (shared.paths['/v1/things/{id}'].get['x-cli'] as Record<string, unknown>).group = 'others';
    expect(() => build(shared)).toThrow('shares tag "Shared"');
  });
});

describe('tiers (Data API 9.0: free, lite, standard, pro, enterprise)', () => {
  /** The fixture with `listThings` on `lite` and `getThing` on `enterprise`. */
  const tiered = () => {
    const spec = fixture();
    spec.paths['/v1/things'].get['x-tier'] = 'lite';
    spec.paths['/v1/things/{id}'].get['x-tier'] = 'enterprise';
    return spec;
  };
  /** The `--help` text of `invd <args>` over a manifest built from `spec`. */
  const help = (spec: ReturnType<typeof fixture>, ...args: string[]): string => {
    let text = '';
    const program = new Command('invd').exitOverride().configureOutput({ writeOut: chunk => { text += chunk; }, writeErr: () => undefined });
    registerSpecCommands(program, build(spec));
    try {
      program.parse(['node', 'invd', ...args, '--help']);
    } catch {
      // commander's exitOverride throws after printing the help
    }
    return text;
  };

  it('a lite and an enterprise operation reach the manifest with their tier', () => {
    const manifest = build(tiered());
    expect(op(manifest, 'listThings')?.tier).toBe('lite');
    expect(op(manifest, 'getThing')?.tier).toBe('enterprise');
  });

  it('uses the producer marker, not the paid tier, to label Free trial reach', () => {
    const spec = tiered();
    Object.assign(spec.paths['/v1/things'].get, { 'x-free-trial': true });
    const manifest = build(spec);
    expect(op(manifest, 'listThings')?.freeTrial).toBe(true);
    expect(op(manifest, 'getThing')?.freeTrial).toBe(false);
    expect(help(spec, 'things', 'list')).toContain('plan: all plans, Free trial and existing prepaid accounts');
    expect(help(spec, 'things', 'get')).toContain('plan: enterprise · Free trial: excluded');
    expect(help(tiered(), 'things', 'list')).toContain('Free trial: excluded');
  });

  it('the help line prints the tier raw: lite, enterprise', () => {
    expect(help(tiered(), 'things', 'list')).toContain('Base cost: 1 credit per response · plan: lite');
    expect(help(tiered(), 'things', 'get')).toContain('Base cost: 1 credit per response · plan: enterprise');
  });
});

describe('runBuildCliManifest', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'invd-manifest-'));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('exits 0 when current, 1 when the spec changed or the manifest is missing', () => {
    const specPath = join(dir, 'openapi.json');
    const manifestPath = join(dir, 'manifest.json');
    writeFileSync(specPath, JSON.stringify(fixture()));
    expect(runBuildCliManifest({ specPath, manifestPath, check: true })).toBe(1);
    expect(runBuildCliManifest({ specPath, manifestPath, check: false })).toBe(0);
    expect(runBuildCliManifest({ specPath, manifestPath, check: true })).toBe(0);
    writeFileSync(specPath, JSON.stringify({ ...fixture(), info: { title: 'x', version: '2' } }));
    expect(runBuildCliManifest({ specPath, manifestPath, check: true })).toBe(1);
  });

  it('keeps filing documents and account alert defaults in their own CLI command groups', () => {
    const text = readFileSync(DEFAULT_SPEC_PATH, 'utf8');
    const manifest = buildManifest(JSON.parse(text), text);
    const cases = [
      { name: 'documents', actions: ['fact-places', 'figure', 'get', 'sections'], help: 'immutable SEC filing document' },
      { name: 'filings', actions: ['datasets', 'facts', 'financials', 'get', 'holdings', 'list', 'notes', 'review-chain'], help: 'SEC filings' },
      { name: 'me', actions: ['alert-user-defaults-get', 'alert-user-defaults-update', 'show', 'usage'], help: 'defaults for your alert end users' },
      { name: 'alert-users', actions: ['batch', 'delete', 'get', 'list', 'pause', 'resume', 'update'], help: 'limits and usage' },
    ];
    expect(manifest.groups.find(group => group.name === 'financials')?.description).toBe(
      'Read standardized and as-reported financial statements in plain, detailed or presentation form, and the debt maturity schedules of 10-K / 10-Q filings (`financials debt-schedules`)',
    );
    for (const { name, actions, help } of cases) {
      expect(manifest.operations.filter(operation => operation.group === name).map(operation => operation.action).sort()).toEqual(actions);
      expect(manifest.groups.find(group => group.name === name)?.description).toContain(help);
    }
  });

  it('the committed manifest is what the bundled openapi.json produces', () => {
    const text = readFileSync(DEFAULT_SPEC_PATH, 'utf8');
    expect(readFileSync(DEFAULT_MANIFEST_PATH, 'utf8')).toBe(serializeManifest(buildManifest(JSON.parse(text), text)));
  });
});

describe('screen filter identity table', () => {
  const specWith = (property: Record<string, unknown>) => ({
    openapi: '3.0.0', info: { title: 'fixture', version: '2026-12-11' }, security: [{ bearerAuth: [] }],
    tags: [{ name: 'Screen', description: 'Screens' }],
    paths: { '/v1/screen': { post: {
      operationId: 'screenCompanies', summary: 'Screen', tags: ['Screen'], 'x-credits': 5, 'x-tier': 'pro',
      'x-cli': { group: 'screen', action: 'list', columns: ['company'] },
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: {
        filters: { type: 'array', items: { type: 'object' }, 'x-cli-screen-filter': true, ...property },
      } } } } },
      responses: { 200: { description: 'page', content: { 'application/json': { schema: { type: 'object', properties: {
        data: { type: 'array', items: { type: 'object', properties: { company: { type: 'string' } } } },
        has_more: { type: 'boolean' }, next_cursor: { type: 'string', nullable: true }, meta: { type: 'object' },
      } } } } } },
    } } },
  });

  it('carries the x-cli-screen-identity table into the manifest', () => {
    const spec = specWith({ 'x-cli-screen-identity': [{ field: 'is_spac', value_type: 'boolean', operators: ['eq'] }] });
    const manifest = buildManifest(spec, JSON.stringify(spec));
    expect(manifest.operations[0]?.body?.fields[0]?.identity).toEqual([
      { field: 'is_spac', valueType: 'boolean', operators: ['eq'] },
    ]);
  });

  it.each([
    ['is missing', {}],
    ['has an unknown value type', { 'x-cli-screen-identity': [{ field: 'a', value_type: 'uuid', operators: ['eq'] }] }],
    ['has an entry without operators', { 'x-cli-screen-identity': [{ field: 'a', value_type: 'text', operators: [] }] }],
  ])('fails the build when the table %s', (_label, property) => {
    const spec = specWith(property);
    expect(() => buildManifest(spec, JSON.stringify(spec))).toThrow(/x-cli-screen-identity/);
  });

  it('retains Screen flags and emits no alert-style variants or --where flag for top-level non-discriminated oneOf', () => {
    const text = readFileSync(DEFAULT_SPEC_PATH, 'utf8');
    const manifest = buildManifest(JSON.parse(text), text);
    const screen = op(manifest, 'screenCompanies');
    expect(screen).toBeDefined();
    expect(screen?.body?.variants).toBeUndefined();
    expect(screen?.body?.fields.map(field => field.flag)).toEqual([
      'basis',
      'filter',
      'columns',
      'sort',
      'include-delisted',
      'max-period-age-months',
      'as-of',
      'consistency',
    ]);
    expect(screen?.body?.fields.some(field => ['where', 'and', 'or'].includes(field.flag))).toBe(false);
    expect(screen?.body?.fields.find(field => field.flag === 'filter')?.identity?.length).toBeGreaterThan(0);

    let helpText = '';
    const program = new Command('invd').exitOverride().configureOutput({
      writeOut: chunk => { helpText += chunk; },
      writeErr: () => undefined,
    });
    registerSpecCommands(program, manifest);
    try {
      program.parse(['node', 'invd', 'screen', 'list', '--help']);
    } catch {
      // commander's exitOverride throws after printing the help
    }
    expect(helpText).toContain('--filter <filter>');
    expect(helpText).toContain('--basis <value>');
    expect(helpText).toContain('--body-file <path>');
    expect(helpText).not.toContain('Alert types');
    expect(helpText).not.toContain('--where');
  });
});
