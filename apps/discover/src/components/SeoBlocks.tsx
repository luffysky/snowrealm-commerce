import { CircleHelp, ListChecks, Sparkles } from 'lucide-react';
import type { SeoFields } from '@sr/seo';
import { ldJson } from '@/lib/seo.ts';

/**
 * GEO: a visible, quotable summary + verifiable facts with sources.
 * Search engines and AI answer engines read visible content; no hidden "AI-only" markup (SPEC §11, Google guidance).
 */
export function AnswerBlock({ seo, title = '重點摘要' }: { seo: SeoFields | null; title?: string }) {
  if (!seo || (!seo.answer_summary && seo.key_facts.length === 0)) return null;
  return (
    <section className="answer-block panel" aria-labelledby="answer-title">
      <h2 id="answer-title"><Sparkles size={18} aria-hidden="true" />{title}</h2>
      {seo.answer_summary && <p className="answer-text">{seo.answer_summary}</p>}
      {seo.key_facts.length > 0 && (
        <ul className="answer-facts">
          {seo.key_facts.map((f, i) => (
            <li key={i}><ListChecks size={15} aria-hidden="true" /><span>{f.text}{f.source && <small>來源：{f.source}</small>}</span></li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** AEO: visible Q&A + FAQPage structured data that matches it exactly. */
export function FaqBlock({ seo, id = 'faq' }: { seo: SeoFields | null; id?: string }) {
  if (!seo || seo.faqs.length === 0) return null;
  const ld = {
    '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: seo.faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };
  return (
    <section className="faq-block" id={id} aria-labelledby={`${id}-title`}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ldJson(ld) }} />
      <h2 id={`${id}-title`}><CircleHelp size={20} aria-hidden="true" />常見問答</h2>
      <div className="faq-list">
        {seo.faqs.map((f, i) => (
          <details key={i} open={i === 0}>
            <summary>{f.q}</summary>
            <p>{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ldJson(data) }} />;
}
