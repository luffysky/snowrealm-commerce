# SnowRealm Commerce — working notes for Claude

Modular monolith built from **SPEC V1.1 (zh-TW)**. Owner speaks Traditional Chinese.

## How to work with the owner
- **Reply in Traditional Chinese.**
- Progress lives in `docs/TODO.md` (`[x]` done and verified, `[ ]` open, `[~]` partial, `[!]` blocked on outside access or an owner decision).
  - **Update it every round and paste the full list at the end of every reply.**
- "照你安排繼續往後做" means: pick the next open item from `docs/TODO.md` (skip `[!]`), do it end to end, then report.
- **Git (owner, 2026-11-29):** at the end of every round, commit **and push** to `main` without asking, then check that the GitHub Actions run passes (fix it if not).
- **Plan ahead:** when a round is done, decide what the next round will be and write it at the top of "建議接下來的順序" in `docs/HANDOFF.md`; say it in the reply too.
- **Never change these without asking:** design (mockups use a forest green / gold / mountain theme), fonts, or anything that needs real accounts, keys or money.

## Product rules (from the SPEC — don't break them)
- **Data:** all of it is synthetic. No real payments, no real personal data, no scraping.
- **Unknown is not zero.** A missing price, fee or spec is shown as unknown.
- **Commerce:** no commission-based ranking. A creator's affiliate link is never swapped for ours.
- **Content and research approvals** are bound to a content hash or version. A publicly shown number needs a source, a period and a licence. Anything unlicensed fails closed.
- **Privacy:** no email or IP stored for anonymous features. Free text is redacted. Small groups are suppressed in reports.

## Commands
```bash
pnpm install
pnpm dev                     # http://localhost:3100 (DEV_AUTH=1; sign in via /dev/login?as=official|creatorB|buyer)
pnpm typecheck && pnpm test  # vitest: unit + integration on in-memory PGlite
pnpm build
pnpm check:modules           # module manifests (modules/core/src/registry.ts)
pnpm scan:secrets
PW_CHANNEL=chrome pnpm e2e   # Playwright + axe; no local Chrome (e.g. cloud): pnpm exec playwright install chromium, then pnpm e2e
                             # Claude Code cloud already has a Chromium: PW_EXECUTABLE_PATH=/opt/pw-browsers/chromium pnpm e2e --trace off
node scripts/perf.mjs http://localhost:3200   # CWV + load against `next start` (see docs/perf.md)
```
Before reporting done, run: typecheck, test, build, scan:secrets. Also run e2e when UI changed.

## Architecture gotchas
- **Layout:** `apps/discover` is Next.js 16, App Router, Turbopack. Logic lives in `modules/*` (`@sr/catalog`, `@sr/content`, `@sr/market-radar`, `@sr/privacy`, `@sr/tools`…). Database code is in `packages/db`.
- **Database (PGlite)**
  - The dev DB is embedded PGlite in the OS temp dir. It must stay outside the repo, or the file watcher reloads in a loop.
  - During `next build`, each worker uses its own in-memory DB.
  - Delete `<temp>/snowrealm-commerce-dev/pglite` to reset it.
  - If the dev page reloads in a loop with "HMR hash mismatch" (e.g. after an interrupted dev or e2e run), stop the dev server and delete `apps/discover/.next/dev` (stale Turbopack cache).
- **Migrations**
  - They live in `packages/db/src/migrations.ts` and are append-only (`0001`…`0026`).
  - Every tenant table gets RLS with FORCE.
  - Anonymous writes go only through narrow `SECURITY DEFINER` functions.
  - Make CHECK constraints NULL-safe with `coalesce(..., false)`.
  - New permissions go into the seed and are also inserted conditionally in the migration, so existing DBs pick them up.
