/**
 * OpenAI prices in USD, from developers.openai.com/api/docs/pricing (checked 2026-12-07, standard tier).
 * Used for company AI budgets, so an unknown model is charged at the dearest known rate: a budget may
 * stop a little early, but never late. Update this table when prices or models change.
 */
const CHAT_PER_1M: Record<string, { input: number; cached: number; output: number }> = {
  // Checked 2026-12-23 (short-context standard rates).
  "gpt-6.3-astra": { input: 8, cached: 0.4, output: 40 },
  "gpt-6.2-astra": { input: 8, cached: 0.4, output: 40 },
  "gpt-6.2-sol": { input: 2, cached: 0.1, output: 10 },
  "gpt-6.1-terra": { input: 1, cached: 0.05, output: 5 },
  "gpt-6-luna": { input: 0.1, cached: 0.01, output: 0.5 },
  "gpt-5.5": { input: 5, cached: 0.5, output: 30 },
  "gpt-5.4": { input: 2.5, cached: 0.25, output: 15 },
  "gpt-5.4-mini": { input: 0.75, cached: 0.075, output: 4.5 },
  "gpt-5.4-nano": { input: 0.2, cached: 0.2, output: 1.25 }, // cached rate not published: charged as normal input
};
const TRANSCRIBE_PER_MINUTE: Record<string, number> = {
  "gpt-transcribe": 0.0045,
  "gpt-4o-mini-transcribe": 0.003,
  "gpt-4o-transcribe": 0.006,
  "whisper-1": 0.006,
};

/** The Responses API's built-in web search: $10 per 1,000 searches; the pages it reads are billed as input tokens. */
export const WEB_SEARCH_PER_CALL = 0.01;

/** Responses name dated snapshots ("gpt-5.4-mini-2026-03-17"): the longest matching name wins. */
function lookup<T>(table: Record<string, T>, model: string, dearest: T): T {
  const key = Object.keys(table)
    .filter((k) => model === k || model.startsWith(`${k}-`))
    .sort((a, b) => b.length - a.length)[0];
  if (!key) console.warn(`[ai-prices] no price for ${model}; counting it at the highest rate`);
  return key ? table[key] : dearest;
}

export function chatCostUsd(model: string, usage: { input: number; cached: number; output: number }) {
  const p = lookup(CHAT_PER_1M, model, CHAT_PER_1M["gpt-6.3-astra"]);
  return ((usage.input - usage.cached) * p.input + usage.cached * p.cached + usage.output * p.output) / 1_000_000;
}

export function transcribeCostUsd(model: string, seconds: number) {
  return (lookup(TRANSCRIBE_PER_MINUTE, model, Math.max(...Object.values(TRANSCRIBE_PER_MINUTE))) * seconds) / 60;
}
