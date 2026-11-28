/**
 * Money is always integer minor units + ISO 4217 code (SPEC §16, §13: 禁止浮點金額).
 * Never construct money from a JS float.
 */
const MINOR_EXPONENT: Record<string, number> = {
  TWD: 2, USD: 2, CNY: 2, EUR: 2, HKD: 2, SGD: 2, GBP: 2, AUD: 2, CAD: 2,
  JPY: 0, KRW: 0,
};

export function minorExponent(currency: string): number {
  const exp = MINOR_EXPONENT[currency.toUpperCase()];
  if (exp === undefined) throw new Error(`unsupported currency: ${currency}`);
  return exp;
}

/** Parse a decimal string like "1,234.50" or "-12" into bigint minor units, without floats. */
export function parseDecimalToMinor(input: string, currency: string): bigint {
  const exp = minorExponent(currency);
  const s = input.trim().replace(/,/g, '');
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error(`invalid decimal amount: "${input}"`);
  const sign = m[1];
  const whole = m[2]!;
  const frac = m[3] ?? '';
  if (frac.length > exp && /[^0]/.test(frac.slice(exp))) {
    throw new Error(`too many decimals for ${currency}: "${input}"`);
  }
  const fracPadded = (frac + '0'.repeat(exp)).slice(0, exp);
  const v = BigInt(whole + fracPadded);
  return sign ? -v : v;
}

const SYMBOL: Record<string, string> = { TWD: 'NT$', USD: 'US$', CNY: 'CN¥', JPY: '¥', EUR: '€' };

/** Format minor units for display. Display only — never parse this back. */
export function formatMinor(amountMinor: bigint | number | string, currency: string, locale = 'zh-TW'): string {
  const exp = minorExponent(currency);
  const v = BigInt(amountMinor);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(exp);
  const whole = abs / base;
  const frac = abs % base;
  const wholeStr = new Intl.NumberFormat(locale).format(whole);
  const fracStr = exp > 0 && frac !== 0n ? '.' + frac.toString().padStart(exp, '0') : '';
  return `${neg ? '-' : ''}${SYMBOL[currency] ?? currency + ' '}${wholeStr}${fracStr}`;
}

/** Plain decimal string ("1234.50") for exports and machine-readable output; no grouping or symbol. */
export function minorToDecimal(amountMinor: bigint | number | string, currency: string): string {
  const exp = minorExponent(currency);
  const v = BigInt(amountMinor);
  const neg = v < 0n;
  const s = (neg ? -v : v).toString().padStart(exp + 1, '0');
  return `${neg ? '-' : ''}${exp ? `${s.slice(0, -exp)}.${s.slice(-exp)}` : s}`;
}