- **Access helpers:** `withTenant` (tenant RLS), `withUser` (self rows), `withPublic` (anonymous). The tenant always comes from the membership, never from a client header.
- **Events (outbox):** modules only insert into `outbox` inside their own transaction. Delivery is `dispatchOutbox` in `modules/core/src/outbox.ts` (cron `/api/cron/dispatch-outbox`, desk `/admin/outbox`). Subscribers are listed in `apps/discover/src/lib/outbox.ts`; a handler must be idempotent on `event_id` when it calls anything outside the DB.
- **Secrets (Vault):** a credential is stored with `@sr/vault` (`packages/vault`) and the DB keeps only its `vault://t/<tenant>/<kind>/<id>` reference (a CHECK ties the reference to the row's tenant). Resolved values are `SecretValue`, which prints as `[redacted]`; call `.reveal()` only at the provider call. Dev uses a local AES-256-GCM file in the OS temp dir; production has no adapter yet and fails closed.
- **Refurbished / evidence:** refurbished, used and open-box offers live in `refurbished_offers`, not `offers`, so they never become a "lowest price" in search, tools or SEO. Review summaries use aggregates only (no review text) and show only for `product_sources.review_license = 'licensed'`, verified rows, ≥30 reviews and `markets.flags.reviews_summary = true` (off for TW).
- **Creator sites:** `@sr/sites` (`modules/sites`). Creators edit draft fields; `publishSite` snapshots them into `sites.published` and `/c/<slug>` reads only that snapshot. Picks come from `public_site_picks()` (reviewed/featured recommendations + the creator's own active link). Creator text is plain text (`cleanText` strips HTML, URLs, control/bidi chars). Only the platform can suspend or lift a suspension (DB trigger; desk `/admin/sites`, permission `site:moderate`). The home page is a list of blocks (`picks`, `articles`, `about`, `product`) validated by zod in `modules/sites/src/blocks.ts` and rendered by fixed components in `SiteView.tsx`; every publish is kept in `site_versions` and can be restored into the draft. A site's first publication needs platform approval (`submitSiteForReview` → `reviewSite`), bound to `siteDraftHash` of the submitted draft; the DB trigger refuses a runtime-role publish while `verified_at` is null. Scheduled publishing (`scheduleSitePublish`) is bound to the draft hash at scheduling time; `runScheduledSitePublishing` runs from the publish-scheduled cron and drops (with a note) any schedule whose draft changed or whose site can no longer publish. The phone-width preview is an iframe of `/admin/site/preview/frame`, the only path whose CSP allows `frame-ancestors 'self'`. Drag-to-reorder uses the shared `components/client/SortableList.tsx` (pointer + keyboard; server-rendered up/down forms remain the no-JS path); servers accept only a permutation of what they rendered (`reorderSiteBlocks` also checks the draft hash, `reorderLessons` the lesson set).
- **Academy:** `@sr/academy` (`modules/academy`). Lessons are ordinary articles with `articles.channel = 'academy'` (same approval workflow); journal listing, journal search, the journal article page, sitemap and creator sites only show `channel = 'journal'` — keep that filter on any new article list. Courses are official-only (module check + public RLS policy). Progress (`academy_progress`) is the signed-in user's own rows in their own workspace. Quizzes are a `quiz` content block (answer + optional explain are approved content); every public path returns `publicBlocks()` (answers stripped) and `submitQuiz` grades on the server against the published version. Certificates (`academy_certificates`) are self-only; a brand site shows course titles only when the owner opts in (`public_site_certificates()`).
- **Studio (social):** `@sr/social` (`modules/social`), desk `/admin/studio`, cron `/api/cron/social-publish`. A post comes from the workspace's own published journal article; each channel gets its own `social_targets` row with its own `idempotency_key`. Approval binds `content_hash` (any text edit sends the post back to draft); the DB refuses `scheduled` unless `approved_hash = content_hash`. `runSocialPublishing` claims rows in one transaction, calls the adapter outside it, records in another: 429 → `retry_wait` at Retry-After, 401 → account `reauth_required` and stop, unknown → `outcome_unknown` and the next attempt calls `lookup()` first (never a blind re-send). Only the `mock` adapter exists (`apps/discover/src/lib/social.ts`); a real platform needs owner-approved OAuth and its credential in Vault (`vault://t/<tenant>/social/...`). The desk's dev-only run button jumps the clock to the next due delivery. A due post whose article got a new published version (or was unpublished) before anything went out is held: back to draft with a fixed `hold_reason`, `social.publication_held.v1` → notice; `refreshSocialPost` moves it to the current version. `retrySocialTarget` re-queues ONE failed target with the same idempotency key. Mock credentials live in the Vault (`connectMockAccount(..., vault)`); the runner resolves them right before the call and a missing one stops with re-authorisation. Calendar `/admin/studio/calendar` (Asia/Taipei is fixed UTC+8).
- **Copy Studio:** `@sr/copy` (`modules/copy`), desk `/admin/copy` (editor `[id]`, `[id]/compare`, `brand`, `templates`), export `GET /api/copy/drafts/{id}/export`. Drafts keep insert-only `copy_versions` (runtime cannot update/delete them); any save after approval sends the draft back to draft; `approveCopy` is human-only, bound to `copyHash(title, body)` and refused while `reviewCopy` (Content Guardian, `guardian.ts`, rule-based) has blocking findings. AI (`runCopyAi`): rules are free and offline (`rules.ts`; unknowns become `【待補】`, never invented); with `AI_GATEWAY_API_KEY` + `AI_COPY_MODEL` (falls back to `AI_SEO_MODEL`) the gateway is used, points are counted in `copy_ai_usage` and shared with SEO model drafts; cost stays null (unknown) unless reported. AI output only returns to the editor or becomes a new draft version — nothing publishes. Plans are data: `plan_entitlements` + `tenant_plans` (synthetic, the workspace cannot change its own plan; Billing is P6). Browser code imports constants from `@sr/copy/catalog`.
- **Notifications:** the first outbox subscriber is `notificationsConsumer` (`modules/core/src/notifications.ts`, registered in `apps/discover/src/lib/outbox.ts`). Site, content (`content.review_decided` / scheduled `content.published` / `content.official_feature_decided`) and Academy events (`.v1`, IDs only) become at most one notice per workspace per event (`unique (tenant_id, event_id)`); Academy events notify every active creator workspace; notices hold a fixed template + the site name and link to the page with the current reason — never copy reasons or other free text. Admin actions call `dispatchNow()` (`lib/outbox.ts`) right away so notices don't wait for the 5-minute cron.
- **Retention:** `modules/core/src/retention.ts` + `retention_policies` (bounded days per data class), daily cron `/api/cron/retention`, desk `/admin/retention`. Raw events are rolled up into `event_daily_counts` before deletion and `affiliateSummary` adds those rollups back, so click totals don't drop. Never purged: deletion ledger, consent records, privacy requests, pending/dead outbox, and `privacy.*` / `site.suspend` / `site.lift_suspension` / `retention.*` audit rows. A new table that grows forever needs a policy here.
- **Vault in the app:** open it only through `apps/discover/src/lib/vault.ts` (`getVault()`); it wires `vaultAuditRecorder` so every access is in `audit_events`.
- **OpenAPI:** every `route.ts` must be documented in `packages/contracts/openapi.yaml`. A contract test enforces this.
- **Client components:** import money helpers from `@sr/contracts/money` (the root entry pulls zod into the browser). Import wishlist helpers from `@sr/tools/wishlist`.
- **Themes (light / dark):** colours are tokens on `:root`; dark values live under `:root[data-theme='dark']` and `@media (prefers-color-scheme: dark) :root:not([data-theme='light'])` in `globals.css`. `--forest` is a BACKGROUND colour in both themes (header, bands, `btn-ink`); for forest-coloured TEXT use `var(--forest-text)`. A new hard-coded light colour needs a matching rule in the dark-override block at the end of `globals.css` (both selectors). Toggle: `components/client/ThemeToggle.tsx` (`localStorage['sr-theme']`, `THEME_INIT` runs in `<head>`).
- **Art:** illustrations are static cached SVG files (`/art/landscape-*.svg`, `/art/p/<kind>-<rrggbb>.svg`). Don't inline large SVGs. Banners are in `public/banners` (the `-960` files are for phones).
- **Shell:** on Windows Git Bash, prefer the Write/Edit tools or small script files over long heredocs with escapes. Use `MSYS_NO_PATHCONV=1` when passing `/paths` as arguments.

## Blocked (`[!]`) — needs the owner or outside access
Neon production DB, SnowRealm Identity OIDC (real login, step-up, cross-device sync), AI Gateway keys, affiliate-platform and research-source licences. Production env vars: `CRON_SECRET`, `COMMENT_SALT`, `RESEARCH_SALT`, `STEPUP_SECRET` (see `.env.example`).
