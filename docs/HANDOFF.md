# SnowRealm Commerce 交接說明

更新：2026-11-29（第 25 輪）

- **GitHub：** https://github.com/luffysky/snowrealm-commerce（`main`）
- **本機路徑：** `D:\SnowRealmRebirth\snowrealm-commerce`
- **產品規格：** `SnowRealm_Commerce_SPEC_V1.1_zh-TW.md`
  - 不在 repo 裡。交接壓縮檔有附在 `spec/` 底下；原檔在 Owner 的電腦。
- **完整進度：** `docs/TODO.md`
- **工作規則與注意事項：** `CLAUDE.md`

## 目前狀態

- **完成到哪裡：**
  - P0 基礎、P1（Discover、Catalog、Affiliate、Content、SEO、Market Radar 基礎與研究流程）大致完成。
  - P2 已完成：八大工具中的 T01、T02、T03、T05、T06、T07、T08（分享／匯出），以及買家中心與隱私請求。
- **測試與 CI：**
  - 317 個單元／整合測試；112 個 Playwright E2E＋axe 無障礙檢查（桌面＋手機）。
  - GitHub Actions 三個工作都綠燈：check、e2e、secrets-history。
- **效能：**
  - 所有頁面 LCP、CLS 都達標；手機 TBT 8 頁中 6 頁達標。
  - 詳見 `docs/perf.md`。
- **資料：** 全部是合成資料，沒有任何真實金流、真實個資或爬取。

## 每一輪做了什麼

