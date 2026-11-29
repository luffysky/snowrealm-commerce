# SnowRealm Commerce — TODO

依 SPEC V1.1 §30 路線圖整理。每輪工作結束更新；`[x]` 已完成並驗證、`[ ]` 未完成、`[~]` 部分完成、`[!]` BLOCKED（需外部授權或 Owner 決定）。

最後更新：2026-11-29（第 25 輪）

交接與下一步建議順序：`docs/HANDOFF.md`；工作規則：`CLAUDE.md`。

## P0 基礎
- [x] Monorepo、模組化單體、ADR-001、README（SR-001）
- [x] 16 個模組 manifest 與依賴驗證
- [x] Postgres schema + RLS 租戶隔離 + 合成 seed（SR-003）
- [x] OpenAPI 初稿 + 路由／契約雙向測試（第 14 輪修復檔案損壞：重複段落與被截斷的欄位，並加防呆測試）
- [x] Threat model 初稿、CSP、安全標頭（SR-004）
- [x] CI workflow、PR 範本（SR-008）
- [x] 推送到 GitHub `luffysky/snowrealm-commerce`
- [x] GitHub Actions CI 實際通過（check + e2e，dfe1dfb）
- [x] 修正：CI build 偶發失敗（build 時多個處理程序共用 PGlite 資料夾，改為各自用記憶體資料庫）
- [!] Neon 正式資料庫 adapter + `app_definer` 角色（Owner：後端 DB 稍後做）
- [!] SnowRealm Identity OIDC 正式登入（SR-002，需盤點既有 Identity）
- [~] SR-002 盤點：Insight／AI島 部落格已完成（`docs/blog-reference-insight-ai-island.md`）；Identity、Games 未盤點
- [x] Vault 介面（`@sr/vault`）：`vault://t/<租戶>/<類型>/<id>` 參照解析、本機 AES-256-GCM（每次新 nonce、AAD 綁參照與金鑰版本、金鑰輪替＋重新加密、撤銷）、讀取需用途並比對租戶、`SecretValue` 一律顯示 `[redacted]`；聯盟帳號憑證改走 Vault（DB CHECK 要求參照屬於同一租戶）；正式環境沒設定 adapter 一律拒絕
- [!] 正式 Vault adapter（KMS／託管 Vault，需選定供應商與帳號）
- [x] Vault 存取紀錄寫入稽核表（`vaultAuditRecorder`；只記參照、用途與結果，不記內容；app 端統一由 `lib/vault.ts` 開啟）
- [x] Vault 金鑰到期提醒：記錄每個金鑰版本第一次使用的時間，超過 180 天在資料保存後台提示輪替（輪替與 `rekey` 仍為手動）
- [x] Secret scanning / SCA 加入 CI（`pnpm scan:secrets` 掃目前檔案、gitleaks 掃完整歷史、`pnpm audit` 高風險以上即失敗）
- [x] CI 的 gitleaks 歷史掃描實際通過（ee30cfa：check、e2e、secrets-history 全綠）
- [x] Outbox dispatcher（SPEC §21）：至少一次投遞、指數退避重試（30 秒起加倍、上限 6 小時、含抖動）、8 次失敗移入失敗佇列（DLQ）、人工重送（驗證版本、舊版本需另外確認、寫入稽核）、每個訂閱者 inbox 去重、同一對象依版本順序；Cron `/api/cron/dispatch-outbox`（每 5 分鐘，需 `CRON_SECRET`）、後台 `/admin/outbox`
- [x] 第一個事件訂閱者：站內通知（品牌站審核結果、平台暫停／解除、排程發布成功或取消 → 該工作空間的通知；同一事件只通知一次；只寫摘要、不複製原因文字；後台未讀數與 `/admin/notifications`；已讀通知 90 天後清除）
- [x] 更多事件與通知：文章核准／退回、依排程發布（手動發布不通知）、官方推薦結果（通知原作者，不含審核備註）、學院新課程與新章節（通知所有創作者工作空間）；outbox 後台顯示每個事件的訂閱者；後台操作後立即派送
- [x] 失敗佇列告警：官方後台首頁在有失敗事件時顯示提醒並連到事件投遞
- [x] 資料保存期限與每日清理（SPEC §19）：6 類資料各有天數與上下限（分析原始事件 90、一般稽核 180、已送出事件 30、孤兒去重紀錄 30、過期預覽連結 7、已拒絕留言 90）；原始事件刪除前彙總成每日計數（不含 session 代號），成效報表點擊數不變；刪除帳本、同意紀錄、隱私請求、等待中／失敗事件、隱私與治理稽核永不清理；Cron `/api/cron/retention`、後台 `/admin/retention`（調整天數、立即清理需輸入 RUN）；每次執行存紀錄並寫稽核
- [ ] 失敗佇列對外告警（寄信或通訊軟體，需通知服務）

