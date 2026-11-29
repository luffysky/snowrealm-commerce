import 'server-only';

/** Gateway settings for Copy Studio. Without a key the editor uses the free rule-based helpers. */
export function copyAiEnv(): { apiKey?: string; model?: string } {
  return { apiKey: process.env.AI_GATEWAY_API_KEY || undefined, model: process.env.AI_COPY_MODEL || process.env.AI_SEO_MODEL || undefined };
}
export const copyAiConfigured = () => { const e = copyAiEnv(); return !!(e.apiKey && e.model); };
