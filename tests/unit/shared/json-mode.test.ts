import { afterEach, describe, expect, it } from 'vitest';
import { machineModeOf } from '../../../src/shared/json-mode.js';
import { uniqueSuggestion, withinOneEdit } from '../../../src/shared/suggest.js';

describe('the machine channel of a command line commander refused', () => {
  afterEach(() => { delete process.env.INVD_OUTPUT; });

  it.each([
    [['filings', '--json'], 'json'], [['filings', '--json=a,b'], 'json'], [['filings', '--output', 'json'], 'json'], [['filings', '--output=json'], 'json'],
    [['filings', '--all', '--jsonl'], 'jsonl'], [['filings', '--output', 'jsonl'], undefined], [['filings', '--output', 'csv'], undefined],
    [['filings', '--jq', '.data', '--json'], undefined], [['search', 'filings', '--', '--json'], undefined], [['filings'], undefined],
  ])('%j → %s', (argv, mode) => {
    expect(machineModeOf(argv)).toBe(mode);
  });

  it('follows the output setting unless a flag names another format', () => {
    process.env.INVD_OUTPUT = 'json';
    expect(machineModeOf(['filings'])).toBe('json');
    expect(machineModeOf(['filings', '--plain'])).toBeUndefined();
    expect(machineModeOf(['filings', '--output', 'csv'])).toBeUndefined();
  });
});

describe('suggestions', () => {
  it('one edit: insert, delete, replace, swap of neighbours', () => {
    for (const typo of ['quaterly', 'quarterlly', 'quartarly', 'quraterly', 'quarterly']) expect(withinOneEdit(typo, 'quarterly'), typo).toBe(true);
    for (const other of ['quately', 'annual', 'yquarterl', '']) expect(withinOneEdit(other, 'quarterly'), other).toBe(false);
  });

  it('offers a value only when exactly one fits', () => {
    expect(uniqueSuggestion('quaterly', ['annual', 'quarterly', 'ytd', 'ttm'])).toBe('quarterly');
    expect(uniqueSuggestion('ttd', ['ytd', 'ttm'])).toBeUndefined();
    expect(uniqueSuggestion('weekly', ['annual', 'quarterly'])).toBeUndefined();
  });
});
