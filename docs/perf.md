# 效能量測（負載與 Core Web Vitals）

量測方式：`scripts/perf.mjs`，對**正式版 build**（`next start`）跑。

- **Core Web Vitals**：每頁載入 3 次取中位數。
- **手機條件**：CPU 降速 4 倍、慢速 4G（150 ms RTT、1.6 Mbps）。
- **負載**：16 個同時連線、20 秒。

```bash
pnpm build
PGLITE_DIR=<另一個暫存資料夾> pnpm --filter @sr/discover exec next start -p 3200
PW_CHANNEL=chrome node scripts/perf.mjs http://localhost:3200
```

> 注意：這是單機實驗室數字。資料庫是內嵌的 PGlite（單一連線、查詢一次一個），資料全部是合成的。適合比較不同版本、抓退步，**不能當成正式環境或真實使用者（CrUX）的數字**。正式環境換成 Neon 連線池後，SSR 延遲與吞吐量會不同。

## 這一輪改了什麼（前 → 後）

| 項目 | 改前 | 改後 |
|---|---|---|
| 首頁 HTML（解壓後） | 947 KB | 237 KB |
| 首頁總傳輸（手機） | 5.2 MB | 1.6–1.9 MB |
| 首頁 LCP（手機，首次載入） | 9.3 s ✗ | 2.3 s ✓ |
| `@font-face` 規則（阻擋渲染的 CSS） | 542 條、約 500 KB | 109 條、約 100 KB |
| 共用 JS（解壓後） | 約 592 KB | 約 485 KB |
| 負載吞吐量 | 49 req/s，p95 713 ms | 61 req/s，p95 440 ms |

做法：

1. **山景插畫改成靜態檔。** 原本約 53 KB 的 SVG 直接嵌在頁首、頁尾和橫幅裡，React 資料又重複帶一份。現在改成 `/art/landscape-*.svg`：build 時產生、可長期快取、座標四捨五入。
2. **商品插畫改成靜態檔。** 改成 `/art/p/<種類>-<色碼>.svg`，每組只產生一次並長期快取；畫面外的延遲載入。主圖（商品頁、文章頁）設為高優先。
3. **首頁橫幅瘦身。**
   - 第一張是 LCP 元素，放在伺服器輸出的 HTML 裡並設高優先。
   - 手機改用 960 px 版本（28–55 KB，原本 105–205 KB）。
   - 第二張等頁面載完再抓，其餘輪到才抓。
4. **字型精簡。** 內文改用裝置內建的中文字型（PingFang TC、Microsoft JhengHei、Noto Sans CJK）；只保留標題用的 Noto Serif TC 700 一種粗細。
5. **zod 移出瀏覽器端。** 前台的金額格式化改從 `@sr/contracts/money` 匯入（不含 zod）。zod 只剩在後台 SEO 編輯頁。

## 第 11 輪：手機 TBT

先用 CPU profile 和 Chrome trace 找原因，結果**主因不是 JavaScript，而是版面計算（Layout）**：
- `/search` 手機主執行緒約 1.25 秒，其中 Layout 約 600 ms，JS 約 300 ms。
- 第一次排版就要約 400 ms，但頁面只有約 1,300 個物件。

接著逐項關閉來比對（把 CSS 附加到網站樣式表上再量）：

| 實驗 | 結果 |
|---|---|
| 擋掉連結預先載入 | TBT 沒有下降，排除 |
| 隱藏頁首、頁尾、商品格、側欄等任一區塊 | 每項只省 40–110 ms，沒有單一主因 |
| 內文字型改成通用字型 | 第一次排版約減半 |
| 標題粗體與襯線字 | 再多約 50–100 ms |
| 純 HTML 對照：先列出裝置沒有的字型（PingFang TC、Noto Sans TC） | 排版慢約 3 倍（101 ms 對 36 ms） |

實際改了兩件事：
1. **內文字型改成 `system-ui, sans-serif`。** 搭配 `lang="zh-Hant-TW"`，每台裝置直接用自己的繁中字型，不再逐一嘗試沒安裝的字型。視覺幾乎不變，Windows 一樣是微軟正黑體。
2. **首屏以下的區塊延後排版。** 頁尾、商品卡、首頁各區塊、搜尋側欄、文章留言區加上 `content-visibility: auto`，並記住實際尺寸，捲動時不會跳動。

結果（手機，每頁 5 次取中位數）：TBT 達標從 **1／8 頁提升到 6／8 頁**。

| 頁面 | 改前 | 改後 |
|---|---|---|
| `/` | 303 ms | 163 ms ✓ |
| `/search` | 460 ms | 178 ms ✓ |
| `/deals` | 458 ms | 200 ms ✓ |
| `/calendar` | 419 ms | 113 ms ✓ |
| `/tools/pc-builder` | 333 ms | 196 ms ✓ |
| `/journal` | 390 ms | 245 ms ✗ |
| 文章頁 | 572 ms | 332 ms ✗ |

