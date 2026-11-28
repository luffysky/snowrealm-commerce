import { describe, expect, it } from 'vitest';
import { formatMinor, parseDecimalToMinor } from '../src/money.ts';

describe('money (no floats)', () => {
  it('parses decimals into minor units', () => {
    expect(parseDecimalToMinor('1,234.50', 'TWD')).toBe(123450n);
    expect(parseDecimalToMinor('-12', 'USD')).toBe(-1200n);
    expect(parseDecimalToMinor('980', 'JPY')).toBe(980n);
    expect(parseDecimalToMinor('0.10', 'USD')).toBe(10n);
  });
  it('rejects ambiguous input', () => {
    expect(() => parseDecimalToMinor('1.234', 'USD')).toThrow();
    expect(() => parseDecimalToMinor('1.5', 'JPY')).toThrow();
    expect(() => parseDecimalToMinor('1e3', 'USD')).toThrow();
    expect(() => parseDecimalToMinor('12', 'XXX')).toThrow();
  });
  it('formats for display', () => {
    expect(formatMinor(3290000n, 'TWD')).toBe('NT$32,900');
    expect(formatMinor(-1250n, 'USD')).toBe('-US$12.50');
  });
});
