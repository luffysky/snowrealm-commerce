import { parseDecimalToMinor, ProblemError, type ProblemFieldError } from '@sr/contracts';

/** Minimal RFC 4180 parser (quoted fields, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

export const PARSER_VERSION = 'mock-network-csv-v1';
const HEADERS = ['record_type', 'external_id', 'ref_external_id', 'metric_type', 'occurred_at', 'sub_id',
  'order_amount', 'commission', 'currency', 'status', 'reason'] as const;

export type ReportRow =
  | { kind: 'transaction'; line: number; external_id: string; metric_type: 'sale' | 'lead'; occurred_at: string;
      sub_id: string; amount_minor: bigint; commission_minor: bigint; currency: string; status: 'pending' | 'confirmed' | 'rejected' }
  | { kind: 'adjustment'; line: number; external_id: string; ref_external_id: string; occurred_at: string;
      delta_minor: bigint; currency: string; reason: string };

/** Validates the whole file first; an accounting import is all-or-nothing (422 with every error). */
export function parseReport(text: string): ReportRow[] {
  const table = parseCsv(text.replace(/^\uFEFF/, ''));
  const header = table[0]?.map((h) => h.trim());
  if (!header || HEADERS.some((h, i) => header[i] !== h)) {
    throw new ProblemError('rule_violation', `unexpected header; ${PARSER_VERSION} expects: ${HEADERS.join(',')}`);
  }
  const errors: ProblemFieldError[] = [];
  const out: ReportRow[] = [];
  const seen = new Set<string>();
  table.slice(1).forEach((cells, idx) => {
    const line = idx + 2;
    const r = Object.fromEntries(HEADERS.map((h, i) => [h, (cells[i] ?? '').trim()])) as Record<(typeof HEADERS)[number], string>;
    const err = (message: string) => errors.push({ path: `line ${line}`, message });
    if (!r.external_id) return err('external_id is required');
    if (Number.isNaN(Date.parse(r.occurred_at)) || !/Z$|[+-]\d\d:\d\d$/.test(r.occurred_at)) return err('occurred_at must be ISO 8601 with timezone');
    const key = `${r.record_type}:${r.external_id}:${r.metric_type}`;
    if (seen.has(key)) return err(`duplicate row ${r.external_id} within the same file`);
    seen.add(key);
    try {
      if (r.record_type === 'transaction') {
        if (r.metric_type !== 'sale' && r.metric_type !== 'lead') return err('metric_type must be sale|lead');
        if (!['pending', 'confirmed', 'rejected'].includes(r.status)) return err('status must be pending|confirmed|rejected');
        out.push({ kind: 'transaction', line, external_id: r.external_id, metric_type: r.metric_type, occurred_at: r.occurred_at,
          sub_id: r.sub_id, amount_minor: parseDecimalToMinor(r.order_amount, r.currency), commission_minor: parseDecimalToMinor(r.commission, r.currency),
          currency: r.currency, status: r.status as 'pending' | 'confirmed' | 'rejected' });
      } else if (r.record_type === 'adjustment') {
        if (!r.ref_external_id) return err('adjustment needs ref_external_id');
        if (!r.reason) return err('adjustment needs reason');
        out.push({ kind: 'adjustment', line, external_id: r.external_id, ref_external_id: r.ref_external_id, occurred_at: r.occurred_at,
          delta_minor: parseDecimalToMinor(r.commission, r.currency), currency: r.currency, reason: r.reason });
      } else err('record_type must be transaction|adjustment');
    } catch (e) {
      err((e as Error).message);
    }
  });
  if (errors.length) throw new ProblemError('rule_violation', `${errors.length} invalid row(s); nothing was imported`, errors);
  return out;
}
