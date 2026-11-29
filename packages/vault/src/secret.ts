import { inspect } from 'node:util';

const REDACTED = '[redacted]';
const values = new WeakMap<SecretValue, string>();

/**
 * A resolved credential. It prints as `[redacted]` everywhere — string conversion, JSON, `console.log`,
 * error messages — so it cannot slip into a log line, an API response or an AI prompt by accident (SEC-03).
 * The plaintext is only available through `reveal()`, at the moment it is sent to the provider.
 */
export class SecretValue {
  constructor(value: string) {
    if (typeof value !== 'string' || value.length === 0) throw new TypeError('secret must be a non-empty string');
    values.set(this, value);
    Object.freeze(this);
  }
  reveal(): string { return values.get(this)!; }
  get length(): number { return values.get(this)!.length; }
  toString(): string { return REDACTED; }
  toJSON(): string { return REDACTED; }
  [Symbol.toPrimitive](): string { return REDACTED; }
  [inspect.custom](): string { return `SecretValue(${REDACTED})`; }
}

/** Replaces every known secret value in a text (e.g. a provider error message) before it is logged or stored. */
export function redactSecrets(text: string, secrets: ReadonlyArray<SecretValue | string>): string {
  let out = text;
  for (const s of secrets) {
    const v = typeof s === 'string' ? s : s.reveal();
    if (v.length >= 4) out = out.split(v).join(REDACTED);
  }
  return out;
}
