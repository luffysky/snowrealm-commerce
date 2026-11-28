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

## 還沒達標

- **手機 TBT 300–570 ms**（預算 200 ms；桌面全部 < 150 ms）。
  - 已實驗排除「連結預先載入」：擋掉預先載入後 TBT 沒有下降。
  - 主要成本是頁面本身的 hydration。商品卡上的每個收藏、比較按鈕，以及頁首選單，都是各自的 client component。
  - 下一步：用效能分析找出最重的元件；把卡片按鈕改成一個共用的事件處理；延後非首屏元件（比較列、選單）的 hydration。
- TBT 是實驗室用來代替 INP 的指標。真正的 INP 要等上線後用 field data 量。

## 量測結果（2026-11-28 19:27 UTC）

每頁載入 3 次取中位數。預算：LCP ≤ 2500 ms、CLS ≤ 0.1、TBT ≤ 200 ms（TBT 是實驗室用來代替 INP 的指標）。

### 桌面（1440×900，不限速）
| 頁面 | LCP | CLS | TBT（範圍） | FCP | TTFB | 傳輸 KB（JS） |
|---|---|---|---|---|---|---|
| `/` | 328 ms ✓ | 0 ✓ | 145 ms ✓（135–145） | 328 ms | 59 ms | 2095（490） |
| `/search` | 196 ms ✓ | 0 ✓ | 74 ms ✓（74–76） | 196 ms | 28 ms | 1414（485） |
| `/search?category=laptops` | 192 ms ✓ | 0 ✓ | 68 ms ✓（67–72） | 192 ms | 26 ms | 1448（485） |
| `/journal` | 160 ms ✓ | 0 ✓ | 51 ms ✓（49–54） | 160 ms | 17 ms | 1334（484） |
| `/journal/snowrealm-official/laptop-buying-guide-2026` | 260 ms ✓ | 0 ✓ | 115 ms ✓（112–116） | 260 ms | 34 ms | 1388（489） |
| `/deals` | 188 ms ✓ | 0 ✓ | 66 ms ✓（66–71） | 188 ms | 17 ms | 1189（485） |
| `/calendar` | 180 ms ✓ | 0 ✓ | 68 ms ✓（65–71） | 180 ms | 15 ms | 1346（484） |
| `/tools/pc-builder` | 176 ms ✓ | 0 ✓ | 43 ms ✓（43–43） | 176 ms | 47 ms | 1094（491） |

### 手機（390×844，CPU 降速 4 倍、慢速 4G：150 ms RTT、1.6 Mbps）
| 頁面 | LCP | CLS | TBT（範圍） | FCP | TTFB | 傳輸 KB（JS） |
|---|---|---|---|---|---|---|
| `/` | 920 ms ✓ | 0 ✓ | 303 ms ✗（93–315） | 300 ms | 56 ms | 1632（471） |
| `/search` | 700 ms ✓ | 0 ✓ | 460 ms ✗（457–478） | 220 ms | 26 ms | 1273（485） |
| `/search?category=laptops` | 676 ms ✓ | 0 ✓ | 154 ms ✓（135–410） | 228 ms | 24 ms | 1305（485） |
| `/journal` | 784 ms ✓ | 0 ✓ | 390 ms ✗（246–397） | 216 ms | 17 ms | 1325（484） |
| `/journal/snowrealm-official/laptop-buying-guide-2026` | 988 ms ✓ | 0 ✓ | 572 ms ✗（500–750） | 368 ms | 38 ms | 1305（469） |
| `/deals` | 704 ms ✓ | 0 ✓ | 458 ms ✗（446–509） | 212 ms | 17 ms | 1141（485） |
| `/calendar` | 648 ms ✓ | 0 ✓ | 419 ms ✗（311–492） | 224 ms | 13 ms | 1342（484） |
| `/tools/pc-builder` | 640 ms ✓ | 0 ✓ | 333 ms ✗（325–365） | 248 ms | 48 ms | 1086（491） |

### 負載（16 個同時連線、20 秒、先暖機）
- 請求 1213、約 61 req/s、錯誤（5xx／429／連線失敗）0
- 延遲 p50 299 ms・p95 440 ms・p99 486 ms

| 端點 | 次數 | p50 | p95 |
|---|---|---|---|
| `/` | 154 | 391 ms | 493 ms |
| `/search` | 151 | 332 ms | 451 ms |
| `/search?category=laptops&sort=price_asc` | 150 | 328 ms | 448 ms |
| `/journal` | 150 | 331 ms | 430 ms |
| `/v1/products?market=TW&per_page=12` | 150 | 101 ms | 238 ms |
| `/v1/deals?market=TW` | 151 | 111 ms | 194 ms |
| `/v1/calendar?market=TW` | 153 | 108 ms | 175 ms |
| `/journal/snowrealm-official/laptop-buying-guide-2026` | 154 | 349 ms | 436 ms |

