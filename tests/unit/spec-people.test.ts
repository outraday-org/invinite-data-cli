import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHANGE_COLUMNS, percent, portfolioChangeRows, portfolioNotes, portfolioRows, weightBar } from '../../src/output/portfolio.js';
import { ApiError, EXIT, exitCodeFor, printError } from '../../src/shared/errors.js';
import { setJsonMode } from '../../src/shared/spinner.js';
import { registerSpecCommands } from '../../src/spec-commands.js';
import { parseManifest } from '../../src/spec-manifest.js';

const full = parseManifest(JSON.parse(readFileSync(new URL('../../src/generated/cli-manifest.json', import.meta.url), 'utf8')));
const manifest = { ...full, operations: full.operations.filter(operation => ['politicians', 'insider-trades'].includes(operation.group)) };

const portfolio = {
  as_of: '2026-01-02',
  estimated: true,
  method: 'politician-portfolio-v1',
  coverage: { statement: 'Priced positions only', priced_weight: 0.8, positions_total: 2, positions_priced: 1 },
  positions: [
    { ticker: 'NVDA', name: 'NVIDIA', sector: 'Technology', shares: 100, value: 15000, weight: 0.75 },
    { ticker: null, name: 'Private fund', sector: 'Other', shares: null, value: null, weight: null },
  ],
  sectors: [{ sector: 'Technology', weight: 0.75 }],
  meta: { resolved: null, as_of_resolved: { requested: '2026-01-02', snapshot_date: '2025-12-31', close_date: '2025-12-31' } },
};

let out: string[];
let errors: string[];
const run = async (...words: string[]) => {
  const program = new Command().name('invd').enablePositionalOptions().exitOverride()
    .configureOutput({ writeOut: text => { out.push(text); }, writeErr: text => { errors.push(text); } });
  registerSpecCommands(program, manifest);
  program.commands.forEach(group => { group.exitOverride(); group.commands.forEach(command => command.exitOverride()); });
  await program.parseAsync(['node', 'invd', ...words]);
};

beforeEach(() => {
  out = [];
  errors = [];
  setJsonMode(false);
  vi.stubEnv('INVD_API_KEY', 'synthetic-people-key');
  vi.stubEnv('INVD_BASE_URL', 'http://127.0.0.1:1');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected request')));
  vi.spyOn(console, 'log').mockImplementation((line?: unknown) => { out.push(String(line ?? '')); });
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { errors.push(parts.map(String).join(' ')); });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('portfolio renderers', () => {
  it('draws weight bars and keeps unknown weights as dashes', () => {
    expect(percent(0.1234)).toBe('12.3 %');
    expect(percent(null)).toBe('—');
    expect(weightBar(0.5)).toBe('█'.repeat(10));
    expect(weightBar(0.001)).toBe('█');
    expect(weightBar(null)).toBe('');
    const rows = portfolioRows(portfolio);
    expect(rows[0]).toMatchObject({ ticker: 'NVDA', weight: '75.0 %', bar: '█'.repeat(15) });
    expect(rows[1]).toMatchObject({ ticker: '—', shares: '—', weight: '—', bar: '' });
  });

  it('names the estimate, the snapshot and the sectors above a politician portfolio', () => {
    const notes = portfolioNotes(portfolio);
    expect(notes[0]).toContain('as of 2026-01-02 · snapshot 2025-12-31 · closes of 2025-12-31');
    expect(notes).toContain('Estimated from disclosed ranges (politician-portfolio-v1): not exact holdings');
    expect(notes.join('\n')).toContain('Sectors: Technology 75.0 %');
    expect(portfolioNotes({ ...portfolio, estimated: false }).join('\n')).not.toContain('Estimated from');
  });

  it('flattens the change days to one row per position with before / after', () => {
    const rows = portfolioChangeRows([
      { date: '2026-01-02', items: [
        { ticker: 'AAPL', change: 'increased', before: { shares: 10, value: 1, weight: 0.1 }, after: { shares: 20, value: 2, weight: 0.2 } },
        { ticker: 'MSFT', change: 'new', before: null, after: { shares: 5, value: 1, weight: 0.05 } },
      ] },
    ]);
    expect(rows).toHaveLength(2);
    expect(Object.keys(rows[0]!)).toEqual([...CHANGE_COLUMNS]);
    expect(rows[1]).toMatchObject({ date: '2026-01-02', change: 'new', shares_before: '—', shares_after: 5, weight_before: '—', weight_after: '5.0 %' });
  });
});

describe('invd politicians / insider-trades (Data API 19.6)', () => {
  it('registers the politicians group and the insider profile actions', () => {
    const ops = Object.fromEntries(manifest.operations.map(operation => [operation.operationId, `${operation.group} ${operation.action}`]));
    expect(ops).toMatchObject({
      listPoliticians: 'politicians list', getPolitician: 'politicians get', listPoliticianTrades: 'politicians trades',
      getPoliticianPortfolio: 'politicians portfolio', getPoliticianPerformance: 'politicians performance',
      listInsiders: 'insider-trades insiders', getInsider: 'insider-trades insider', getInsiderPortfolio: 'insider-trades portfolio',
      listInsiderPortfolioChanges: 'insider-trades changes', getInsiderPerformance: 'insider-trades performance',
    });
  });

  it('prints the portfolio table with the weight column and the notes on stderr; --json keeps the body', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(portfolio));
    await run('politicians', 'portfolio', 'nancy-pelosi', '--as-of', '2026-01-02', '--output', 'table');
    const url = new URL(String(vi.mocked(fetch).mock.calls[0]![0]));
    expect(url.pathname).toBe('/v1/politicians/nancy-pelosi/portfolio');
    expect(url.searchParams.get('as_of')).toBe('2026-01-02');
    expect(out.join('\n')).toContain('75.0 %');
    expect(errors.join('\n')).toContain('Estimated from disclosed ranges');
    out = [];
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(portfolio));
    await run('politicians', 'portfolio', 'P000197', '--json');
    expect(JSON.parse(out.join('\n'))).toEqual(portfolio);
  });

  it('lists the candidates of an ambiguous name and exits 2', () => {
    const error = new ApiError(409, 'Ambiguous name', '"smith" matches 2 insiders', undefined, 'ambiguous_name', {
      candidates: [{ id: '0001', name: 'SMITH JOHN', detail: '2 companies' }, { id: '0002', name: 'SMITH JANE', detail: null }],
    });
    expect(exitCodeFor(error)).toBe(EXIT.usage);
    printError(error);
    const text = errors.join('\n');
    expect(text).toContain('0001  SMITH JOHN');
    expect(text).toContain('0002  SMITH JANE');
  });
});
