import type { AiBudgetDTO, AiUsageMonthDTO } from "@orbit/shared";
import { chatCostUsd, transcribeCostUsd, WEB_SEARCH_PER_CALL } from "../lib/ai-prices";
import { HttpError } from "../lib/http";
import { prisma } from "../lib/prisma";
import { asSystem } from "../lib/tenant";

/** Budgets follow OpenAI's billing: calendar months in UTC. */
export const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);

/** Above this share of the budget, admins are warned and Zing stops switching to the stronger model. */
export const BUDGET_WARNING = 0.8;

type Entry =
  | { kind: "chat"; model: string; input: number; cached: number; output: number }
  | { kind: "transcribe"; model: string; seconds: number }
  /** Donor research: its model tokens, and its web searches (kept apart from Zing's questions). */
  | { kind: "research"; model: string; input: number; cached: number; output: number }
  | { kind: "search"; calls: number };

/** Adds one question's (or recording's, or research run's) cost to the company's month. Never fails the user's request. */
export async function recordUsage(companyId: string, entry: Entry) {
  const costUsd =
    entry.kind === "chat" || entry.kind === "research"
      ? chatCostUsd(entry.model, entry)
      : entry.kind === "search"
        ? entry.calls * WEB_SEARCH_PER_CALL
        : transcribeCostUsd(entry.model, entry.seconds);
  const counts =
    entry.kind === "chat" || entry.kind === "research"
      ? { inputTokens: BigInt(entry.input), cachedTokens: BigInt(entry.cached), outputTokens: BigInt(entry.output) }
      : entry.kind === "transcribe"
        ? { audioSeconds: Math.round(entry.seconds) }
        : {};
  const model = entry.kind === "search" ? "web-search" : entry.kind === "research" ? `research:${entry.model}` : entry.model;
  const requests = entry.kind === "search" ? entry.calls : 1;
  const month = monthKey();
  try {
    await asSystem(() =>
      prisma.aiUsage.upsert({
        where: { companyId_month_model: { companyId, month, model } },
        create: { companyId, month, model, kind: entry.kind, requests, costUsd, ...counts },
        update: {
          requests: { increment: requests },
          costUsd: { increment: costUsd },
          ...Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, { increment: v }])),
        },
      }),
    );
  } catch (err) {
    console.error("[ai-usage] couldn't record usage", err);
  }
}

export async function budget(companyId: string): Promise<AiBudgetDTO> {
  const [company, spent] = await asSystem(() =>
    Promise.all([
      prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { aiBudgetUsd: true } }),
      prisma.aiUsage.aggregate({ where: { companyId, month: monthKey() }, _sum: { costUsd: true } }),
    ]),
  );
  const usedUsd = spent._sum.costUsd ?? 0;
  const limitUsd = company.aiBudgetUsd;
  const state = limitUsd === null ? "ok" : usedUsd >= limitUsd ? "reached" : usedUsd >= limitUsd * BUDGET_WARNING ? "warning" : "ok";
  return { state, usedUsd, limitUsd };
}

/** Before any paid call: refuses once the company has used this month's budget. */
export async function assertWithinBudget(companyId: string) {
  const b = await budget(companyId);
  if (b.state === "reached") {
    throw new HttpError(429, "Zing has used this month's AI budget for your company. It's back on the 1st, or ask your admin about raising the limit.", "ai_budget_reached");
  }
  return b;
}

/** The last `months` months, newest first (months with no use included as zero), for the platform console. */
export async function usageHistory(companyId: string, months = 6): Promise<AiUsageMonthDTO[]> {
  const now = new Date();
  const keys = Array.from({ length: months }, (_, i) => monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  const rows = await asSystem(() => prisma.aiUsage.findMany({ where: { companyId, month: { in: keys } } }));
  return keys.map((month) => {
    const mine = rows.filter((r) => r.month === month);
    return {
      month,
      costUsd: mine.reduce((sum, r) => sum + r.costUsd, 0),
      questions: mine.filter((r) => r.kind === "chat").reduce((sum, r) => sum + r.requests, 0),
      recordings: mine.filter((r) => r.kind === "transcribe").reduce((sum, r) => sum + r.requests, 0),
      models: mine.map((r) => ({ model: r.model, costUsd: r.costUsd, requests: r.requests })).sort((a, b) => b.costUsd - a.costUsd),
    };
  });
}
