/**
 * Snapshot of the market-radar survey templates used by the synthetic seed. The db package must not
 * depend on modules, so this is a copy; tests/surveys.test.ts fails if it drifts from @sr/market-radar.
 */
export const TEMPLATE_SNAPSHOT = {
  consentVersion: 'research-consent-tw-2026.11-v1',
  consumer: {
    intro: '想了解你在網購前怎麼比價、在意哪些資訊。約 2 分鐘，全部匿名。',
    questions: [
      { id: 'q1', type: 'single', section: 'need', label: '你最常在哪裡比價？', options: ['綜合電商站內搜尋', '比價網站', '社群或朋友推薦', '幾乎不比價'] },
      { id: 'q2', type: 'multi', section: 'need', label: '買 3C 前最在意哪些資訊？（可複選）', options: ['規格比較', '含運費的總成本', '真實使用評價', '優惠期限', '相容性'] },
      { id: 'q3', type: 'scale', section: 'need', label: '看到「總成本，並標示未知費用」對你有多大幫助？', min: 1, max: 5, low: '沒幫助', high: '非常有幫助' },
      { id: 'q4', type: 'text', section: 'need', label: '最近一次比價時，最麻煩的是什麼？（請勿填寫個資）' },
      { id: 'q5', type: 'single', section: 'willingness', label: '如果有價格追蹤、清單同步等進階工具，你願意每月付多少？', options: ['不願意付費', 'NT$30 以下', 'NT$30–99', 'NT$100 以上'] },
      { id: 'q6', type: 'scale', section: 'willingness', label: '上一題的意願有多強？', min: 1, max: 5, low: '只是想想', high: '現在就會付' },
      { id: 'q7', type: 'single', section: 'profile', label: '你多常網購？', options: ['每週', '每月數次', '每月一次', '更少'] },
    ],
  },
  creator: {
    intro: '15–30 位創作者，每位約 30 分鐘。只記錄重點，不錄音、不記姓名，以 P01、P02 編號。',
    questions: [
      { id: 'i1', type: 'text', section: 'need', label: '你現在怎麼管理推薦連結與選物頁？最花時間的是哪一步？' },
      { id: 'i2', type: 'text', section: 'need', label: '社群排程與內容再利用，目前用哪些工具？缺什麼？' },
      { id: 'i3', type: 'scale', section: 'need', label: '「自動化（排程、連結檢查）」對你的重要程度', min: 1, max: 5, low: '不重要', high: '非常重要' },
      { id: 'i4', type: 'text', section: 'willingness', label: '若平台不抽佣、改收工具月費，你覺得合理的價格與內容是？' },
      { id: 'i5', type: 'single', section: 'profile', label: '主要經營平台', options: ['YouTube', 'Instagram', '部落格', 'TikTok', '其他'] },
    ],
  },
} as const;
