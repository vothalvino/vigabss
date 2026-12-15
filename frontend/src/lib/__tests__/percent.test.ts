import { describe, it, expect } from 'vitest';
import { fractionToPercent, percentToFraction } from '../percent';

describe('rates typed as a percentage', () => {
  it('shows a stored fraction as a clean percentage', () => {
    expect(fractionToPercent(0.16)).toBe('16');
    expect(fractionToPercent('0.1600')).toBe('16');
    expect(fractionToPercent(0.0825)).toBe('8.25');
    expect(fractionToPercent(0)).toBe('0');
    expect(fractionToPercent(null)).toBe('');
    expect(fractionToPercent('')).toBe('');
  });

  it('stores a typed percentage as its fraction', () => {
    expect(percentToFraction('16')).toBe(0.16);
    expect(percentToFraction('8.25')).toBe(0.0825);
    expect(percentToFraction(0)).toBe(0);
  });
});