| 輪 | 內容 |
|---|---|
| 1–2 | Monorepo、RLS 多租戶、vertical slice（首頁 → 商品 → 聯盟點擊 → 報表匯入 → 成效）、依參考圖改版 |
| 3 | 內容工作流（草稿 → 審核 → 核准綁雜湊 → 排程 → 發布）、SEO／GEO／AEO 編輯與 AI 輔助、PC Builder、預算計算 |
| 4 | 送禮推薦、優惠探索、首頁輪播、Favicon／PWA、RWD、修正開發環境不斷自動重整 |
| 5 | 部落格：目錄、閱讀進度、系列文章、中文搜尋、提示框、預覽連結、RSS |
| 6 | 留言審核、願望清單分享／匯出、Playwright＋axe、CI e2e |
| 7 | Market Radar 基礎（來源授權矩陣、觀測、購物節日曆）、金鑰掃描、首頁橫幅照片 |
| 8 | 買家中心 `/me`、同意紀錄、隱私請求（查詢／下載／更正／刪除）、刪除帳本與備份還原演練 |
| 9 | 商機看板、實驗事前登記、競品矩陣 |
| 10 | 匿名問卷與訪談（k 匿名報表、撤回代碼）、效能量測與第一輪優化 |
| 11 | 手機 TBT：找到主因是字型造成的排版成本；改用系統字型並延後排版首屏以下內容 |
| 12 | Outbox dispatcher：重試＋指數退避、失敗佇列（DLQ）、人工重送、inbox 去重；Cron 端點與後台 `/admin/outbox` |
| 13 | Vault 介面：`@sr/vault`（`vault://` 參照、本機 AES-256-GCM、金鑰輪替、撤銷、`SecretValue` 防外洩）；聯盟帳號憑證改走 Vault |
| 14 | 基礎 AI 購物顧問（T04，規則式）`/tools/advisor`；修復損壞的 `openapi.yaml`（重複段落、被截斷的欄位）並加防呆測試 |
| 15 | 商品頁證據區：全新／整新／二手比較、耐用與維修證據、評論摘要框架（授權＋樣本門檻＋市場旗標，台灣預設關閉）與 API |
| 16 | 創作者品牌站 `/c/<slug>`（`@sr/sites`）：草稿／發布快照、創作者自己的聯盟連結、合作揭露、純文字、平台暫停；創作者後台 `/admin/site` |
| 17 | 品牌站治理後台 `/admin/sites`（暫停／恢復）；Page Builder 第一步：區塊版面、草稿預覽、發布版本與還原 |
| 18 | 資料保存期限與每日清理（原始事件先彙總）、後台 `/admin/retention`；失敗佇列告警；Vault 存取寫入稽核 |
| 19 | 品牌站審核（送審 → 官方核准／退回 → 第一次公開；核准綁內容雜湊）；確認 Vercel 正式部署正常、無執行期錯誤 |
| 20 | 創作者學院（`@sr/academy`）：課程／章節（章節是走審核流程的文章）、官方管理、創作者自己的學習進度 |
| 21 | 品牌站預覽手機／桌面切換、排程發布（綁草稿雜湊）、Vault 金鑰到期提醒 |
| 22 | 站內通知（outbox 第一個訂閱者）：品牌站審核／暫停／排程事件 → 工作空間通知、未讀數、標為已讀；已讀通知納入保存期限 |
| 23 | 內容流程、官方推薦、學院更新的事件與通知；outbox 後台顯示訂閱者；後台操作後立即派送 |
| 24 | 學院小測驗（答案隨內容審核、伺服器批改、公開頁不含答案）與完成證明（本人可見、可選擇在品牌站顯示） |
| 25 | Page Builder 拖曳排序（滑鼠／觸控／鍵盤，伺服器只接受重新排列，沒有 JS 仍可用按鈕）：品牌站區塊與學院章節 |
| 26 | Studio 第一步（`@sr/social`）：已發布文章 → 各渠道貼文草稿 → 核准（綁內容雜湊）→ 台北時間排程 → 模擬渠道發布；429 依 Retry-After 重試、401 停止並要求重新授權、結果不明先查詢、重試不重複貼文；完成通知 |
| 27 | Studio 第二步：發布行事曆（週／月、台北時間）、文章改版後到點暫停並要求重新核准（通知工作空間）、失敗渠道單獨重試（同一個冪等鍵、不重複貼文）、模擬帳號憑證存在 Vault（撤銷即銷毀、找不到憑證就停止並要求重新授權） |
| 28 | Copy Studio 第一階段（`@sr/copy`）：文案草稿與版本（比較、還原）、品牌語氣與私人知識庫、AI 輔助（規則式免費／AI Gateway 扣點，與 SEO 共用點數）、12 平台格式轉換、內容審查（擋下無來源價格、實測與療效宣稱、禁用詞、缺揭露）、方案權益資料化；學院章節頁改版、選單「部落格」、自動隱藏捲軸、修正徽章對比；部落格文章頁改版、深色／淺色模式 |
| 29 | Product Radar PR-001～PR-004A（`@sr/product-radar`）：平台清單與逐項能力授權（真實平台全部停用、資格未知）、模擬平台、探索搜尋（Idempotency-Key、部分完成附原因、未知不當 0）、手動 CSV 匯入（預覽／回滾／防公式注入）、六筆選品候選、`/api/v1/product-radar/*`；手機漢堡選單與全站 RWD 修正 |
| 30 | Product Radar PR-007＋候選清單：商機評分（六項權重、coverage 未達 60% 只列研究候選、需求與競爭附證據手填、佣金未驗證不估）、規則式一句話查詢、預算篩選、候選清單（批次加入、標籤、備註、依分數排序）、交給 Copy Studio（合成資料草稿被擋） |
| 31 | Neon adapter（`pg` 連線池、opt-in `DATABASE_DRIVER=neon`、advisory lock 下 migration＋種子、開機檢查 BYPASSRLS／SET ROLE、`pnpm db:check`、透過真實連線協定測試）；Studio 可用 Copy Studio 已核准文案建立貼文（綁核准版本、改過就暫停） |
| 32 | Neon 上線（Preview 驗證後開 Production；`next build` 用記憶體資料庫預渲染；`sslmode` 明確為 verify-full）；Product Radar 商品詳情（總成本、佣金證據與有效期、不確定清單、各平台報價）、多筆比較（只在完整已知時標最低總成本）、官方平台管理後台（能力、政策版本、緊急停用，全程稽核）；migration 0031 |
| 33 | Product Radar PR-008：平台請求額度（`pr_take_quota()`，每小時＋24 小時，互動與定時共用）、定時搜尋（每天／每週、固定時段 Idempotency-Key、錯過時段不補跑、額度滿與每日次數滿不算失敗、失敗退避、連續 5 次自動暫停並通知）、Cron 每 15 分鐘、價格過期標「待更新」；PR-UI-05 定時搜尋頁、PR-UI-11 官方營運總覽（只顯示計數）；migration 0032 |
| 34 | Product Radar PR-010：外部連結只收公開 https（擋內網／IP／metadata／帳密／非 443，伺服器從不抓取）、CSV 匯入擋換行與控制字元＋新增安全匯出、AI 提示資料跳脫＋內容審查擋「對 AI 的指令」、逐平台上線審批（10 項，全部通過才能啟用）；migration 0033 |
| 35 | Product Radar PR-009：成交報表匯入（預覽、整份正確才寫入、訂單項目去重、狀態變更可回滾、調整紀錄、佣金未知不當 0、只對到存在的商品與文案）、匯率快照（本人記錄來源與時間，缺匯率就未知）、成效報表（各幣別、換算、依商品／文案，小樣本不顯示）；migration 0034 |

