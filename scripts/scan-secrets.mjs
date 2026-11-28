#!/usr/bin/env node
/**
 * Secret scanning for tracked files (SPEC SR-004 / threat model "憑證外洩").
 * Fails on: provider key formats, private keys, hard-coded credentials, and committed .env files
 * other than the allowed examples. A line can opt out with the marker `secret-scan:allow` (reviewed).
 * Usage: node scripts/scan-secrets.mjs [--staged]
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const RULES = [
  ['private-key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/],
  ['aws-access-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['stripe-live-key', /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}\b/],
  ['slack-token', /\bxox[abprs]-[0-9A-Za-z-]{10,}\b/],
  ['llm-api-key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}\b/],
  ['vercel-token', /\b(?:vck|vcp)_[A-Za-z0-9]{24,}\b/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['db-url-with-password', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/'"`]+:[^\s@/'"`]{6,}@/],
  ['hardcoded-credential', /\b(?:api[_-]?key|secret|token|passw(?:or)?d|client[_-]?secret)\b["']?\s*[:=]\s*["'`]([^"'`\s]{20,})["'`]/i],
];

/** Obvious non-secrets: placeholders and repeated characters used in tests. */
const PLACEHOLDER = /example|placeholder|dummy|changeme|your[_-]|xxxx|\.\.\.|<[^>]+>|\$\{|process\.env|dev-only/i;
const repeated = (s) => s.length > 0 && new Set(s).size <= 3;

const ENV_ALLOWED = new Set(['.env.example', 'apps/discover/.env.development']);
const ENV_DEV_KEYS = new Set(['DEV_AUTH', 'SITE_INDEXABLE', 'NEXT_TELEMETRY_DISABLED']);
const SKIP = /(^|\/)(pnpm-lock\.yaml|node_modules\/|\.next\/)|\.(png|jpe?g|webp|gif|ico|woff2?|pdf|zip)$/i;

const staged = process.argv.includes('--staged');
const files = execFileSync('git', staged ? ['diff', '--cached', '--name-only', '--diff-filter=ACM'] : ['ls-files'], { encoding: 'utf8' })
  .split('\n').map((f) => f.trim()).filter(Boolean);

const findings = [];
for (const f of files) {
  const norm = f.replace(/\\/g, '/');
  const base = norm.split('/').pop();
  if (/^\.env(\.|$)/.test(base) && !ENV_ALLOWED.has(norm)) findings.push([norm, 0, 'committed-env-file', base]);
  if (SKIP.test(norm)) continue;
  let text;
  try { if (statSync(f).size > 2_000_000) continue; text = readFileSync(f, 'utf8'); } catch { continue; }
  if (ENV_ALLOWED.has(norm) && norm.endsWith('.env.development')) {
    for (const line of text.split('\n')) {
      const k = line.match(/^\s*([A-Z0-9_]+)\s*=/)?.[1];
      if (k && !ENV_DEV_KEYS.has(k)) findings.push([norm, 0, 'unexpected-dev-env-key', k]);
    }
  }
  text.split('\n').forEach((line, i) => {
    if (line.includes('secret-scan:allow')) return;
    for (const [id, re] of RULES) {
      const m = line.match(re);
      if (!m) continue;
      const value = m[1] ?? m[0];
      if (PLACEHOLDER.test(line) || repeated(value.replace(/[^A-Za-z0-9]/g, ''))) continue;
      findings.push([norm, i + 1, id, `${value.slice(0, 4)}…(${value.length} chars)`]);
    }
  });
}

if (findings.length) {
  for (const [f, l, id, hint] of findings) console.error(`✗ ${f}${l ? `:${l}` : ''}  ${id}  ${hint}`);
  console.error(`\n${findings.length} possible secret(s). Remove them (and rotate if real); if a line is a reviewed false positive, add "secret-scan:allow".`);
  process.exit(1);
}
console.log(`✓ no secrets found in ${files.length} ${staged ? 'staged' : 'tracked'} files`);
