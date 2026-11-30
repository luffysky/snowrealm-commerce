# Threat model — P0 vertical slice (SR-004 初稿)

範圍：匿名 Discover → 商品 → `/go` 外連 → 報表匯入 → Admin 成效。對照 SPEC §22–23。

| 威脅 | 本切片控制 | 證據 | 未完成 |
|---|---|---|---|
| 跨租戶 BOLA | RLS FORCE + 複合 FK + 執行期角色無 BYPASSRLS；租戶由 membership 推導 | `tests/tenant-isolation.test.ts`（9 張租戶表 × 匿名/B 讀取、B 寫入 A、猜 ID、匯入 A 帳號） | 正式 Identity |
| Open redirect | `/go/{id}` 只導向 DB 中 active 連結的 `destination`；DB CHECK `^https://` | `vertical-slice.test.ts`「unknown or inactive links」 | 目的地網域 allowlist |
| 偷換聯盟 ID | 點擊使用連結擁有者原始 URL；創作者連結保留創作者 ID | `vertical-slice.test.ts` `aff=CRB-0001` | — |
| 報表重放/重複計算 | 檔案 hash 唯一、交易 (account, external_id, type) 唯一、調整 (tx, adj_id) 唯一；全檔驗證後才寫入 | `vertical-slice.test.ts` | 供應商 API webhook 簽章（尚無 webhook） |
| CSRF | Server Action（Next 內建 Origin 檢查）；JSON API `assertSameOrigin` | 手動：`origin: evil.example` → 403 | CSRF token（正式 Identity 後） |
| XSS / UGC | 唯一 UGC 是讀者留言：純文字、React 跳脫、移除控制與雙向字元、最多 2 個連結；CSP `default-src 'self'`、`frame-ancestors 'none'` | `next.config.ts`、`tests/comments.test.ts` | UGC 隔離網域（Sites P3） |
| 留言濫用／垃圾 | 預設待審核，核准才公開；匿名只能透過 SECURITY DEFINER 函式寫入（只限已發布文章）；每位留言者 10 分鐘 3 則、每篇待審最多 5 則；honeypot 欄位；審核需「發布內容」權限並寫入稽核 | `tests/comments.test.ts`、`e2e/flows.spec.ts` | 正式環境需設定 `COMMENT_SALT`；關鍵字過濾、檢舉 |
| 留言者個資 | 不收 Email、不存 IP；限流用的代號為 sha256(秘鑰＋日期＋IP)，每天換、匿名角色無法讀取該欄 | `tests/comments.test.ts` | 隱私請求流程 |
| 研究資料授權違規 | 來源授權逐用途旗標（內部／公開／衍生、價格／評論／榜單），DB CHECK：未核准不得開任何旗標；未核准內部使用的觀測不能驗證；公開只走 SECURITY DEFINER 函式且只回傳已驗證＋允許公開的資料；撤銷授權立即下架 | `tests/market-radar.test.ts` | 法務逐來源確認 |
| 節日資訊誤導 | 預設「候選」；確認需官方公告網址；改期自動退回候選並清除公告連結；只寫 outbox 通知 Studio，不自動發布 | `tests/market-radar.test.ts` | — |
| 個資請求濫用／越權 | 請求只能由本人（RLS）建立；trigger 擋下執行期角色把狀態改成完成；刪除需 10 分鐘內的重新驗證（HMAC cookie，綁定使用者）；下載檔即時經 RLS 產生、no-store、7 天後失效；他人下載回 404 | `tests/privacy.test.ts`、`e2e/flows.spec.ts` | 正式 OIDC step-up |
| 刪除後資料回流 | 刪除帳本只存 ID；備份還原後 `reapplyDeletions` 重新去識別化；outbox 事件只含 ID | `tests/privacy.test.ts` | 下游系統訂閱 `privacy.deletion_requested.v1` |
| 事件重複處理／遺失／外洩 | 事件與業務寫入同一交易；派送至少一次，每個訂閱者以 `inbox` (consumer, event_id) 去重，處理與 inbox 同交易；失敗指數退避、超過次數進 DLQ 不再自動重試；人工重送需 `outbox:manage`、驗證版本、舊版本需另外確認，並寫入稽核；`inbox` 執行期角色無權限；後台與 Cron 只回傳編號與計數，不回傳 payload；Cron 無 `CRON_SECRET` 一律拒絕 | `tests/outbox.test.ts`、`e2e/a11y.spec.ts` | 呼叫外部系統的訂閱者需以 `event_id` 做冪等；DLQ 告警（上線後接監控）；已送出事件的保存期限 |
| 憑證外洩／跨租戶取用 | DB 只存 `vault://` 參照，CHECK 要求參照屬於該列的租戶；密文 AES-256-GCM、每次寫入新 nonce、AAD 綁參照（含租戶）與金鑰版本，搬到別的參照即解密失敗；讀取要帶用途並比對租戶，拒絕也記錄；解出的值是 `SecretValue`，字串化、JSON、log 都只顯示 `[redacted]`；撤銷即刪密文；本機金鑰檔在 OS 暫存區、權限 0600；正式環境沒有 adapter 時一律拒絕 | `tests/vault.test.ts` | 正式 KMS／託管 Vault adapter、存取紀錄寫入稽核表、金鑰輪替排程 |
| AI 顧問捏造或偏頗推薦 | 規則式：商品、價格、規格全部來自資料庫，缺規格標「無法確認」、未知費用列出不當 0；排序只看需求符合度、預算與價格，測試確認改動佣金不影響結果；每個推薦附來源與日期；類別不明時反問；最多 5 個 | `tests/advisor.test.ts`、`e2e/a11y.spec.ts` | 接模型後：模型只負責理解需求、輸出再經資料庫核對；提示注入測試；成本上限 |
| 顧問輸入的個資 | 輸入文字只用於當次回答，不寫入資料庫或 log；限流 30 次／分 | `apps/discover/src/app/v1/tools/advisor/route.ts` | 接模型時送出前去個資 |
| 評論資料未授權或以少數意見誤導 | 只存統計不存評論內容；需來源 `review_license = licensed`、資料已驗證、樣本 ≥30、市場旗標開啟才顯示，否則回傳原因；面向少於 10 次提及不顯示；撤銷或過期立即下架；台灣預設關閉 | `tests/evidence.test.ts` | 真實來源授權審核流程 |
| 整新／二手價格冒充最低價 | 整新、二手、福利品另存 `refurbished_offers`，搜尋、比價、工具、SEO 都讀不到；保固未提供顯示「未知」 | `tests/evidence.test.ts`、`e2e/a11y.spec.ts` | — |
| Page Builder 注入 | 版面只接受 4 種區塊的 JSON（zod strict，未知欄位拒絕），由固定元件繪製；DB 限制陣列長度與大小；區塊文字同樣去 HTML／網址；單一商品區塊只能指向已上架商品，購買按鈕只用創作者自己的連結 | `tests/site-builder.test.ts` | 拖曳編輯器上線時重新檢查 |
| 創作者品牌站濫用（XSS、偷換連結、未審內容外流） | 創作者文字只收純文字（移除 HTML、網址、控制與雙向字元），固定主題色；讀者只看到發布快照；精選只透過 SECURITY DEFINER 函式讀出已審核／精選項目與「同一租戶」的有效連結；頁面固定顯示合作揭露；平台可暫停，DB trigger 擋創作者自行解除；停權租戶整站不顯示 | `tests/sites.test.ts`、`e2e/flows.spec.ts` | 平台治理後台、自訂網域 DNS 驗證 |
| 資料保存過久／清理誤刪 | 每類資料有保存天數與上下限（DB CHECK），變更需權限並寫稽核；同一次清理用同一個截止時間、先彙總再刪；刪除帳本、同意、隱私請求、未送出事件與隱私／治理稽核永不清理；Cron 無密鑰拒絕；只記錄筆數 | `tests/retention.test.ts`、`e2e/flows.spec.ts` | 備份保留期需與清理一致（上線時與 Neon 設定對齊） |
| 憑證存取無紀錄 | Vault 每次存取（含被拒）寫入稽核，只記參照、用途、結果 | `tests/retention.test.ts` | 正式 KMS 的存取紀錄串接 |
| 學院內容被當成官方教材冒用／未審內容外流 | 章節就是文章，走同一套審核（核准綁雜湊）；草稿章節與未公開課程讀者看不到；只有官方工作空間能管理課程，DB 公開規則也只認官方租戶；學習進度只存本人、本工作空間（RLS） | `tests/academy.test.ts`、`e2e/flows.spec.ts` | — |
| 通知外洩或重複 | 通知只寫固定範本＋站名，不複製暫停／退回原因等文字（事件也只帶 ID）；通知只進事件所屬工作空間（RLS），執行期角色不能新增或改寫，只能標已讀；`event_id` 唯一＋inbox 去重，重送不會重複通知；已讀通知 90 天清除 | `tests/notifications.test.ts`、`e2e/flows.spec.ts` | 寄信通知需寄信服務 |
| 測驗作弊／答案外流 | 答案與說明是審核過的內容，所有公開路徑（章節頁、API、草稿預覽連結、選購指南）都先移除；伺服器依已發布版本批改；答錯不回傳正解或說明；作答與證明只存本人（RLS）；改版後舊版本的作答不算數 | `tests/academy-quiz.test.ts`、`e2e/flows.spec.ts` | — |
| 完成證明外洩個資 | 證明只本人可見；品牌站只在本人選擇後顯示課程名稱（窄 SECURITY DEFINER 函式，不含姓名、日期、分數） | `tests/academy-quiz.test.ts` | — |
| 開放重新導向（開發登入） | `next` 只接受站內相對路徑，擋 `//host` 與反斜線 | `apps/discover/src/app/dev/login/route.ts` | — |
| 研究結論造假／挑數據 | 實驗計畫登記後由 DB trigger 鎖定（含 plan hash）；未到期或樣本不足只能「無法判定」；結果只能追加且需區間；商機核准需全部證據已驗證且來源授權，核准綁內容雜湊；CHECK 以 coalesce 防 NULL 繞過 | `tests/research.test.ts` | 第二人覆核（需多位官方成員） |
| 問卷個資與重新識別 | 不問個資或敏感題（範本檢查）；文字作答自動移除 Email／電話／身分證／長數字；只收成年＋明確同意（版本綁定）；匿名只能透過 SECURITY DEFINER 函式寫入；一人一份用每日輪替雜湊；撤回代碼只存雜湊、撤回即清空答案；報表少於 k 人不顯示、文字題只給有審核權限者且打亂順序 | `tests/surveys.test.ts`、`e2e/flows.spec.ts` | 正式環境設定 `RESEARCH_SALT` |
| 匯出 CSV 公式注入 | 以 `= + - @` 開頭的儲存格加上 `'` 前綴 | `tests/wishlist.test.ts` | — |
| 憑證外洩 | `credential_ref` 僅允許 `vault://`；`.env*` 不入 git；事件只含 ID；CI 掃描目前檔案與完整歷史 | migration CHECK、`.gitignore`、`scripts/scan-secrets.mjs`、gitleaks | Vault |
| 濫用/Bot | 公開工具與 `/go` 有每 IP 記憶體限流 | `apps/discover/src/lib/api.ts` | WAF / 邊緣限流（單機記憶體限流在多實例下無效） |
| 個資 | 不設 session cookie 追蹤；`session_pseudonym` 為 null；UTM 無個資 | `/go` 與 `/v1/events/click` | Consent 管理、隱私請求流程 |
| 資訊洩漏 | 錯誤一律 problem details，不含堆疊；未知錯誤回 503 | `lib/api.ts` | 集中式 log redaction |
| 開發後門 | `/dev/login` 僅在 `DEV_AUTH=1` 且 `NODE_ENV !== production` | `lib/session.ts` | CI 檢查 production 不得設 DEV_AUTH |
| AI 草稿注入／虛構 | AI 只拿到本站來源事實；系統提示將事實視為資料；輸出經 schema 驗證、不在來源中的數字標示警告；只填表單不自動儲存或發布（L1）；每月額度 | `tests/seo.test.ts`（模擬端點：虛構數字、429、格式錯誤） | 真實模型的紅隊測試 |
| 商品探索資料外流或冒充正式 | 探索結果另存一表、只在工作空間；模擬資料不能轉鏈／公開／計佣（DB trigger＋CHECK）；未授權平台不執行；CSV 擋公式注入、只收 https、大小與列數上限；同一 Idempotency-Key 不同內容回 409；body 的 tenant_id 被拒絕 | `tests/product-radar.test.ts`、e2e Product Radar | 真實平台的 adapter 本身（尚未實作） |
| Product Radar SSRF（PR-010） | 伺服器從不抓取使用者或平台提供的網址（靜態測試確認模組內沒有 fetch／http 呼叫）；來源、佣金證據、條款證據只收公開 https：無帳密、無 IP 位址（含十進位／十六進位寫法）、無 localhost／.local／.internal／雲端 metadata 主機、只允許 443；連結一律 `rel="nofollow noopener noreferrer"` | `tests/product-radar-security.test.ts` | 真實 adapter 若需要抓取，要另做出站白名單 |
| CSV 注入（匯入與匯出） | 匯入擋 = + - @ 開頭、換行與隱藏控制字元（防止偽造文案段落）；匯出每格加引號、公式開頭加單引號、未知留空不寫 0；最多 1000 列並寫稽核 | `tests/product-radar-security.test.ts`、e2e PR-010 | — |
| 提示注入（外部文字進 AI） | 商品標題等外部文字壓成一行、移除角括號與標題符號；送模型的資料區塊把 `<` `>` 換掉，不能關閉或偽造 `<facts>`／`<draft>`；系統提示要求把資料當資料；內容審查擋下像是對 AI 下指令的文字（中英文） | `tests/product-radar-security.test.ts`、`tests/copy.test.ts` | 模型紅隊測試（需 AI Gateway 金鑰） |
| 未經審查就啟用真實平台 | 逐平台上線審批：資格已驗證＋證據、非 v0 政策＋條款證據、AI 使用已決定、快取時間、請求上限、90 天內緊急停用演練、目前未停用，加上人工確認條款／Vault 憑證／資安檢查；未全部通過不能啟用平台或任何能力；資格離開 VERIFIED 立即停用；runtime 角色讀不到審批表 | `tests/product-radar-security.test.ts`、e2e PR-010 | Owner 實際申請各平台帳號（PR-005／006） |
| AI 文案虛構／未審核外流 | AI 輸出只回到編輯器或成為新草稿版本；價格與百分比必須能對到知識庫或商品資料，否則擋下核准；實測、療效、禁用詞、缺少揭露、待補內容一律擋下；核准綁內容雜湊；模型提示把草稿與事實當資料；金鑰只在伺服器；版本只能新增 | `tests/copy.test.ts`、e2e Copy Studio | 外部抄襲比對、模型紅隊測試 |
| 社群貼文重複／未核准發布 | 每個渠道一個冪等鍵；結果不明先查詢不重發；排程需核准雜湊等於內容雜湊（DB CHECK）；401 停止並要求重新授權；撤銷帳號不再送出；貼文只來自自己已發布的文章 | `tests/studio.test.ts`、e2e Studio 流程 | 真實平台的 webhook 驗簽與速率上限 |
| Cron 端點濫用 | 未設定 `CRON_SECRET` 時一律拒絕；常數時間比對 Bearer | 手動：無 secret → 401 | — |
| SEO 欄位注入 | canonical 只允許站內路徑；JSON-LD 跳脫 `<`；問答以純文字呈現 | `tests/seo.test.ts` | — |
