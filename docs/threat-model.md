# Threat model — P0 vertical slice (SR-004 初稿)

範圍：匿名 Discover → 商品 → `/go` 外連 → 報表匯入 → Admin 成效。對照 SPEC §22–23。

| 威脅 | 本切片控制 | 證據 | 未完成 |
|---|---|---|---|
| 跨租戶 BOLA | RLS FORCE + 複合 FK + 執行期角色無 BYPASSRLS；租戶由 membership 推導 | `tests/tenant-isolation.test.ts`（9 張租戶表 × 匿名/B 讀取、B 寫入 A、猜 ID、匯入 A 帳號） | 正式 Identity |
| Open redirect | `/go/{id}` 只導向 DB 中 active 連結的 `destination`；DB CHECK `^https://` | `vertical-slice.test.ts`「unknown or inactive links」 | 目的地網域 allowlist |
| 偷換聯盟 ID | 點擊使用連結擁有者原始 URL；創作者連結保留創作者 ID | `vertical-slice.test.ts` `aff=CRB-0001` | — |
| 報表重放/重複計算 | 檔案 hash 唯一、交易 (account, external_id, type) 唯一、調整 (tx, adj_id) 唯一；全檔驗證後才寫入 | `vertical-slice.test.ts` | 供應商 API webhook 簽章（尚無 webhook） |
| CSRF | Server Action（Next 內建 Origin 檢查）；JSON API `assertSameOrigin` | 手動：`origin: evil.example` → 403 | CSRF token（正式 Identity 後） |
| XSS / UGC | 無 UGC；React 自動跳脫；CSP `default-src 'self'`、`frame-ancestors 'none'` | `next.config.ts` | UGC 隔離網域（Sites P3） |
| 憑證外洩 | `credential_ref` 僅允許 `vault://`；`.env*` 不入 git；事件只含 ID | migration CHECK、`.gitignore` | Vault、secret scanning CI |
| 濫用/Bot | 公開工具與 `/go` 有每 IP 記憶體限流 | `apps/discover/src/lib/api.ts` | WAF / 邊緣限流（單機記憶體限流在多實例下無效） |
| 個資 | 不設 session cookie 追蹤；`session_pseudonym` 為 null；UTM 無個資 | `/go` 與 `/v1/events/click` | Consent 管理、隱私請求流程 |
| 資訊洩漏 | 錯誤一律 problem details，不含堆疊；未知錯誤回 503 | `lib/api.ts` | 集中式 log redaction |
| 開發後門 | `/dev/login` 僅在 `DEV_AUTH=1` 且 `NODE_ENV !== production` | `lib/session.ts` | CI 檢查 production 不得設 DEV_AUTH |
| AI 草稿注入／虛構 | AI 只拿到本站來源事實；系統提示將事實視為資料；輸出經 schema 驗證、不在來源中的數字標示警告；只填表單不自動儲存或發布（L1）；每月額度 | `tests/seo.test.ts`（模擬端點：虛構數字、429、格式錯誤） | 真實模型的紅隊測試 |
| Cron 端點濫用 | 未設定 `CRON_SECRET` 時一律拒絕；常數時間比對 Bearer | 手動：無 secret → 401 | — |
| SEO 欄位注入 | canonical 只允許站內路徑；JSON-LD 跳脫 `<`；問答以純文字呈現 | `tests/seo.test.ts` | — |