## P1 Discover・Catalog・Affiliate・Content
- [x] 第一條 vertical slice：首頁 → 商品 → 聯盟點擊 → 合成報表匯入 → Admin 成效
- [x] 商品搜尋（分類／品牌／價格篩選、排序、分頁）
- [x] 商品頁：跨平台比價、總成本試算（未知費用不當 0）、配送資訊
- [x] T01 規格比較、比較清單、願望清單（訪客本機）
- [x] T06 本站點擊排行（方法公開，非銷量）
- [x] 首頁改版（依參考圖）、輪播、跑馬燈、手機版
- [x] 首頁橫幅輪播（4 組標題＋按鈕；圖片放 `public/banners/hero-1~4.webp`）
- [x] 首頁橫幅照片（4 張轉成 webp，`public/banners/hero-1~4.webp`）
- [x] Favicon、Apple touch icon、PWA manifest、離線頁、Service Worker（開發環境為自我移除）
- [x] 版面互相遮擋檢查（375／1024／1300／1536／1600px，主要頁面皆無遮擋）
- [x] 修正：開發環境整頁每 2–3 秒自動重新整理
- [x] Content 模組：文章狀態機、核准綁定內容、排程函式、官方推薦獨立審核
- [x] 選購指南前台 `/journal`、文章頁、內容後台 `/admin/content`
- [x] 排程發布接上 Cron（`/api/cron/publish-scheduled` + `vercel.json`，需設定 `CRON_SECRET`）
- [x] SEO：sitemap、robots、canonical、hreflang、Product／Breadcrumb／FAQPage／Article 結構化資料（QA-12）
- [x] GEO：重點摘要與附來源事實（頁面可見）、`/llms.txt`
- [x] AEO：常見問答（頁面可見 + FAQPage）
- [x] SEO／GEO／AEO 編輯後台 `/admin/seo`：草稿 → 發布、檢查清單與分數、搜尋結果與 AI 答案預覽
- [x] AI 輔助生成：規則式草稿（離線）＋ Vercel AI Gateway（設定金鑰後）、數字查核、每月額度
- [!] AI Gateway 實際串接：需要 `AI_GATEWAY_API_KEY` 與 `AI_SEO_MODEL`（目前以模擬端點測試）
- [ ] 正式上線開啟收錄（`SITE_INDEXABLE=1`，需真實商品資料）
- [x] Market Radar 基礎（SR-009）：12 個來源的授權矩陣（用途逐項核准、未核准一律不可用）、觀測資料（需網址／期間／單位／口徑，驗證才算數）、購物節日曆 `/calendar`＋`/v1/calendar`、後台 `/admin/radar`
- [x] Market Radar 商機看板：引用已驗證＋已授權證據才能核准、核准綁版本（修改即回草稿）、透明優先分數、核准只發事件不自動執行
- [x] Market Radar 實驗事前登記（QA-15）：假設／受眾／期間／單一主要指標／最低樣本／停止規則／預算；登記後計畫鎖定（DB trigger）；未到期或樣本不足不能宣布勝出；結果需不確定區間、負面結果保留；受眾不得含未成年或敏感族群
- [x] 競品矩陣：SPEC 9 個候選、只記公開資訊與觀察日期；差異化未實測前一律標示「假設」
- [x] 問卷／訪談範本與匿名彙整（SR-009）：消費者問卷＋創作者訪談大綱範本、成年＋同意、文字自動去個資、一人一份、撤回代碼、k 匿名報表（少於 5 人不顯示）、需求與付費意願分開；公開問卷 `/research/<代稱>`、撤回 `/research/withdraw`
- [!] 外部研究來源授權（Google Trends、Search Console 等目前為「審核中／未確認」，需法務確認）
- [ ] 節日日期對照官方公告逐一確認（目前全部為「候選」）
- [!] 真實聯盟平台授權矩陣（蝦皮／Amazon 等官方條款，SR-007）
- [x] 基礎 AI 購物顧問（T04，規則式）`/tools/advisor`：一句話解析預算（「3萬以內」「2-3萬」「6萬左右」「3萬5」）、類別與用途→可核對的規格條件；最多 5 個、每個商品一筆；附理由、價格與規格來源（含日期）；缺規格標「無法確認」、未知費用不當 0、不依佣金排序；說不清楚時反問而不猜；輸入文字不保存
- [!] AI 購物顧問接模型（需 AI Gateway 金鑰）＋每月額度與成本上限

