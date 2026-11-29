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
