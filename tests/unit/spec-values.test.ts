import { describe, expect, it } from 'vitest';
import { loadManifest } from '../../src/cli.js';
import { UsageError } from '../../src/shared/errors.js';
import { checkValue, isCalendarDay, listChoices } from '../../src/spec-values.js';

const problemOf = (check: () => void) => {
  try {
    check();
  } catch (error) {
    if (error instanceof UsageError) return { message: error.message, ...error.problem.errors?.[0] };
    throw error;
  }
  throw new Error('not refused');
};

describe('constraints of the spec, checked before a request', () => {
  it('real calendar days only; a timestamp parameter takes a day or a timestamp', () => {
    expect(['2026-02-28', '2024-02-29'].every(isCalendarDay)).toBe(true);
    expect(['2026-02-29', '2026-13-01', '2026-1-1', '20260101', '2026-01-01T00:00:00Z', ''].some(isCalendarDay)).toBe(false);
    const stamp = { flag: 'published-at-gte', type: 'string' as const, format: 'date-time' as const };
    for (const value of ['2026-11-01', '2026-11-01T14:30:00Z', '2026-11-01T14:30:00.5+02:00']) expect(() => checkValue(stamp, value), value).not.toThrow();
    for (const value of ['2026-11-31T00:00:00Z', 'yesterday', '2026-11-01 noon']) expect(() => checkValue(stamp, value), value).toThrow('a day (YYYY-MM-DD) or a timestamp');
  });

  it('ranges and types name the flag, the reason and the bounds', () => {
    const limit = { name: 'limit', flag: 'limit', type: 'integer' as const, minimum: 1, maximum: 200 };
    expect(problemOf(() => checkValue(limit, '500'))).toMatchObject({ param: 'limit', flag: '--limit', reason: 'range', expected: { minimum: 1, maximum: 200 } });
    expect(problemOf(() => checkValue(limit, 'ten'))).toMatchObject({ reason: 'type' });
    expect(problemOf(() => checkValue(limit, '1.5'))).toMatchObject({ reason: 'type' });
    expect(() => checkValue(limit, '200')).not.toThrow();
  });

  it('a list of names: the wrong one is corrected in place, the rest is kept', () => {
    const type = { name: 'type', flag: 'type', type: 'string' as const, pattern: '^(stock|etf|etn)(,(stock|etf|etn))*$' };
    expect(listChoices(type.pattern)).toEqual(['stock', 'etf', 'etn']);
    expect(problemOf(() => checkValue(type, 'etf,stok'))).toMatchObject({ reason: 'enum', suggestion: 'stock', remedy: 'Use --type etf,stock.' });
    expect(listChoices('^[0-9A-Za-z*@#]{9}$')).toBeUndefined();
  });

  it('accepts every example the spec gives for its own parameters', () => {
    for (const operation of loadManifest().operations) {
      for (const param of operation.params) {
        if (param.example === undefined || param.type === 'boolean') continue;
        const value = Array.isArray(param.example) ? param.example.join(',') : String(param.example);
        expect(() => checkValue(param, value), `${operation.operationId} ${param.name}=${value}`).not.toThrow();
      }
    }
  });
});
