# ADR-001：TypeScript monorepo + 模組化單體

- 狀態：Proposed（待 Owner 核准）
- 日期：2026-11-28
- 依據：SPEC V1.1 §14、§15、§16、§30（SR-001 / SR-003）

## 決策

1. **pnpm monorepo、模組化單體**。`apps/`（入口）、`packages/`（共用：contracts、db）、`modules/`（領域）。先按領域拆套件與資料所有權，不在 P0 拆微服務；任何拆分須另立 ADR。
2. **模組以 manifest 註冊**（`modules/core/src/registry.ts`）：id、version、dependencies、routes、permissions、entitlements、events、migration、marketFlags、health、owner、rollback。啟動時驗證：未知依賴、版本不相容、循環依賴、enabled 依賴 planned → 拒絕啟動。SPEC 的 16 個模組全部登記；未實作者為 `planned`，不掛載路由（fail closed）。
3. **資料庫：PostgreSQL + RLS 為租戶隔離的最後防線。**
   - 每個租戶表 `tenant_id NOT NULL`、複合 FK `(tenant_id, x_id)`、`ENABLE + FORCE ROW LEVEL SECURITY`。
   - 執行期角色 `app_runtime`：NOBYPASSRLS、無 DDL、帳本表（transactions / adjustments）無 DELETE、交易只可更新 `status`。
   - 租戶上下文透過 `SET LOCAL ROLE` + `set_config('app.tenant_id', …, true)` 在交易內設定，只由已驗證 membership 推導。
   - 匿名流量只能經三個 SECURITY DEFINER 函式接觸聯盟連結：`record_outbound_click`、`public_links_for_offers`、`public_click_ranking`，不能批量讀取目的地或追蹤參數。
4. **本機/測試使用 PGlite**（WASM 內嵌的真 Postgres）：測試直接驗證 RLS，不靠 mock。正式環境 Neon：**BLOCKED**，見下方待辦。
5. **金額一律 bigint minor units + ISO 4217**，解析不經浮點（`packages/contracts/src/money.ts`）。未知費用在 schema 層即禁止以 0 儲存（CHECK constraint）。
6. **事件**：transactional outbox（與業務寫入同一交易），至少一次投遞，不宣稱 exactly-once。Dispatcher（`modules/core/src/outbox.ts`）由 Cron 觸發：指數退避重試、超過次數移入 DLQ（`state = dead`）、人工 replay 驗證版本、每個訂閱者以 `inbox` 去重；同一 aggregate 依版本順序投遞。
7. **API**：REST `/v1`、RFC 9457 problem details、`packages/contracts/openapi.yaml` 為介面來源；`tests/contract.test.ts` 保證路由與契約雙向一致。

## 後果

- 正：單一部署、型別共享、真實 RLS 測試在 2 秒內跑完；模組邊界由 manifest + package 依賴明確化。
- 負：PGlite 為單程序資料庫，只適合 dev/test；正式環境必須完成 Neon 轉接。

## 已知待辦（未完成，不宣稱完成）

| 項目 | 狀態 | 說明 |
|---|---|---|
| Neon adapter | 完成（第 31 輪）；連線待 Owner | `packages/db/src/pg.ts`：`pg` 連線池、與 PGlite 相同的 `Db` 介面與型別解析；開機在 advisory lock 下跑 migration／registry／種子資料；`DATABASE_URL`＋`DATABASE_DRIVER=neon` 才啟用；`pnpm db:check` 驗證 |
| Definer 函式擁有者 | 改為開機檢查（第 31 輪） | Neon 建立的擁有者角色具 BYPASSRLS，definer 函式與 FORCE RLS 的表可正常運作；`assertRuntimeSetup` 開機時檢查擁有者是否 BYPASSRLS、`app_runtime` 是否不能繞過 RLS、擁有者能否 SET ROLE（migration 0029 授權），不符合就拒絕啟動。若日後改用沒有 BYPASSRLS 的角色，再建立專用 `app_definer` |
| Identity OIDC | BLOCKED (SR-002) | 目前 `/admin` 為開發用合成身分（`DEV_AUTH=1` 且非 production 才啟用） |
| Outbox dispatcher | 完成（第 12 輪） | 指數退避、DLQ、人工 replay、inbox 去重；目前尚無訂閱者（Studio 等模組未建） |
| Vault | 介面完成（第 13 輪）；正式 adapter BLOCKED | `@sr/vault`：`vault://` 參照、本機 AES-256-GCM（AAD 綁參照與金鑰版本、金鑰版本輪替、撤銷）；DB CHECK 要求參照屬於同一租戶；正式環境需接 KMS／託管 Vault，未設定時一律拒絕 |
