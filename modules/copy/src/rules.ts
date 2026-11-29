import { COPY_KINDS, PLATFORMS, TEMPLATES, TONES, type AiOp, type CopyKind, type CopyTemplate, type PlatformId, type Tone } from './catalog.ts';

/**
 * Rule-based (offline, free) versions of the AI operations. They only re-arrange what the writer and the sources
 * already say: facts are copied with their source, anything unknown becomes a 【待補】 placeholder the Guardian blocks
 * until a human fills it. They never invent prices, specs, tests or offers.
 */
export interface AiContext {
  kind: CopyKind; topic: string; body: string; instruction?: string;
  brand: { voice: string; audience: string; positioning: string; preferred: string[]; banned: string[] };
  facts: Array<{ text: string; source: string }>;
  examples: string[];
  template?: CopyTemplate; platform?: PlatformId; tone?: Tone;
}
export interface AiOutput { text: string; notes: string[] }

export const DISCLOSURE_LINE = '本文含聯盟連結：透過連結購買，我可能獲得分潤，不影響你的價格；推薦依需求與規格，不依佣金高低。';
const defaultTemplate = (kind: CopyKind) => TEMPLATES.find((t) => t.kind === kind && t.tier === 1)!;
const strip = (s: string) => s.replace(/（.*?）/g, '');

function section(name: string, ctx: AiContext): string {
  if (/揭露/.test(name)) return ctx.kind === 'ad' ? '廣告｜' + DISCLOSURE_LINE : DISCLOSURE_LINE;
  if (/規格|事實|資料來源/.test(name)) {
    return ctx.facts.length ? ctx.facts.map((f) => `- ${f.text}（來源：${f.source}）`).join('\n') : '【待補：規格重點與來源；沒有來源就寫「未知」】';
  }
  if (/價格|總成本/.test(name)) return '價格會變動，只寫撰文當下看到的價格並附日期。【待補：價格、運費與日期；不知道就寫「未知」】';
  if (/退訂/.test(name)) return '不想再收到這類信件，可以隨時從信末的連結退訂。';
  if (/推薦清單/.test(name)) return '依需求分組，不依佣金排序。【待補：每個需求對應的選項與理由】';
  return `【待補：${strip(name)}】`;
}

const pickTitlePatterns = (topic: string, audience: string) => [
  `${topic}怎麼挑？先看這三件事`,
  `${audience ? `給${audience.split(/[與、，]/)[0]}的` : ''}${topic}選購筆記`,
  `買${topic}之前，我會先確認的規格`,
  `${topic}：適合誰、不適合誰`,
  `別只看價格：${topic}的總成本怎麼算`,
];

function words(s: string): string[] {
  return [...new Set(s.split(/[\s、，,。/｜|：:（）()]+|的/).map((w) => w.trim()).filter((w) => w.length >= 2 && w.length <= 12))];
}

export function hashtagsFor(ctx: AiContext, n: number): string[] {
  const base = [...words(ctx.topic), ...ctx.brand.preferred.filter((p) => p.length <= 8), COPY_KINDS[ctx.kind].replace(/文案|文章/, '')];
  return [...new Set(base)].slice(0, Math.max(0, n)).map((w) => `#${w.replace(/\s+/g, '')}`);
}

function shorten(body: string, max: number): string {
  if (Array.from(body).length <= max) return body;
  const lines = body.split('\n');
  const out: string[] = [];
  for (const l of lines) {
    if (!l.trim()) continue;
    const first = /^#|^- /.test(l) ? l : (l.split(/(?<=[。！？!?])/)[0] ?? l);
    if (Array.from([...out, first].join('\n')).length > max) break;
    out.push(first);
  }
  const s = out.join('\n');
  return Array.from(s).length > max ? Array.from(s).slice(0, Math.max(0, max - 1)).join('') + '…' : s;
}

