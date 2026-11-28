# Day-0 任務狀態（SPEC §30）— 2026-11-28

只在實際測試後標 PASS；無外部授權標 BLOCKED；mock 成功不算正式串接。

| 任務 | 狀態 | 本次交付 | 剩餘 |
|---|---|---|---|
| SR-001 repo / ADR / README / manifest / monorepo | PASS（本機） | pnpm monorepo、ADR-001、README、16 模組 manifest + 驗證 | 已推送至 `luffysky/snowrealm-commerce`；CI 執行結果待在 GitHub Actions 確認 |
| SR-002 盤點 Identity / Insight / Games | NOT STARTED | — | 需唯讀存取既有專案；未讀取任何既有 repo |
| SR-003 OpenAPI / migration / seed / RLS 測試 | PARTIAL | `openapi.yaml`（已實作端點）、`0001_core.sql`、合成 seed、RLS A/B 測試 | §19–20 其餘端點；Neon adapter BLOCKED |
| SR-004 threat model / secrets / CI 安全 | PARTIAL | `docs/threat-model.md`、CSP、`.gitignore`、`scripts/scan-secrets.mjs`、gitleaks、`pnpm audit` | Vault |
| SR-005 設計 token / Header / Hero / Tools | PASS（本機） | `globals.css` tokens、首頁全區塊、360–1440 響應式、手機底部導覽 | axe 自動化（QA-11） |
| SR-006 CMS / Site Builder 契約 | PARTIAL | Content 模組：文章與版本（RLS）、狀態機 draft→review→approved→scheduled→published→archived、核准綁定內容雜湊、排程 worker、官方推薦獨立審核；/journal 前台與 /admin/content 後台 | Site Builder / Page Builder（P3）；排程 worker 尚未接上 Cron（目前為可呼叫函式） |
| SR-007 聯盟授權矩陣 | PARTIAL | mock-network adapter + CSV v1 parser；`affiliate_programs.capabilities` 欄位 | 蝦皮 / Amazon 等官方條款矩陣：BLOCKED（需人工查核官方政策） |
| SR-008 CI / 驗收矩陣 / PR 範本 | PARTIAL | `.github/workflows/ci.yml`、PR 範本 | 分支保護、環境隔離（需 GitHub repo） |
| SR-009 研究來源矩陣 | PARTIAL | `modules/market-radar`、migration 0008、`tests/market-radar.test.ts`、`/admin/radar` | 問卷／訪談草稿；外部來源授權待法務（競品矩陣、商機、實驗登記已完成） |

## 第一個 vertical slice — PASS（本機、合成資料）

匿名首頁 → 商品 → 聯盟點擊（`/go`）→ 合成報表匯入 → Admin 成效。自動化：`tests/vertical-slice.test.ts`；手動：瀏覽器走完一次，重匯不重複、報表 #2 狀態更新正確。

## Content（P1）— PASS（本機、合成資料）

AC-04 / QA-03 對應：`tests/content.test.ts`（16 項）— 草稿不公開、跨租戶不可讀寫、核准後修改需重審、版本衝突 409、停權後停止公開與排程、發布 ≠ 官方推薦、創作者文章保留原作者聯盟連結（頁面層驗證）。

## 下一批建議

1. Neon adapter + `app_definer` 角色（解除 SR-003 BLOCKED）。
2. 排程 worker 接上 Cron（Vercel Cron／Cloudflare Cron）；Content 的 sitemap 與 hreflang（QA-12）。
3. Playwright + axe（QA-11）、E2E 覆蓋 vertical slice。
4. T02 預算、T03 PC Builder（`compatibility_rules` 已有表）。
