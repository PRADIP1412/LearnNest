import { describe, it, expect } from 'vitest';
import {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  parsePagination,
  buildPaginationMeta,
} from '../src/utils/pagination.js';
import {
  toISTDateString,
  getISTToday,
  getISTDayBoundsUTC,
  isValidDateString,
} from '../src/utils/date.js';
import {
  rupeesToPaise,
  paiseToRupees,
  formatINR,
  sumPaise,
  assertPaise,
} from '../src/utils/money.js';

describe('pagination helper', () => {
  it('applies default page and limit', () => {
    expect(parsePagination({})).toEqual({ page: 1, limit: DEFAULT_LIMIT, skip: 0 });
  });

  it('clamps limit to MAX_LIMIT and handles invalid values', () => {
    expect(parsePagination({ page: '3', limit: '500' })).toEqual({
      page: 3,
      limit: MAX_LIMIT,
      skip: 200,
    });
    expect(parsePagination({ page: '-2', limit: '0' })).toEqual({
      page: 1,
      limit: DEFAULT_LIMIT,
      skip: 0,
    });
  });

  it('builds accurate pagination metadata', () => {
    expect(buildPaginationMeta({ page: 2, limit: 20, total: 45 })).toEqual({
      page: 2,
      limit: 20,
      total: 45,
      totalPages: 3,
      hasNext: true,
      hasPrev: true,
    });
    expect(buildPaginationMeta({ page: 1, limit: 20, total: 0 })).toEqual({
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0,
      hasNext: false,
      hasPrev: false,
    });
  });
});

describe('date helper (IST / UTC)', () => {
  it('converts UTC timestamp near midnight to correct IST date', () => {
    // 2026-01-14T18:30:00Z === 2026-01-15T00:00:00+05:30
    expect(toISTDateString('2026-01-14T18:30:00.000Z')).toBe('2026-01-15');
    expect(toISTDateString('2026-01-14T18:29:59.000Z')).toBe('2026-01-14');
    expect(getISTToday(new Date('2026-01-14T18:30:00.000Z'))).toBe('2026-01-15');
  });

  it('computes exact UTC bounds for an IST day', () => {
    const { start, end } = getISTDayBoundsUTC('2026-01-15');
    expect(start.toISOString()).toBe('2026-01-14T18:30:00.000Z');
    expect(end.toISOString()).toBe('2026-01-15T18:29:59.999Z');
  });

  it('validates YYYY-MM-DD strings strictly', () => {
    expect(isValidDateString('2026-01-15')).toBe(true);
    expect(isValidDateString('2026-02-30')).toBe(false);
    expect(isValidDateString('15-01-2026')).toBe(false);
  });
});

describe('money helper (paise)', () => {
  it('converts rupees and paise cleanly without floating drift', () => {
    expect(rupeesToPaise(19.99)).toBe(1999);
    expect(rupeesToPaise('1250.5')).toBe(125050);
    expect(paiseToRupees(125050)).toBe(1250.5);
  });

  it('rejects non-integer paise', () => {
    expect(() => assertPaise(10.5)).toThrow(RangeError);
    expect(() => assertPaise(-1)).toThrow(RangeError);
  });

  it('formats INR and sums paise accurately', () => {
    expect(formatINR(125000)).toBe('₹1,250.00');
    expect(formatINR(125000, { hideZeroDecimals: true })).toBe('₹1,250');
    expect(sumPaise([10050, 25025, 14925])).toBe(50000);
  });
});