## P2 買家中心・八大工具完整版
- [x] T02 預算計算（`/tools/budget`：省錢／平衡／預算內進階，已知總成本、超額與未知費用明示）
- [x] T03 PC Builder（`/tools/pc-builder`：11 條版本化規則，缺規格標「無法確認」、電源餘裕、總成本）
- [x] T05 送禮推薦（`/tools/gifts`：場合、興趣、預算，不收個資，附推薦理由）
- [x] T07 優惠探索（`/deals`：有來源與期限、過期自動下架、折價碼、即將開始）
- [x] T08 願望清單分享連結（只含商品代號）、匯出 CSV／JSON、分享頁一鍵加入
- [!] T08 登入後跨裝置同步（需 Identity）
- [x] 買家中心 `/me`：本機清單管理（免登入）、通知與偏好（預設全關、只追加紀錄）、隱私請求（查詢／下載立即完成、更正、刪除需重新驗證）
- [x] 隱私請求後台 `/admin/privacy`：依期限排序、逾期標示、延長一次（附原因）、拒絕需原因、刪除需輸入編號確認、全部稽核
- [x] 刪除＝去識別化＋刪除帳本（只存 ID）；備份還原後重新套用刪除（SEC-06 演練有測試）
- [!] 正式重新驗證（OIDC prompt=login）需要 Identity；正式環境目前刪除請求會直接擋下
- [ ] 裝置與登入紀錄、跨裝置同步（需 Identity）
- [x] 全新／整新／二手比較（商品頁）：整新、二手、福利品報價另存一表，永遠不算「最低價」、不進其他工具；顯示等級、整新方、與全新價差、保固（未提供標「未知」，不當作沒保固）
- [x] 耐用與維修證據：原廠保固、可維修性評分、零件供應年限、電池更換；每項附來源與日期，未驗證不顯示，缺的標「未提供」；配送區塊的保固改用原廠保固資料
- [x] 評論摘要框架＋`GET /v1/products/{id}/review-summary`：只存統計（樣本、評分、面向次數）不存評論內容；需授權來源＋已驗證＋至少 30 則＋市場旗標開啟，否則說明原因；面向少於 10 次提及不顯示；撤銷授權或來源過期立即下架
- [!] 開啟評論摘要：台灣市場 `reviews_summary` 旗標目前關閉，需真實評論來源授權後由 Owner 決定開啟

## 部落格強化（參考 Insight／AI島）
- [x] 文章目錄、閱讀時間、閱讀進度（由區塊產生，桌面側欄＋手機內嵌）
- [x] 系列文章與上下篇導覽（後台可建立系列、指定文章順序；只列已發布篇）
- [x] 中文全文搜尋（search_text 欄位＋ILIKE，標題＞摘要＞內文排序並顯示摘錄；正式 DB 再評估 pg_trgm）
- [x] Callout 區塊（info／warn／success）、`###` 次標題
- [ ] 作者身分（本人／官方／編輯部，需 Identity）
- [x] 草稿預覽連結（隨機 32 bytes、只存 sha256、48 小時過期、可撤銷、noindex、稽核）
- [x] RSS `/journal/feed.xml`
- [ ] 電子報訂閱（需寄信服務）
- [x] 留言（預設待審核、審核後台 `/admin/content/comments`、稽核紀錄、限流、不存 Email／IP）

