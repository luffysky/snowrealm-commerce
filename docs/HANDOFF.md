# SnowRealm Commerce 交接說明

更新：2026-11-29（第 18 輪）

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
  - 272 個單元／整合測試；88 個 Playwright E2E＋axe 無障礙檢查（桌面＋手機）。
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

## 建議接下來的順序（不需要外部授權，可以直接做）

**下一輪（第 19 輪）：品牌站審核與自訂網域驗證（P3）。** SPEC 的站點流程 draft → verified → published：創作者第一次公開前要經官方審核（核准綁定送審的版本，內容改了要重送）；之後的更新照常發布、官方仍可暫停。自訂網域先做驗證框架：產生 TXT 驗證碼、檢查 DNS 所有權（DNS 查詢可替換，測試用假資料）、防網域接管（已被其他站點使用或驗證過期就拒絕），正式上線要有真實網域與 DNS 才能啟用。

1. ~~Outbox dispatcher（P0）~~ **第 12 輪完成。**
   - 程式在 `modules/core/src/outbox.ts`；訂閱者清單在 `apps/discover/src/lib/outbox.ts`（目前是空的）。
   - 還沒有任何模組訂閱事件，所以事件派送後會直接標為已送出。之後 Studio 等模組要訂閱時，把 consumer 加進清單，舊事件可以從 `/admin/outbox` 重送。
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
   - 還沒做：站點「已驗證」狀態、拖曳排序、自訂網域。
6. **選購指南與文章頁的手機 TBT（245／332 ms）**
   - 剩下的成本來自標題襯線字＋粗體。
   - 要改字型會動到設計，**需要 Owner 同意**；建議先看上線後的真實 INP 再決定。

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
