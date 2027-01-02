import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProgram } from '../../src/cli.js';
import { setJsonMode } from '../../src/shared/spinner.js';

const sale = { kind: 'sale', coding_code: 'S', is_derivative: false, rows: 24, shares: 151383, value: 28567726.96, unpriced_rows: 0, rule_10b5_1_shares: 90923, first_date: '2026-08-31', last_date: '2026-12-14' };
const person = (fields: Record<string, unknown> = {}) => ({ cik: '0000320193', owner_cik: '1', reporting_person_name: 'COOK TIMOTHY D', reporting_person_officer_title: 'CEO', activity: [sale], gifts: null, footnotes: [], ...fields });
const summary = (persons: unknown[]) => ({ period: { from: '2026-01-01', to: null }, held_from: '2021-10-01', rows_counted: 24, largest_sale: null, persons });

let output: string[];
const run = async (body: unknown, ...flags: string[]) => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  await createProgram().parseAsync(['node', 'invd', 'insider-trades', 'summary', 'AAPL', ...flags]);
  return output.at(-1)!;
};

beforeEach(() => {
  setJsonMode(false);
  output = [];
  vi.stubGlobal('fetch', vi.fn());
  vi.stubEnv('INVD_API_KEY', 'test');
  vi.stubEnv('INVD_BASE_URL', 'https://api.example.com');
  vi.spyOn(console, 'log').mockImplementation((value?: unknown) => { output.push(String(value)); });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('invd insider-trades summary', () => {
  it('prints one line per person and code, share gifts as their own lines', async () => {
    const text = await run(summary([person({ gifts: { given_shares: 1000, received_shares: 0, moved_between_own_holdings_shares: 5 } })]), '--plain');
    expect(text.split('\n')).toEqual([
      'Person\tTitle\tKind\tCode\tClass\tDerivative\tRows\tShares\tValue\tFirst\tLast',
      'COOK TIMOTHY D\tCEO\tsale\tS\t\tfalse\t24\t151383\t28567726.96\t2026-08-31\t2026-12-14',
      'COOK TIMOTHY D\tCEO\tgift given\tG\t\tfalse\t\t1000\t\t\t',
      'COOK TIMOTHY D\tCEO\tgift between own holdings\tG\t\tfalse\t\t5\t\t\t',
    ]);
  });

  it('tells two share classes apart and marks lines that are no shares', async () => {
    const line = (fields: Record<string, unknown>) => ({ ...sale, is_derivative: true, ...fields });
    const text = await run(summary([person({ activity: [
      { ...sale, share_class: 'Class B' },
      line({ share_class: 'Class A', shares: 200 }),
      line({ share_class: null, shares: 9000 }),
    ] })]), '--plain');
    expect(text.split('\n').slice(1).map(row => row.split('\t').slice(4, 7))).toEqual([
      ['Class B', 'false', '24'],
      ['Class A', 'true', '24'],
      ['not shares', 'true', '24'],
    ]);
  });

  it('adds the totals over all persons, a joint trade counted once', async () => {
    const body = { ...summary([person(), person({ reporting_person_name: 'SECOND' })]), totals: [{ kind: 'sale', coding_code: 'S', is_derivative: false, share_class: null, trades: 24, shares: 151383, value: 28567726.96 }] };
    const lines = (await run(body, '--plain')).split('\n');
    expect(lines.at(-1)).toBe('All persons (joint trades once)\t\tsale\tS\t\tfalse\t24\t151383\t28567726.96\t\t');
  });

  it('names the company when the answer covers several, keeps a person without sums and says when nobody traded', async () => {
    const text = await run(summary([person(), person({ cik: '0000789019', activity: [] })]), '--output', 'table');
    expect(text).toContain('Company');
    expect(text).toContain('0000789019');
    expect(await run(summary([]), '--output', 'table')).toContain('No results.');
  });

  it('keeps the contract object in machine output and under --fields', async () => {
    const body = summary([person()]);
    await expect(run(body, '--json')).resolves.toBe(JSON.stringify(body));
    expect(await run({ rows_counted: 24 }, '--fields', 'rows_counted', '--plain')).toBe('rows_counted\n24');
  });
});