## 建議接下來的順序（不需要外部授權，可以直接做）

**下一輪：完成第 38A 輪管理路由驗收後，將 Email OTP 分支同步最新 main 並完成正式登入與權限。**

第 38A 輪：管理入口由 server-only ADMIN_ROUTER 設定。Proxy 將有效入口的子路徑轉到既有內部頁，正式直接存取 /admin 拒絕；所有管理導覽與跳轉使用 adminPath/adminRoot，舊通知資料以內部路徑保存並於呈現時轉換。公開學院不顯示管理入口。預覽框 CSP 保留，管理路徑 noindex/no-store。開發無 ENV 時維持 /admin。路由不是身分驗證，既有正式登入閘門保持關閉。尚待 CI／部署驗收。

第 37 輪：靈感收藏 Migration 0035、租戶 RLS、收藏／移除／轉草稿、UI、單元與 E2E 測試已提交，待 CI 與正式部署。第 36 輪 main 728a0c9 CI 全綠、Vercel READY。

第 36 輪：Copy Studio SEO 檢查及文案 ID 成效已實作，PR #1 功能提交 CI 通過；版本與點擊歸因未完成。正式部署須確認合併 SHA 的 READY 狀態。

- ~~第 35 輪：Product Radar 成效匯入（PR-009）~~ **完成**：`/admin/product-radar/performance`、`conversions.ts`（pr-conv-v1 匯入、狀態變更紀錄與回滾、調整紀錄、匯率快照、成效報表）、migration 0034。

- ~~第 34 輪：Product Radar 資安與上線審批（PR-010）~~ **完成**：`security.ts`（公開 https 檢查、CSV 跳脫、外部文字壓成一行）、CSV 匯出、AI 提示資料跳脫與內容審查「疑似對 AI 的指令」、`launch.ts` 逐平台上線審批（migration 0033）、威脅模型新增四列。

- ~~第 33 輪：Product Radar 定時搜尋與營運~~ **完成**：`pr_take_quota()` 平台限流、`/admin/product-radar/schedules`、`/admin/product-radar/ops`、Cron `/api/cron/product-radar`（每 15 分鐘）、連續失敗自動暫停並通知，migration 0032。

- ~~第 32 輪：Neon 上線＋Product Radar 商品詳情／比較／平台管理~~ **完成**：Preview 與 Production 都改用 Neon（`next build` 仍用記憶體資料庫預渲染）；`/admin/product-radar/offers/[id]`、`/compare`、`/providers`，migration 0031。

- ~~第 31 輪：Neon adapter＋已核准文案接 Studio~~ **完成**：`packages/db/src/pg.ts`（opt-in、advisory lock、開機檢查、`pnpm db:check`）、migration 0029／0030、Studio 可用 Copy Studio 已核准的文案建立貼文（綁核准版本，改過就到點暫停）。

