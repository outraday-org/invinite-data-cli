import { describe, expect, it } from 'vitest';
import { loadManifest } from '../../src/cli.js';
import { UsageError } from '../../src/shared/errors.js';
import { checkValue, isCalendarDay, isInstrumentId, listChoices, MAX_INSTRUMENT_ID_LIST, validateInstrumentId } from '../../src/spec-values.js';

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

  it('validates Task 1 permanent instrument ID vectors strictly (single, multi-value, raw count, duplicate flags)', () => {
    const valid = [
      '019a1234567870008000123456789abc',
      '00000000000070009000000000000000',
      'ffffffffffff7fffafffffffffffffff',
      '01945f2c8b107abcbf1234567890def0',
    ];
    for (const id of valid) {
      expect(isInstrumentId(id), id).toBe(true);
      expect(validateInstrumentId(id, { multi: false })).toBe(id);
      expect(validateInstrumentId([id], { multi: true })).toBe(id);
    }
    const invalid = [
      '019A1234567870008000123456789ABC',
      '019a1234567870008000123456789abC',
      ' 019a1234567870008000123456789abc',
      '019a1234567870008000123456789abc ',
      '019a1234567870008000123456789abc\n',
      '019a12345678 70008000123456789abc',
      '019a1234-5678-7000-8000-123456789abc',
      '019a1234567870008000123456789ab',
      '019a1234567870008000123456789abcd',
      '０19a1234567870008000123456789abc',
      '019a1234567870008000123456789abс',
      '019a1234567840008000123456789abc',
      '019a1234567810008000123456789abc',
      '019a1234567860008000123456789abc',
      '019a1234567880008000123456789abc',
      '00000000000000000000000000000000',
      'ffffffffffffffffffffffffffffffff',
      '019a1234567870000000123456789abc',
      '019a1234567870007000123456789abc',
      '019a123456787000c000123456789abc',
      '019a123456787000f000123456789abc',
      '019a1234567870008000123456789abg',
      'bf_01JZZZZZZZZZZZZZZZZZZZZZZZ',
      '',
    ];
    for (const bad of invalid) {
      expect(isInstrumentId(bad), bad).toBe(false);
      expect(problemOf(() => validateInstrumentId(bad, { multi: false }))).toMatchObject({ param: 'instrument_id', flag: '--instrument-id', reason: 'format' });
      expect(problemOf(() => validateInstrumentId(bad, { multi: true }))).toMatchObject({ param: 'instrument_id', flag: '--instrument-id', reason: 'format' });
    }
    // Single-value rejects comma-separated lists; multi-value encodes as single comma-separated retaining first occurrence.
    expect(problemOf(() => validateInstrumentId(`${valid[0]},${valid[1]}`, { multi: false }))).toMatchObject({ reason: 'format' });
    expect(validateInstrumentId(`${valid[0]},${valid[1]},${valid[0]}`, { multi: true })).toBe(`${valid[0]},${valid[1]}`);
    // Blank items in multi-value are rejected before any trimming/filtering.
    for (const blankList of [`,${valid[0]}`, `${valid[0]},`, `${valid[0]},,${valid[1]}`, `${valid[0]}, ${valid[1]}`]) {
      expect(problemOf(() => validateInstrumentId(blankList, { multi: true }))).toMatchObject({ reason: 'format' });
    }
    // Raw count boundaries: 50 accepted, 51 rejected even with duplicates.
    const fifty = Array.from({ length: MAX_INSTRUMENT_ID_LIST }, () => valid[0]!).join(',');
    expect(validateInstrumentId(fifty, { multi: true })).toBe(valid[0]);
    const fiftyOne = Array.from({ length: MAX_INSTRUMENT_ID_LIST + 1 }, () => valid[0]!).join(',');
    expect(problemOf(() => validateInstrumentId(fiftyOne, { multi: true }))).toMatchObject({ reason: 'range', expected: { maximum: 50 } });
    // Duplicate flag occurrences rejected on both single and multi-value.
    expect(problemOf(() => validateInstrumentId([valid[0]!, valid[1]!], { multi: false }))).toMatchObject({ reason: 'conflict' });
    expect(problemOf(() => validateInstrumentId([valid[0]!, valid[1]!], { multi: true }))).toMatchObject({ reason: 'conflict' });
  });
});
