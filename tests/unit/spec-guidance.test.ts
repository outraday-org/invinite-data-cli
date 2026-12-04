import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setJsonMode } from '../../src/shared/spinner.js';
import { registerSpecCommands } from '../../src/spec-commands.js';
import { parseManifest } from '../../src/spec-manifest.js';

// The committed manifest, generated from the pinned published Data API 16.0.0 spec; only the guidance operation is registered.
const full = parseManifest(JSON.parse(readFileSync(new URL('../../src/generated/cli-manifest.json', import.meta.url), 'utf8')));
const contract = JSON.parse(readFileSync(new URL('../../api-contract.json', import.meta.url), 'utf8'));
const manifest = { ...full, operations: full.operations.filter(operation => operation.operationId === 'listGuidance') };
// Observed Apple rows in the producer's Guidance fixture. These preserve pre-cutover metric keys and unknown kinds.
const apple: Record<string, unknown>[] = JSON.parse(readFileSync(new URL('../fixtures/guidance-apple.json', import.meta.url), 'utf8'));
const first = apple[0]!;
const second = apple[1]!;
const page = (data: unknown[], cursor: string | null = null) => ({ data, has_more: cursor !== null, next_cursor: cursor, meta: {} });
const queue = (...pages: unknown[]) => {
  for (const body of pages) vi.mocked(fetch).mockResolvedValueOnce(Response.json(body));
};

let out: string[];
let errors: string[];
const run = async (...flags: string[]) => {
  const program = new Command().name('invd').enablePositionalOptions().exitOverride()
    .configureOutput({ writeOut: text => { out.push(text); }, writeErr: text => { errors.push(text); } });
  registerSpecCommands(program, manifest);
  const command = flags[0] === '--help' ? ['guidance', 'list'] : ['guidance', 'AAPL'];
  await program.parseAsync(['node', 'invd', ...command, ...flags]);
};

