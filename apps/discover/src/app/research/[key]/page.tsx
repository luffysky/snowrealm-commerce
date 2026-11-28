import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ClipboardList } from 'lucide-react';
import { withPublic } from '@sr/db';
import { CONSENT_TEXT, getOpenSurvey } from '@sr/market-radar';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { SurveyForm } from './SurveyForm.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: '匿名問卷', robots: { index: false, follow: false } };

export default async function SurveyPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const s = await withPublic(await getDb(), (q) => getOpenSurvey(q, key));
  if (!s) notFound();
  return (
    <div className="wrap page-pad survey">
      <h1><ClipboardList size={24} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-4px', marginRight: 8 }} />{s.title}</h1>
      <p className="muted">{s.intro}</p>
      <p className="tiny muted">開放到 {when(s.closes_at)}・已經填過想撤回？<Link href="/research/withdraw"><u>撤回作答</u></Link></p>
      <SurveyForm surveyKey={s.key} consentVersion={s.consent_version} consentText={CONSENT_TEXT} questions={s.questions} />
    </div>
  );
}
