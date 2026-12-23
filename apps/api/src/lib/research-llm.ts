import OpenAI, { APIError } from "openai";
import type { Response } from "openai/resources/responses/responses";
import { env } from "./env";
import type { LlmUsage } from "./llm";

/** A JSON answer to one long piece of work (donor research, a strategy draft), optionally searching the web. */
export interface ResearchRequest {
  instructions: string;
  input: string;
  /** JSON Schema for the answer (strict: every property listed in `required`, no extra properties). */
  schema: { name: string; schema: Record<string, unknown> };
  webSearch?: boolean;
  /** How hard the model thinks: the weekly research uses the configured effort, quicker jobs less. */
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
}

export interface ResearchResult {
  data: unknown;
  /** Every page the web search returned or opened, and every page the answer cites. */
  sources: string[];
  usage: LlmUsage;
  /** Billable web searches. */
  searches: number;
}

export interface Researcher {
  research(req: ResearchRequest): Promise<ResearchResult>;
}

/** Research reads many pages and thinks for a while. */
const RESEARCH_TIMEOUT_MS = 20 * 60_000;

/** The pages behind a response: search results, opened pages and citations. */
export function responseSources(response: Pick<Response, "output">): string[] {
  const urls = new Set<string>();
  for (const item of response.output) {
    if (item.type === "web_search_call") {
      const action = item.action;
      if (action?.type === "search") action.sources?.forEach((s) => urls.add(s.url));
      else if (action?.type === "open_page" && action.url) urls.add(action.url);
      else if (action?.type === "find_in_page" && action.url) urls.add(action.url);
    } else if (item.type === "message") {
      for (const part of item.content)
        if (part.type === "output_text") for (const a of part.annotations) if (a.type === "url_citation") urls.add(a.url);
    }
  }
  return [...urls];
}

/** OpenAI's Responses API, which has the built-in web search (Chat Completions doesn't). */
class OpenAiResearcher implements Researcher {
  private ai: OpenAI;
  constructor(apiKey: string) {
    this.ai = new OpenAI({ apiKey, maxRetries: 1, timeout: RESEARCH_TIMEOUT_MS });
  }

  async research({ instructions, input, schema, webSearch, effort = env.openaiResearchEffort }: ResearchRequest): Promise<ResearchResult> {
    // The flagship first; if this key can't use it (or it fails), the usual strong model.
    const models = [env.openaiResearchModel, env.openaiDeepModel].filter((m, i, all) => all.indexOf(m) === i);
    let response: Response | undefined;
    let model = models[0];
    for (const [i, m] of models.entries()) {
      model = m;
      try {
        response = await this.ai.responses.create({
          model,
          instructions,
          input,
          reasoning: { effort },
          ...(webSearch && { tools: [{ type: "web_search" as const, search_context_size: "high" as const }], include: ["web_search_call.action.sources" as const] }),
          text: { format: { type: "json_schema", name: schema.name, schema: schema.schema, strict: true } },
        });
        break;
      } catch (err) {
        if (i === models.length - 1 || !(err instanceof APIError) || (err.status !== undefined && err.status < 400)) throw err;
        console.warn(`[research] ${model} failed (${err.status ?? "network"}), trying ${models[i + 1]}`);
      }
    }
    if (!response) throw new Error("No research model answered");
    if (response.status === "incomplete") throw new Error(`The research stopped early (${response.incomplete_details?.reason ?? "unknown reason"})`);
    const usage = response.usage;
    const searches =
      response.tool_usage?.web_search?.num_requests ??
      response.output.filter((i) => i.type === "web_search_call" && i.action?.type === "search").length;
    return {
      data: JSON.parse(response.output_text || "null"),
      sources: responseSources(response),
      usage: {
        model: response.model || model,
        input: usage?.input_tokens ?? 0,
        cached: usage?.input_tokens_details?.cached_tokens ?? 0,
        output: usage?.output_tokens ?? 0,
      },
      searches,
    };
  }
}

let override: Researcher | null | undefined;
let client: Researcher | null = null;

/** The configured researcher, or null when no OpenAI key is set. */
export function getResearcher(): Researcher | null {
  if (override !== undefined) return override;
  if (!env.openaiApiKey) return null;
  client ??= new OpenAiResearcher(env.openaiApiKey);
  return client;
}

/** Tests: plug in a scripted fake (or null to simulate "not configured"). */
export function setResearcherForTests(fake: Researcher | null | undefined) {
  override = fake;
}