**Neon（已完成，留作紀錄）**：1. Vercel → 專案 snowrealm-commerce → Storage → 連結 Neon 的 SnowRealmCommerce 資料庫（會自動加入 `DATABASE_URL` 等變數，先勾 Preview）；2. 在 Preview 環境加 `DATABASE_DRIVER=neon` 並重新部署 Preview，開首頁確認；3. 沒問題再對 Production 做同樣設定。連線字串不要貼到對話或 repo。本機要測：設好 `DATABASE_URL` 後跑 `pnpm db:check`（只顯示計數）。

- ~~第 30 輪：Product Radar PR-007＋候選清單~~ **完成**：商機評分（六項權重、coverage 未達 60% 只列研究候選、需求與競爭可附證據手填）、規則式一句話查詢、預算篩選、候選清單（批次加入、標籤、備註、依分數排序）、一鍵交給 Copy Studio（合成資料的草稿不能核准）。

- ~~第 29 輪：Product Radar PR-001～PR-004A＋全站 RWD~~ **完成**：`@sr/product-radar`、`/admin/product-radar`（搜尋、平台能力矩陣、選品候選）、`/admin/product-radar/import`（CSV 預覽／匯入／回滾）、`/api/v1/product-radar/*`；手機漢堡選單、平板與手機 RWD 修正。

- ~~第 28 輪：Copy Studio 第一階段~~ **完成**：`@sr/copy`、`/admin/copy`（總覽、編輯器、版本比較、品牌與知識庫、模板與方案）；另修學院章節頁、選單「部落格」、自動隱藏捲軸。

- ~~第 27 輪：Studio 第二步~~ **完成**：發布行事曆 `/admin/studio/calendar`、文章改版後貼文暫停並需重新核准、失敗渠道單獨重試（同一個冪等鍵）、模擬憑證存在 Vault。

- ~~第 26 輪：Studio 第一步（P4 社群排程，模擬渠道）~~ **完成**：`@sr/social`、`/admin/studio`、`/api/cron/social-publish`（每 5 分鐘）。

1. ~~Outbox dispatcher（P0）~~ **第 12 輪完成。**
   - 程式在 `modules/core/src/outbox.ts`；訂閱者清單在 `apps/discover/src/lib/outbox.ts`（目前是空的）。
   - 第 22 輪加入第一個訂閱者 `notifications`（站內通知）。之後其他模組要訂閱時，把 consumer 加進清單，舊事件可以從 `/admin/outbox` 重送。
2. ~~Vault 介面（P0）~~ **第 13 輪完成。**
   - 程式在 `packages/vault`；聯盟帳號用 `attachAccountCredential`／`resolveAccountCredential`／`revokeAccount`（`@sr/affiliate`）。
   - 還沒有畫面會寫入憑證（真實聯盟平台授權是 `[!]`），所以 app 端還沒開啟 Vault；第一個用到的功能接上時，順便把存取紀錄寫進稽核表。
3. ~~基礎 AI 購物顧問（T04）~~ **第 14 輪完成（規則式）。**
   - 程式在 `modules/tools/src/advisor.ts`，頁面 `/tools/advisor`，API `POST /v1/tools/advisor`。
   - 接模型（AI Gateway）時：模型只用來「理解需求」，挑選、價格、規格仍由資料庫決定；同時做每月額度與成本上限（目前規則式成本為 0，還沒做計數）。
4. ~~翻新品／耐用性比較、評論摘要框架（P2）~~ **第 15 輪完成。**
   - 程式在 `modules/catalog/src/evidence.ts`、`apps/discover/src/components/EvidenceSection.tsx`；合成資料在 `packages/db/src/seed-evidence.ts`。
   - 台灣市場的 `reviews_summary` 旗標維持關閉：要有真實評論來源授權，由 Owner 決定才開。
5. ~~創作者品牌站（P3）~~ **第 16 輪完成（第一版）。**
   - 程式在 `modules/sites`、頁面 `apps/discover/src/app/c/[slug]`、創作者後台 `apps/discover/src/app/admin/site`。
   - 第 17 輪補上官方治理後台 `/admin/sites` 與 Page Builder 第一步（區塊、預覽、版本還原）。
   - 第 19 輪補上站點審核（送審／核准／退回）。
   - 還沒做：拖曳排序。自訂網域由 Owner 在 Vercel 設定。
