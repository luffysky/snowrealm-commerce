import { ProblemError } from '@sr/contracts';

/**
 * Text completion through the Vercel AI Gateway (OpenAI-compatible), the same endpoint the SEO drafter uses.
 * The API key never reaches the browser; the model sees only the facts and draft it is given, wrapped as data.
 */
export interface GatewayEnv { apiKey: string; model: string; fetchImpl?: typeof fetch }
export interface GatewayResult { text: string; inputTokens: number | null; outputTokens: number | null }

export async function gatewayText(env: GatewayEnv, system: string, user: string, maxTokens = 1500): Promise<GatewayResult> {
  const doFetch = env.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: env.model, temperature: 0.5, max_tokens: maxTokens, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ProblemError('unavailable', 'AI 服務連線失敗或逾時');
  }
  if (res.status === 429) throw new ProblemError('rate_limited', 'AI 服務達到速率限制，請稍後再試');
  if (!res.ok) throw new ProblemError('unavailable', `AI 服務回應 ${res.status}`);
  const body = (await res.json().catch(() => null)) as { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } } | null;
  const text = body?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new ProblemError('unavailable', 'AI 回傳內容是空的');
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.round(x) : null);
  return { text: Array.from(text.trim()).slice(0, 20000).join(''), inputTokens: n(body?.usage?.prompt_tokens), outputTokens: n(body?.usage?.completion_tokens) };
}