## P3 Creators・Page Builder・Academy
- [x] 創作者品牌站 `/c/<slug>`（第一版）：草稿→發布快照（讀者只看到已發布版本）、精選推薦（創作者標記的已審核／精選項目，購買按鈕只用創作者自己的聯盟連結，沒連結就誠實顯示）、創作者已發布文章、合作揭露、固定主題色、純文字（移除 HTML／網址／控制字元）；創作者後台 `/admin/site`；平台可暫停（DB trigger 擋創作者自行解除）；`GET /v1/sites/{slug}`；首頁創作者卡片連到品牌站；sitemap
- [x] 平台站點治理後台 `/admin/sites`：列出所有品牌站、暫停（必填原因＋輸入代稱確認，創作者看得到原因）、解除暫停、稽核；權限 `site:moderate`
- [x] 站點審核（SPEC：draft → verified → published）：第一次公開前送審，官方在 `/admin/sites` 核准或退回（退回需原因、創作者看得到）；核准綁定送審內容的雜湊，送審後或核准後改過內容都要重送；之後的更新照常發布；DB trigger 擋創作者自行核准或未驗證就公開；既有已公開站點視為已驗證
- [!] 自訂網域：Owner 會在 Vercel 自行設定（第 19 輪 Owner 指示先不做）
- [x] Page Builder 第一步：品牌站首頁改成區塊（精選、文章、關於、單一商品），zod 驗證、不收 HTML／腳本、最多 12 個；上移／下移／移除／新增；草稿預覽 `/admin/site/preview`；每次發布存版本，可把舊版還原到草稿再發布
- [x] 預覽切換手機／桌面（手機為 390px 同源 iframe，只有預覽框路徑允許被本站嵌入）
- [x] 品牌站排程發布：綁定排程當下的草稿雜湊，排程後改內容、站點被暫停或不能發布時，時間到會取消並告知原因；接上既有排程 Cron
- [x] 拖曳排序：品牌站首頁區塊與學院章節可用滑鼠／觸控拖曳、鍵盤（↑↓／Home／End）調整並宣讀位置；未儲存時其他按鈕暫停；伺服器只接受原有項目的重新排列（品牌站另比對草稿雜湊）；沒有 JavaScript 時沿用上移／下移按鈕
- [ ] Page Builder 後續：各市場獨立配置（目前只有台灣市場開放）
- [x] Academy 教學第一步：`/academy`（課程）→ 課程頁 → 章節頁（上一課／下一課）；章節就是走審核流程的文章（`channel = academy`，不會出現在選購指南、搜尋、RSS、sitemap 的文章區）；草稿章節不公開；課程至少一個已發布章節才能公開；只有官方工作空間能管理課程（DB 公開規則也只認官方）；創作者在 `/admin/academy` 自己標記讀完（只記本人、本工作空間，不追蹤讀者）；`GET /v1/academy/courses`；合成課程「創作者入門」3 課＋1 課草稿
- [x] 學院小測驗與完成證明：章節可附 1–3 題單選題（`quiz` 內容區塊，答案隨內容一起審核；撰寫語法 `?? 題目 | 選項 | *正解`）；公開頁、API、預覽連結都不含答案與說明；作答在伺服器批改、只存本人最新結果，答錯不給答案、可重答；讀完全部章節＋通過所有測驗自動取得完成證明（只有本人看得到，可選擇在品牌站顯示課程名稱）
- [ ] Academy 後續：各市場版本、影片章節（需授權影音）

## P4–P9（後續階段）
- [ ] Studio 社群排程與影音（P4）
- [ ] AI Agent、Skills、Workflow（P5）
- [ ] Billing 訂閱與加購（P6）
- [ ] 全球市場在地化（P7）
- [ ] 一件代發、物流、OMS、RMA（P8）
- [ ] 自有品牌、企業 SaaS（P9）

## 品質
- [x] 單元與整合測試（317 項）
- [x] 手機 375px／桌面 1440px 無橫向捲動
- [x] Playwright E2E + axe 無障礙檢查（QA-11）：14 個公開頁面＋買家中心、Market Radar、隱私後台 × 桌面／手機（112 項，含拖曳排序、含學院測驗、含站內通知、含預覽切換與排程發布、含創作者學院、站點審核流程、含事件投遞後台、AI 購物顧問、商品頁證據區、創作者品牌站、Page Builder 與站點治理、資料保存後台），WCAG 2.1 AA 無嚴重問題；CI 已加 e2e job
- [x] 負載與 CWV 量測（`scripts/perf.mjs`、`docs/perf.md`）：所有頁面 LCP／CLS 達標；首頁手機 LCP 9.3 s → 2.3 s、HTML 947 → 237 KB、吞吐量 49 → 61 req/s
- [x] 手機 TBT：找到主因是版面計算（字型 fallback），不是 JS；內文改通用字型＋首屏以下延後排版，達標頁面 1／8 → 6／8
- [ ] `/journal`、文章頁手機 TBT 245／332 ms：剩下的是標題襯線字＋粗體的字型成本；上線後先看 field INP 再決定是否改設計