beforeEach(() => {
  out = [];
  errors = [];
  setJsonMode(false);
  vi.stubEnv('INVD_API_KEY', 'synthetic-guidance-key');
  vi.stubEnv('INVD_BASE_URL', 'http://127.0.0.1:1');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected request without a queued synthetic response')));
  vi.spyOn(console, 'log').mockImplementation((line?: unknown) => { out.push(String(line ?? '')); });
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { errors.push(parts.map(String).join(' ')); });
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code ?? 0}`); }) as never);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const urls = () => vi.mocked(fetch).mock.calls.map(([url]) => new URL(String(url)));

describe('Guidance command', () => {
  it('uses the published producer metadata and keeps virtual columns out of field selection', () => {
    expect(contract.provenance.revision).toBe('38563d7b1daddd7da30422dbf1aca132b53d539a');
    expect(manifest.specSha256).toBe(contract.provenance.specSha256);
    expect(manifest.operations.map(operation => operation.operationId)).toEqual(['listGuidance']);
    const operation = manifest.operations[0]!;
    expect(operation.guidanceMetrics?.semantic_fingerprint).toBe('483e1d7bf4abd221a128b7176870b66dad4c7e2e1c4ee9b6a8ac2251067e99a4');
    expect(operation.guidanceMetrics?.metrics.find(metric => metric.key === 'dividend_per_share')).toMatchObject({ per_share: true });
    expect(operation.columns).toEqual(['conference_date', 'metric', 'period_label', 'low', 'high', 'midpoint', 'unit', 'currency', 'statement_kind', 'qualifier', 'statement_text']);
    expect(operation.fields).toEqual(expect.arrayContaining(['sources', 'source_url', 'source_accession', 'statement_kind']));
    expect(operation.fields).not.toContain('Outlook');
  });

  it.each(['table', 'plain'])('shows every useful observation in the mixed Apple page through %s', async format => {
    queue(page(apple));
    await run('--output', format);
    const text = out.join('\n');
    expect(text).toContain('Outlook');
    for (const value of ['17% (point)', '11%–13% (midpoint 12%)', '$0.27 per share (point)', '8%–9% (midpoint 8.5%)', '7%–10% (midpoint 8.5%)', '$20.4B–$20.8B (midpoint $20.6B)', '45%–46% (midpoint 45.5%)', '$300M (point)']) {
      expect(text).toContain(value);
    }
    expect(text).toContain('Q1 FY2027');
    expect(text).toContain('Tax rate');
    expect(text).toContain('Unclassified');
    expect(text).toContain('No matched prior');
  });

  it('uses the pinned per-share vocabulary when printed wording omits it', async () => {
    queue(page([{ ...first, metric: 'Cash dividend', metric_normalized: 'dividend_per_share', midpoint: 0.27,
      unit: 'usd', currency: 'USD', statement_kind: 'dividend_declared' }]));
    await run('--plain');
    expect(out.at(-1)).toContain('Dividend per share (Cash dividend)');
    expect(out.at(-1)).toContain('$0.27 per share (point)\tDeclared dividend');
  });

  it.each(['table', 'plain'])('combines both --all pages exactly once in %s', async format => {
    queue(page([first], 'next+/='), page([second]));
    await run('--statement-kind', 'outlook,unclassified', '--all', '--yes', '--output', format);
    const text = out.join('\n');
    expect(text.match(/17% \(point\)/gu)).toHaveLength(1);
    expect(text.match(/11%–13%/gu)).toHaveLength(1);
    expect(text.match(/Target period/gu)).toHaveLength(1);
    expect(urls().map(url => [url.pathname, url.searchParams.get('statement_kind'), url.searchParams.get('cursor')])).toEqual([
      ['/v1/guidance', 'outlook,unclassified', null], ['/v1/guidance', 'outlook,unclassified', 'next+/='],
    ]);
  });

  it('keeps unqualified --all as JSONL and explicit machine and human selections exact', async () => {
    const sourced = { ...first, sources: [{ origin: 'transcript', sentence: 'We expect 17%.' }] };
    queue(page([sourced], 'c2'), page([second]));
    await run('--all', '--yes');
    expect(out.map(line => JSON.parse(line))).toEqual([sourced, second]);

    const data = page([sourced]);
    queue(data, data, data, data);
    await run('--json');
    expect(JSON.parse(out.at(-1)!)).toEqual(data);
    await run('--json', 'midpoint,sources.0.sentence');
    expect(JSON.parse(out.at(-1)!)).toEqual({ ...data, data: [{ midpoint: 17, 'sources.0.sentence': 'We expect 17%.' }] });
    await run('--jq', '.data[0].midpoint');
    expect(out.at(-1)).toBe('17');
    await run('--output', 'csv', '--fields', 'midpoint,low,metric');
    expect(out.at(-1)).toBe('midpoint,low,metric\n17,,tax rate');

    queue(page([{ unit: 'pct', midpoint: 17, metric: 'tax rate' }]));
    await run('--plain', '--fields', 'midpoint,metric,unit');
    expect(out.at(-1)).toBe('midpoint\tmetric\tunit\n17\ttax rate\tpct');
    expect(urls().at(-1)?.searchParams.get('fields')).toBe('midpoint,metric,unit');
    await expect(run('--json', 'Outlook')).rejects.toThrow('exit 2');
    expect(errors.join('\n')).toContain('unknown field Outlook');
  });

  it('validates canonical comma lists using the published grammar and gives the current remedy', async () => {
    queue(page([]));
    const metric = 'dividend_per_share, segment_growth:services,other:custom-metric';
    await run('-m', metric, '-k', 'dividend_declared,unclassified', '--no-qualitative', '--json');
    expect(Object.fromEntries(urls()[0]!.searchParams)).toEqual({
      company: 'AAPL', metric, statement_kind: 'dividend_declared,unclassified', qualitative: 'false',
    });
    for (const key of ['other', 'mystery', 'revenue,segment:INVALID', `other:${'a'.repeat(60)}`]) {
      await expect(run('--metric', key, '--dry-run')).rejects.toThrow('exit 2');
    }
    await expect(run('--statement-kind', 'outlook,dividend_paid')).rejects.toThrow('exit 2');
    await expect(run('--help')).rejects.toMatchObject({ code: 'commander.helpDisplayed' });
    expect(urls()).toHaveLength(1);
    expect(out.join(' ')).toContain('--statement-kind');
    const messages = errors.join(' ');
    expect(messages).toContain('`other` is retired');
    expect(messages).toContain('dividend_per_share');
    expect(messages).toContain('other_income_expense_net');
    expect(messages).toContain('segment_growth:<slug>');
    expect(messages).toContain('repurchase_authorized, unclassified');
  });
});
