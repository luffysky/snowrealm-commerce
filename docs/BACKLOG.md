# Day-0 任務狀態（SPEC §30）— 2026-11-28

只在實際測試後標 PASS；無外部授權標 BLOCKED；mock 成功不算正式串接。

| 任務 | 狀態 | 本次交付 | 剩餘 |
|---|---|---|---|
| SR-001 repo / ADR / README / manifest / monorepo | PASS（本機） | pnpm monorepo、ADR-001、README、16 模組 manifest + 驗證 | 遠端 repo `luffysky/snowrealm-commerce` 是否存在待確認；尚未 push |
| SR-002 盤點 Identity / Insight / Games | NOT STARTED | — | 需唯讀存取既有專案；未讀取任何既有 repo |
| SR-003 OpenAPI / migration / seed / RLS 測試 | PARTIAL | `openapi.yaml`（已實作端點）、`0001_core.sql`、合成 seed、RLS A/B 測試 | §19–20 其餘端點；Neon adapter BLOCKED |
| SR-004 threat model / secrets / CI 安全 | PARTIAL | `docs/threat-model.md`、CSP、`.gitignore` | Vault、secret scanning、SCA |
| SR-005 設計 token / Header / Hero / Tools | PASS（本機） | `globals.css` tokens、首頁全區塊、360–1440 響應式、手機底部導覽 | axe 自動化（QA-11） |
| SR-006 CMS / Site Builder 契約 | NOT STARTED | content/sites 模組為 planned | — |
| SR-007 聯盟授權矩陣 | PARTIAL | mock-network adapter + CSV v1 parser；`affiliate_programs.capabilities` 欄位 | 蝦皮 / Amazon 等官方條款矩陣：BLOCKED（需人工查核官方政策） |
| SR-008 CI / 驗收矩陣 / PR 範本 | PARTIAL | `.github/workflows/ci.yml`、PR 範本 | 分支保護、環境隔離（需 GitHub repo） |
| SR-009 研究來源矩陣 | NOT STARTED | market_radar 模組為 planned | — |

## 第一個 vertical slice — PASS（本機、合成資料）

匿名首頁 → 商品 → 聯盟點擊（`/go`）→ 合成報表匯入 → Admin 成效。自動化：`tests/vertical-slice.test.ts`；手動：瀏覽器走完一次，重匯不重複、報表 #2 狀態更新正確。

## 下一批建議

1. Neon adapter + `app_definer` 角色（解除 SR-003 BLOCKED）。
2. Content 模組（文章狀態機、官方推薦分離）→ 首頁「選購指南」。
3. Playwright + axe（QA-11）、E2E 覆蓋 vertical slice。
4. T02 預算、T03 PC Builder（`compatibility_rules` 已有表）。
