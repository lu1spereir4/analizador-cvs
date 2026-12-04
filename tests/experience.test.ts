import { describe, it, expect } from 'vitest';
import { calculateNonOverlappingYears, parseFlexibleDate, mergeDateIntervals } from '../lib/analysis/experience';

describe('Experience Date Parsing & Overlap Merging', () => {
  it('parses diverse date string representations', () => {
    const d1 = parseFlexibleDate('2020-05', false);
    expect(d1?.getFullYear()).toBe(2020);
    expect(d1?.getMonth()).toBe(4); // May is 0-indexed 4

    const d2 = parseFlexibleDate('Enero 2021', false);
    expect(d2?.getFullYear()).toBe(2021);
    expect(d2?.getMonth()).toBe(0);

    const d3 = parseFlexibleDate('actual', true);
    expect(d3?.getFullYear()).toBe(new Date().getFullYear());
  });

  it('merges overlapping simultaneous job intervals to avoid double-counting', () => {
    // Job 1: Jan 2020 to Dec 2021 (24 months)
    // Job 2: Jun 2020 to Dec 2021 (overlapping simultaneous work)
    const intervals = [
      { start: new Date(2020, 0, 1), end: new Date(2021, 11, 31) },
      { start: new Date(2020, 5, 1), end: new Date(2021, 11, 31) },
    ];
    const merged = mergeDateIntervals(intervals);
    expect(merged.length).toBe(1);
    expect(merged[0].start.getFullYear()).toBe(2020);
    expect(merged[0].end.getFullYear()).toBe(2021);
  });

  it('calculates accurate non-overlapping total years', () => {
    const experiences = [
      { startDate: '2018-01', endDate: '2019-12' }, // 2 years
      { startDate: '2019-06', endDate: '2020-12' }, // overlaps 6 months with previous, extends by 1 year
    ];
    // Total should be Jan 2018 to Dec 2020 = 3 full years = 3.0 years
    const totalYears = calculateNonOverlappingYears(experiences);
    expect(totalYears).toBe(3.0);
  });
});
