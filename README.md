# SnowRealm Commerce

> Discover. Create. Grow. 探索好物，創造價值，成就事業。

依 **SPEC V1.1（2026-11-28）** 建立的模組化單體。本版交付 P0 基礎與第一個 vertical slice：
**匿名首頁 → 商品 → 聯盟點擊 → 合成報表匯入 → Admin 成效**。全部為合成資料。

## 快速開始

需要 Node ≥ 22、pnpm 9。

```bash
pnpm install
pnpm test          # 182 個測試：RLS 租戶隔離、vertical slice、搜尋、內容流程、部落格、留言、SEO、PC 相容性、預算、優惠、送禮、願望清單、Market Radar、隱私請求、契約
pnpm dev           # http://localhost:3100
pnpm scan:secrets  # 掃描已追蹤檔案中的金鑰與憑證
node scripts/perf.mjs http://localhost:3200   # 對正式版 build 量 Core Web Vitals 與負載（見 docs/perf.md）
PW_CHANNEL=chrome pnpm e2e   # Playwright E2E + axe（桌面＋手機）；用本機 Chrome，或先 pnpm exec playwright install chromium
```

開發資料庫是內嵌的 PGlite（真 Postgres），首次啟動自動 migrate + 合成 seed，存在系統暫存資料夾 `<temp>/snowrealm-commerce-dev/pglite`（必須在專案資料夾外，否則開發伺服器的檔案監看會不停重新整理頁面）。刪掉該資料夾即重置。

- 首頁 `/`、搜尋 `/search`、商品 `/products/{id}`、比較 `/compare`、願望清單 `/wishlist`、選購指南 `/journal`
- 買家中心 `/me`：本機清單、通知偏好、查詢／下載／更正／刪除我的資料（開發用買家：`/dev/login?as=buyer`）；隱私請求後台 `/admin/privacy`
- 購物節日曆 `/calendar`（API：`/v1/calendar`）；Market Radar 後台 `/admin/radar`：來源授權矩陣、觀測資料、商機看板、實驗事前登記、問卷與訪談、競品矩陣、節日確認；匿名問卷 `/research/shopping-habits-2026`
- 工具：預算計算 `/tools/budget`、PC 配備搭配器 `/tools/pc-builder`、送禮推薦 `/tools/gifts`、AI 購物顧問 `/tools/advisor`（規則式）、商品頁的全新／整新／二手比較與耐用證據、創作者品牌站 `/c/creator-b`（後台 `/admin/site`）、優惠探索 `/deals`
- 首頁橫幅圖片：放在 `apps/discover/public/banners/hero-1.webp` ～ `hero-4.webp`（沒有檔案時自動用插畫背景）
- 選購指南：文章搜尋 `/journal?q=`、RSS `/journal/feed.xml`、目錄／閱讀進度／系列文章、讀者留言（審核後公開）
- 願望清單 `/wishlist`：分享連結 `/wishlist/shared?l=…`、匯出 CSV／JSON
- 內容後台 `/admin/content`：撰寫、送審、核准、排程、發布、封存；官方推薦審核；系列文章；草稿預覽連結（48 小時、可撤銷）；留言審核 `/admin/content/comments`
- SEO 後台 `/admin/seo`：每個頁面的 SEO／GEO／AEO 欄位、AI 輔助草稿、檢查清單、發布
- `/sitemap.xml`、`/robots.txt`、`/llms.txt`；排程發布 `/api/cron/publish-scheduled`、事件派送 `/api/cron/dispatch-outbox`（都需 `CRON_SECRET`）；事件投遞後台 `/admin/outbox`
- Admin `/admin`：開發用合成登入（官方營運 / 創作者 B / 買家），可匯入合成報表 #1、#2
- API：`/v1/health`、`/v1/markets`、`/v1/products`、`/v1/tools/compare`、`/v1/tools/total-cost`、`/v1/events/click`、`/v1/affiliate/imports`、`/v1/analytics/affiliate`

## 結構

```text
apps/discover          Next.js 16：Discover 前台、/v1 API、/go 外連、Admin
packages/contracts     money（minor units）、problem details、zod schemas、事件、openapi.yaml
packages/db            migrations（含 RLS）、tenant context、合成 seed、PGlite client
modules/core           模組 manifest 與依賴驗證（16 個 SPEC 模組）
modules/catalog        市場、商品、報價、公開連結、點擊排行
modules/tools          T01 規格比較、商品總成本、八大工具註冊
modules/affiliate      點擊紀錄、報表解析與匯入（去重、退佣、unknown 歸因）
modules/analytics      聯盟成效（點擊／轉換／佣金分開、按幣別）
modules/market-radar   研究來源授權矩陣、市場觀測、購物節日曆（SR-009）
modules/privacy        同意紀錄、隱私請求與期限、刪除帳本（SEC-06）
docs/                  ADR-001、threat model、BACKLOG（SR-001～009 狀態）
tests/                 跨模組整合測試
```

## 本版落實的 SPEC 原則

- **租戶隔離靠資料庫**：RLS FORCE + 複合 FK + 無 BYPASSRLS 的執行期角色（AC-02）。
- **不代收佣金、不偷換聯盟 ID**：外連一律使用連結擁有者的原始 URL（D02、§05）。
- **未知就是未知**：規格無來源顯示未知；運費／稅費無來源不當成零，schema 層禁止（QA-14）。
- **點擊與報表分離**、重匯不重複、退佣以反向分錄沖回、無法匹配歸 unknown（AC-05）。
- **未核准市場 fail closed**：CN/US 審核中、JP 未開放，商業 API 回 422（D04、QA-09）。
- **排行標示方法**：「本站點擊」不冒充全市場銷量（T06）。

## 尚未完成（詳見 `docs/BACKLOG.md`）

Neon 正式資料庫（BLOCKED）、Identity OIDC（BLOCKED）、Vault、Content/Sites/Studio/AI/Billing/Market Radar 模組（planned）、真實聯盟平台授權（BLOCKED，需官方條款查核）。
