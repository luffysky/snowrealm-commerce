# 部落格參考盤點：Insight 與 AI島（唯讀，2026-11-29）

對應 SPEC §07「Insight 先盤點 Content Core，再以契約重用；不直接共享私有資料或未驗證的舊程式」與 SR-002（唯讀盤點）。
只看設計與功能，**不複製程式碼**；兩個專案都未被修改。

## 盤點對象

| 專案 | 路徑 | 說明 |
|---|---|---|
| Insight | `D:\SnowRealmRebirth\snowrealm-insight-engine\insight-engine` | `D:\insight-engine` 只是舊快照（`src.zip`），不是本體 |
| AI島 | `D:\SnowRealmRebirth\AI\ai_island_v3` | 部落格是 Insight 的移植版並加固過；其他 AI島 版本沒有部落格 |

## 功能對照

| 面向 | Insight | AI島 v3 | SnowRealm Commerce 現況 |
|---|---|---|---|
| 技術 | Next 16、Supabase + `pg`、TipTap 3 | Next 15.5、Supabase + RLS、TipTap 3、next-intl、sanitize-html | Next 16、Postgres + RLS、結構化區塊 |
| 內文格式 | **原始 HTML** | 寫入與輸出都 sanitize 的 HTML | 無 HTML 的區塊（最安全） |
| 流程 | 只有 `is_public` | 只有 `is_public` | draft → review → approved → scheduled → published → archived、版本、核准綁內容雜湊 |
| 編輯器 | TipTap：slash 指令、AI 浮動選單、上傳圖片／影音、表格 | TipTap：slash、callout 區塊、TOC、程式碼區塊 | 文字語法 → 區塊（無所見即所得） |
| AI | ai-write / ai-meta / ai-cover（Anthropic/OpenAI 直接 fetch） | ai-write、ai-seo（模型存 DB `ai_models`）、批次草稿、限流 | SEO／GEO／AEO 規則式 + AI Gateway、數字查核、每月額度 |
| 閱讀體驗 | 閱讀進度、TOC（≥3 標題）、系列、上下篇、相關文章、分享、全文搜尋、訂閱、RSS | 同上 + 閱讀時間、回到頂端 | 列表、文章頁、相關文章、聯盟揭露 |
| 留言 | 巢狀、按讚（預設核准） | 巢狀、表情回應、管理審核 + 稽核 | 尚無 |
| SEO | metadata + OG | canonical、OG、JSON-LD（Article/Breadcrumb/FAQ/HowTo/ItemList）、sitemap、AI 爬蟲 robots、llms.txt | canonical、hreflang、Article/Product/FAQ/Breadcrumb JSON-LD、sitemap、llms.txt |

## 建議採用（依優先順序，只採概念）

1. **文章目錄（TOC）、閱讀時間、閱讀進度** —— 從區塊直接產生，不用正規表示式解析 HTML。
2. **系列（series）為獨立資料表** + 文章頁系列導覽（上一篇／下一篇）。
3. **全文搜尋**（Postgres trigger：標題權重 A、摘要／標籤 B）；中文需改用分詞或 `pg_trgm`，`simple` 設定對中文效果差。
4. **Callout 區塊與 slash 指令** —— 對應到現有區塊模型（`tip` 可擴充為 info／warn／success）。
5. **作者身分**（本人／官方／編輯部）與 E-E-A-T 的 author／reviewer 結構化資料。
6. **AI 模型登錄表**（依用途選模型）＋每人限流＋成本估算 —— 可併入 Intelligence 模組。
7. **AI SEO 產生器的輸出格式**（seoTitle ≤60、seoDesc ≤155、5–8 關鍵字、2–3 句 geoSummary、2–3 FAQ、「不可捏造事實」），與現有 SEO 編輯器一致，可補「關鍵字」欄位。
8. **草稿預覽連結**：改用隨機、會過期、可撤銷的 token（不要沿用 Insight 的作法）。
9. **電子報訂閱**（驗證／退訂 token）與 **RSS**。
10. **留言**：預設待審核、稽核紀錄、瀏覽數用專用函式累加。

## 要避開的風險

- Insight 以 `dangerouslySetInnerHTML` 輸出未清洗的 HTML（XSS）。我們的區塊模型已避免；若日後加入富文本葉節點，必須寫入與輸出都清洗。
- 用正規表示式從 HTML 抓標題做 TOC／閱讀時間 —— 改從區塊產生。
- 預覽 token 是 `sha256(id + JWT_SECRET)` 前 12 碼、不會過期、重用 JWT 密鑰 —— 不可採用。
- `is_public` 預設 true、`published_at` 預設 now()，等於沒有草稿狀態 —— 我們已用狀態機與版本表處理。
- AI 提示詞以字串串接、沒有 system／user 分離，並用正規表示式從輸出抓 JSON —— 我們使用 system 提示、事實包在資料標籤內、schema 驗證。
- 留言預設核准 → 垃圾留言；以瀏覽器指紋做表情回應可被偽造。
- 兩個部落格都沒有多語系。
- 盤點時發現疑似金鑰格式的字串（AI島 課程內容 JSON、ai-island-bridge 的 config.json）—— 未讀取、未複製，請專案擁有者自行確認是否為範例值。