桌面全部 < 50 ms。

## 還沒達標

- **`/journal` 與文章頁的手機 TBT（245／332 ms）。**
  - 剩下的主要是「第一次排版時載入中文字型與 fallback」的成本：標題襯線字＋粗體。
  - 這在全新 Chrome 程序、Windows 實驗環境特別明顯；iOS／Android 的字型系統不同，實機可能低很多。
  - 要再降，就得拿掉標題襯線字或粗體，會改變設計，所以**先不動**。
  - 對文章內容和卡片也試過延後排版，沒有改善，沒有採用。
- **建議：** 上線後用 field data（Vercel Speed Insights 或 CrUX 的 INP）確認真實使用者是否真的有問題，再決定要不要為了效能改字型設計。

## 量測結果（2026-11-28 19:56 UTC）

每頁載入 5 次取中位數。預算：LCP ≤ 2500 ms、CLS ≤ 0.1、TBT ≤ 200 ms（TBT 是實驗室用來代替 INP 的指標）。

### 桌面（1440×900，不限速）
| 頁面 | LCP | CLS | TBT（範圍） | FCP | TTFB | 傳輸 KB（JS） |
|---|---|---|---|---|---|---|
| `/` | 192 ms ✓ | 0 ✓ | 25 ms ✓（22–28） | 192 ms | 66 ms | 1875（490） |
| `/search` | 148 ms ✓ | 0 ✓ | 12 ms ✓（10–14） | 148 ms | 31 ms | 1414（485） |
| `/search?category=laptops` | 140 ms ✓ | 0 ✓ | 12 ms ✓（11–14） | 140 ms | 25 ms | 1449（485） |
| `/journal` | 116 ms ✓ | 0 ✓ | 12 ms ✓（10–13） | 116 ms | 19 ms | 1334（484） |
| `/journal/snowrealm-official/laptop-buying-guide-2026` | 164 ms ✓ | 0 ✓ | 43 ms ✓（41–46） | 164 ms | 39 ms | 1231（489） |
| `/deals` | 124 ms ✓ | 0 ✓ | 13 ms ✓（11–16） | 124 ms | 19 ms | 1190（485） |
| `/calendar` | 112 ms ✓ | 0 ✓ | 13 ms ✓（12–14） | 112 ms | 16 ms | 1346（484） |
| `/tools/pc-builder` | 136 ms ✓ | 0 ✓ | 8 ms ✓（5–9） | 136 ms | 48 ms | 1094（491） |

### 手機（390×844，CPU 降速 4 倍、慢速 4G：150 ms RTT、1.6 Mbps）
| 頁面 | LCP | CLS | TBT（範圍） | FCP | TTFB | 傳輸 KB（JS） |
|---|---|---|---|---|---|---|
| `/` | 500 ms ✓ | 0 ✓ | 163 ms ✓（129–295） | 204 ms | 54 ms | 1568（490） |
| `/search` | 276 ms ✓ | 0 ✓ | 178 ms ✓（104–226） | 236 ms | 25 ms | 1273（485） |
| `/search?category=laptops` | 368 ms ✓ | 0 ✓ | 173 ms ✓（41–201） | 196 ms | 24 ms | 1306（485） |
| `/journal` | 608 ms ✓ | 0 ✓ | 245 ms ✗（147–283） | 176 ms | 17 ms | 1326（484） |
| `/journal/snowrealm-official/laptop-buying-guide-2026` | 480 ms ✓ | 0 ✓ | 332 ms ✗（260–406） | 200 ms | 34 ms | 1214（489） |
| `/deals` | 380 ms ✓ | 0 ✓ | 200 ms ✓（190–224） | 164 ms | 17 ms | 1141（485） |
| `/calendar` | 244 ms ✓ | 0 ✓ | 113 ms ✓（100–197） | 204 ms | 14 ms | 1342（484） |
| `/tools/pc-builder` | 240 ms ✓ | 0 ✓ | 196 ms ✓（143–324） | 196 ms | 49 ms | 1086（491） |

### 負載（16 個同時連線、20 秒、先暖機）
- 請求 1202、約 60 req/s、錯誤（5xx／429／連線失敗）0
- 延遲 p50 304 ms・p95 480 ms・p99 516 ms

| 端點 | 次數 | p50 | p95 |
|---|---|---|---|
| `/` | 153 | 394 ms | 526 ms |
| `/search` | 148 | 332 ms | 447 ms |
| `/search?category=laptops&sort=price_asc` | 149 | 334 ms | 484 ms |
| `/journal` | 148 | 320 ms | 451 ms |
| `/v1/products?market=TW&per_page=12` | 149 | 128 ms | 290 ms |
| `/v1/deals?market=TW` | 150 | 89 ms | 204 ms |
| `/v1/calendar?market=TW` | 152 | 93 ms | 188 ms |
| `/journal/snowrealm-official/laptop-buying-guide-2026` | 153 | 365 ms | 479 ms |