6. **選購指南與文章頁的手機 TBT（245／332 ms）**
   - 剩下的成本來自標題襯線字＋粗體。
   - 要改字型會動到設計，**需要 Owner 同意**；建議先看上線後的真實 INP 再決定。

## 部署（Vercel）

- 專案 `snowrealm-commerce`（Owner 的 Vercel 付費方案），`main` 每次 push 自動部署到正式環境；第 19 輪檢查時最新部署 READY、24 小時內無執行期錯誤。
- `apps/discover/vercel.json` 的三個 Cron（排程發布每 10 分鐘、事件派送每 5 分鐘、資料清理每天）需要在 Vercel 設定 `CRON_SECRET` 才會執行，沒設定時一律回 401。
- 目前正式環境沒有 `DATABASE_URL`，每個函式實例用記憶體內的 PGlite＋合成資料（重啟就重置）；正式資料庫（Neon）仍是 `[!]`。
- 正式環境 `DEV_AUTH` 不會生效，所以 `/admin` 系列後台在正式站無法登入，要等 SnowRealm Identity OIDC。
- 自訂網域由 Owner 在 Vercel 設定。

## 需要 Owner 或外部授權（`[!]`）

- **Owner 要做或決定：**
  - 節日日期：要對照官方公告，一筆筆在 `/admin/radar` 確認（需要官方公告網址）。
- **外部資源：**
  - Neon 正式資料庫（`app_definer` 角色）。
  - SnowRealm Identity OIDC：正式登入、重新驗證、跨裝置同步、作者身分都靠它。
  - AI Gateway 金鑰：`AI_GATEWAY_API_KEY`、`AI_SEO_MODEL`。
  - 聯盟平台授權（蝦皮、Amazon 等）與研究來源授權（Google Trends 等）。
  - 寄信服務：電子報、降價通知要用。
- **正式環境要設定的變數：** `CRON_SECRET`、`COMMENT_SALT`、`RESEARCH_SALT`、`STEPUP_SECRET`（見 `.env.example`）。

## 怎麼跑

```bash
pnpm install
pnpm dev                    # http://localhost:3100，開發登入 /dev/login?as=official|creatorB|buyer
pnpm typecheck && pnpm test && pnpm build && pnpm scan:secrets
pnpm exec playwright install chromium && pnpm e2e    # 沒有本機 Chrome 時（例如雲端）
```

## 給新的 Claude Code 對話（手機或雲端）

開新對話，選 repo `luffysky/snowrealm-commerce`，第一句貼這段：

> 這是 SnowRealm Commerce。先讀 `CLAUDE.md`、`docs/HANDOFF.md`、`docs/TODO.md`。照 HANDOFF 的「建議接下來的順序」從第 1 項開始做。用繁體中文回覆；每輪更新 `docs/TODO.md` 並列出完整 TODO；改完跑 typecheck、test、build、scan:secrets（有改畫面再跑 e2e）；先在本機 commit，問我之後才 push。

## 第 38B 輪
以正式買家 Email OTP 為最小可交付範圍，後台權限不提前解鎖。Resend Production ENV 已查核存在；需 CI 通過後才啟用 AUTH_EMAIL_ENABLED。第 38A PR #3 main d9aacb3 READY。下一步：實寄、雙帳號測試、Owner 安全授權及管理後台啟用。

## 第 38C 輪
Owner 現有兩組驗證密鑰以 32-byte Base64 生成；舊格式閘門僅支援 Hex，導致登入不可用。相容 Hex/Base64/Base64URL，檢查解碼長度與兩組材料不同，不改原始 HMAC 輸入，無需輪替 ENV。38B PR #4/main CI 全綠，正式部署 bb7a0a6 READY，AUTH_EMAIL_ENABLED 已改 true；待 38C CI 與實際寄信驗證。

## 第 39 輪
38C PR #5/main CI PASS，c5c1776 Production READY；實寄未驗證。正式買家重新驗證採用既有帳號 Email OTP、獨立 Session-bound challenge，10 分鐘一次性 DB proof，刪除請求前原子消耗，不以新登入或其他帳號替代。管理員授權保持封鎖，待安全 Owner provisioning。