function plain(body: string): string {
  return body.replace(/^#{1,6}\s*/gm, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
}

export function runRule(op: AiOp, ctx: AiContext): AiOutput {
  const notes: string[] = [];
  const tpl = ctx.template ?? defaultTemplate(ctx.kind);
  switch (op) {
    case 'generate':
      return { text: `# ${ctx.topic}\n\n` + tpl.sections.map((s) => `## ${s}\n${section(s, ctx)}`).join('\n\n'), notes: ['規則式草稿：只放入有來源的事實，其他段落標成【待補】，請自己寫完。'] };
    case 'outline':
      return { text: `# ${ctx.topic}\n\n` + tpl.sections.map((s) => `## ${s}\n- 【待補：重點】`).join('\n\n'), notes };
    case 'ideas': {
      const a = ctx.brand.audience || '讀者';
      return { text: [
        `從「${a}」的預算出發：${ctx.topic}要花多少才夠用`,
        `${ctx.topic}的三個常見取捨（不談最高級，只談適合誰）`,
        `用總成本看${ctx.topic}：買價以外還要付什麼`,
        `${ctx.topic}新手最容易看錯的規格`,
        `同樣預算，${ctx.topic}可以有哪幾種選法`,
      ].map((x, i) => `${i + 1}. ${x}`).join('\n'), notes };
    }
    case 'titles':
      return { text: pickTitlePatterns(ctx.topic, ctx.brand.audience).map((x, i) => `${i + 1}. ${x}`).join('\n'), notes };
    case 'hashtags': {
      const n = ctx.platform ? PLATFORMS[ctx.platform].hashtags || 5 : 8;
      return { text: hashtagsFor(ctx, n).join(' '), notes: ['只用主題與品牌常用詞產生，請確認符合平台規則。'] };
    }
    case 'cta':
      return { text: [
        '想看完整規格比較，可以點文中的商品頁連結。',
        '你在意的是重量還是續航？留言告訴我，下篇幫你整理。',
        '收藏起來，之後比價時對照用。',
        '價格會變動，下單前請以商品頁當下的價格為準。',
      ].map((x, i) => `${i + 1}. ${x}`).join('\n') + `\n\n（若含導購連結，記得放揭露：${DISCLOSURE_LINE}）`, notes };
    case 'continue': {
      const missing = tpl.sections.filter((s) => !ctx.body.includes(strip(s)));
      const next = missing[0];
      return { text: next ? `\n\n## ${next}\n${section(next, ctx)}` : '\n\n## 補充\n【待補：想補充的例子或細節】', notes: next ? [`接續模板下一段「${next}」。`] : ['模板段落都寫過了，加一段補充。'] };
    }
    case 'rewrite':
    case 'tone': {
      let t = ctx.body;
      for (const b of ctx.brand.banned) if (b) { if (t.includes(b)) notes.push(`移除禁用詞「${b}」`); t = t.split(b).join(''); }
      t = t.replace(/[！!]{2,}/g, '！').replace(/[?？]{2,}/g, '？');
      if (op === 'tone' && ctx.tone === 'professional') t = t.replace(/(?:啦|喔|欸|哦|囉|der)(?=[。，！？\s]|$)/g, '').replace(/超(?=[一-鿿])/g, '很');
      if (op === 'tone' && (ctx.tone === 'humorous' || ctx.tone === 'premium')) notes.push(`規則式只能整理用詞，無法改寫成「${TONES[ctx.tone]}」語氣；接上 AI 模型後才會真的改寫。`);
      if (op === 'rewrite' && ctx.brand.voice) notes.push(`品牌語氣：${ctx.brand.voice}（規則式只處理禁用詞與標點，句子請自行調整）`);
      return { text: t, notes };
    }
    case 'expand': {
      const unused = ctx.facts.filter((f) => !ctx.body.includes(f.text));
      const parts = ctx.body.split(/(?=^## )/m).map((p) => {
        const lines = p.trim().split('\n');
        if (!lines[0]?.startsWith('## ')) return p.trim();
        const content = lines.slice(1).join('\n').trim();
        return Array.from(content).length < 30 ? `${p.trim()}\n【待補：補充例子、使用情境或比較】` : p.trim();
      });
      const extra = unused.length ? `\n\n## 可以補充的事實\n${unused.map((f) => `- ${f.text}（來源：${f.source}）`).join('\n')}` : '';
      return { text: parts.join('\n\n') + extra, notes: ['擴寫只標出可以補充的地方，並列出還沒用到的有來源事實。'] };
    }
    case 'shorten':
      return { text: shorten(ctx.body, ctx.platform ? PLATFORMS[ctx.platform].max : Math.max(80, Math.round(Array.from(ctx.body).length / 2))), notes: ['保留每段第一句；請確認重點沒被刪掉。'] };
    case 'convert': {
      const pf = PLATFORMS[ctx.platform ?? 'facebook'];
      let t: string;
      if (pf.kind === 'video') {
        const heads = [...ctx.body.matchAll(/^##\s*(.+)$/gm)].map((m) => m[1]!);
        t = `【${pf.label}｜${pf.style}】\n開場（0–3 秒）：${ctx.topic}\n` + (heads.length ? heads : ['重點一', '重點二', '重點三']).slice(0, 5)
          .map((h, i) => `分鏡 ${i + 1}：${h}｜畫面：【待補】｜旁白：【待補】｜字幕：${h}`).join('\n') + '\n結尾：行動呼籲【待補】';
      } else if (pf.kind === 'newsletter') {
        t = `主旨：${ctx.topic}\n\n${plain(ctx.body)}\n\n不想再收到這類信件，可以隨時從信末的連結退訂。`;
      } else if (pf.kind === 'blog') {
        t = ctx.body;
      } else {
        t = plain(ctx.body);
      }
      const tags = pf.hashtags ? '\n\n' + hashtagsFor(ctx, pf.hashtags).join(' ') : '';
      const needsDisclosure = /連結|購買|導購|聯盟/.test(ctx.body) && !t.includes(DISCLOSURE_LINE);
      const disc = needsDisclosure ? `\n\n${DISCLOSURE_LINE}` : '';
      t = shorten(t, pf.max - Array.from(tags + disc).length) + disc + tags;
      return { text: t, notes: [`轉成 ${pf.label}（${pf.style}），上限 ${pf.max} 字；只是格式轉換，不會自動發布。`] };
    }
  }
}
