import { z } from "zod";
import type { NotificationPayloads } from "./notifications";

/** Kinds of funder the weekly research looks for (organisations only: no private individuals). */
export const DONOR_ORG_TYPES = {
  foundation: "Foundation",
  grant_programme: "Grant programme",
  corporate: "Company giving (CSR)",
  government: "Government fund",
  multilateral: "Multilateral / international fund",
  ngo: "Other NGO or network",
} as const;
export type DonorOrgType = keyof typeof DONOR_ORG_TYPES;
export const DONOR_ORG_TYPE_KEYS = Object.keys(DONOR_ORG_TYPES) as DonorOrgType[];

export const DONOR_WEEKLY_MAX = 30;

/** The Organisation profile note's headings. Research waits until the required ones say something. */
export const PROFILE_SECTIONS = [
  { heading: "Overview", hint: "Who you are, in a few sentences.", required: false },
  { heading: "Mission", hint: "What you exist to do.", required: true },
  { heading: "Vision", hint: "The change you want to see.", required: false },
  { heading: "Values", hint: "What guides how you work.", required: false },
  { heading: "Programmes", hint: "Your main programmes or projects.", required: false },
  { heading: "Where we work", hint: "Countries, regions or cities.", required: false },
  { heading: "Who we serve", hint: "The people or communities you work with.", required: false },
  { heading: "Funding needs", hint: "What you're raising money for, how much, and by when.", required: true },
  { heading: "Past and current funders", hint: "Who has funded you, so Zing can find similar ones (and skip them).", required: false },
  { heading: "Funders we won't accept", hint: "One per line, e.g. tobacco, weapons, political parties.", required: false },
] as const;

/** A new Organisation profile: each heading with its hint to replace. */
export const profileTemplate = () => PROFILE_SECTIONS.map((s) => `# ${s.heading}\n\n${s.hint}`).join("\n\n");

/**
 * The profile's text split by its headings (Note.text keeps each block on its own line). A section
 * still showing only its hint counts as empty.
 */
export function profileSections(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let current: string | null = null;
  const headings = new Map(PROFILE_SECTIONS.map((s) => [s.heading.toLowerCase(), s]));
  for (const line of text.split("\n")) {
    const section = headings.get(line.trim().replace(/^#+\s*/, "").toLowerCase());
    if (section) {
      current = section.heading;
      out[current] = "";
      continue;
    }
    if (current) out[current] = `${out[current]}\n${line}`.trim();
  }
  for (const s of PROFILE_SECTIONS) if (out[s.heading] === s.hint) out[s.heading] = "";
  return out;
}

export const missingProfileSections = (text: string) => {
  const sections = profileSections(text);
  return PROFILE_SECTIONS.filter((s) => s.required && !sections[s.heading]).map((s) => s.heading);
};

// ---------- Settings

export const donorSetupSchema = z.object({ spaceId: z.string().min(1) });

export const donorSettingsSchema = z.object({
  enabled: z.boolean(),
  /** More notes Zing reads after the profile: a strategy document, an annual report… */
  extraNoteIds: z.array(z.string().min(1)).max(10),
  /** The strategy document Zing suggests updates to (none: research only). */
  strategyNoteId: z.string().min(1).nullable(),
  orgTypes: z.array(z.enum(DONOR_ORG_TYPE_KEYS as [DonorOrgType, ...DonorOrgType[]])).min(1, "Pick at least one kind of funder"),
  regions: z.array(z.string().trim().min(1).max(60)).max(20),
  focus: z.string().trim().max(1000),
  grantSize: z.string().trim().max(100),
  weeklyLimit: z.number().int().min(5).max(DONOR_WEEKLY_MAX),
  /** Monday = 0 … Sunday = 6, at this hour in the company's timezone. */
  weekday: z.number().int().min(0).max(6),
  hour: z.number().int().min(0).max(23),
});
export type DonorSettingsInput = z.infer<typeof donorSettingsSchema>;

export interface DonorSettingsDTO extends DonorSettingsInput {
  spaceId: string;
  profileNoteId: string;
  tableId: string;
  /** Who Zing acts as (the admin who set it up). */
  runAs: { id: string; name: string } | null;
  /** Required profile headings that are still empty: research waits for them. */
  missingProfile: string[];
  nextRunAt: string | null;
}

export type DonorRunStatus = "running" | "done" | "failed" | "skipped";
export type DonorDecision = "pending" | "approved" | "rejected";

export interface DonorRunDTO {
  id: string;
  status: DonorRunStatus;
  startedAt: string;
  finishedAt: string | null;
  added: number;
  updated: number;
  costUsd: number;
  error: string | null;
  /** A suggested strategy update, if there was one. */
  decision: DonorDecision | null;
  proposalSummary: string | null;
}

export interface DonorRunDetailDTO extends DonorRunDTO {
  /** The rows this run added or changed. */
  rows: { rowId: string; name: string; added: boolean }[];
  proposalMarkdown: string | null;
  /** The strategy note's text when Zing wrote the proposal, and now (if someone edited it since, approving replaces those edits). */
  baseText: string | null;
  currentText: string | null;
  strategyNoteId: string | null;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
}

export const approveProposalSchema = z.object({ markdown: z.string().trim().min(1).max(100_000).optional() });

export interface DonorOverviewDTO {
  settings: DonorSettingsDTO | null;
  runs: DonorRunDTO[];
}

/** "Fill with Zing": a draft of the Organisation profile from notes the admin picked. */
export const profileDraftSchema = z.object({ noteIds: z.array(z.string().min(1)).min(1).max(10) });
export const profileApplySchema = z.object({ markdown: z.string().trim().min(1).max(100_000) });

// ---------- What the research returns, and the checks on it

/** A contact fact and the page it was read from. */
export interface SourcedFact {
  value: string;
  source_url: string;
}

/** One funder as the model reports it (before checking). */
export interface RawProspect {
  name: string;
  type: DonorOrgType;
  country: string;
  website: string;
  contact_person: SourcedFact | null;
  email: SourcedFact | null;
  phone: SourcedFact | null;
  address: SourcedFact | null;
  focus_areas: string[];
  typical_grant: string | null;
  deadline: string | null;
  why_match: string;
  fit_score: number;
  sources: string[];
}

/** A funder after checking: contact facts only where a page the search really visited says so. */
export interface Prospect {
  name: string;
  type: DonorOrgType;
  country: string;
  website: string;
  contactPerson: string;
  email: string;
  phone: string;
  address: string;
  focusAreas: string;
  typicalGrant: string;
  deadline: string | null;
  whyMatch: string;
  fitScore: number;
  sources: string[];
}

/** For comparing links: no #fragment, tracking parameters, "www." or trailing slash; host in lower case. */
export function normalizeUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(key)) url.searchParams.delete(key);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const path = url.pathname.replace(/\/+$/, "");
    return `${host}${path}${url.search}`;
  } catch {
    return null;
  }
}

/** The organisation's own site, for spotting the same funder again. */
export const websiteDomain = (raw: string) => normalizeUrl(raw)?.split("/")[0] ?? null;

const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const clean = (s: string | null | undefined, max = 500) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * The research's results, checked. A phone, email, address or contact person stays only if its page
 * is one the web search actually returned or opened (`seen`); otherwise it's left empty rather than
 * trusted. Funders without a working website or any checked source are dropped, as are ones matching
 * the profile's "Funders we won't accept" lines.
 */
export function verifyProspects(raw: RawProspect[], seen: Iterable<string>, excluded: string[] = []): Prospect[] {
  const visited = new Set([...seen].map(normalizeUrl).filter((u): u is string => !!u));
  const checked = (url: string) => {
    const n = normalizeUrl(url);
    return !!n && visited.has(n);
  };
  const fact = (f: SourcedFact | null) => (f && clean(f.value) && checked(f.source_url) ? clean(f.value) : "");
  const banned = excluded.map((e) => e.toLowerCase().replace(/^[-*•\s]+/, "").trim()).filter((e) => e.length >= 3);

  const out: Prospect[] = [];
  for (const p of raw) {
    const name = clean(p.name, 200);
    if (!name || !websiteDomain(p.website)) continue;
    const sources = [...new Set(p.sources.filter(checked).map((u) => u.trim()))];
    if (!checked(p.website) && sources.length === 0) continue;
    const words = `${name} ${p.why_match} ${p.focus_areas.join(" ")}`.toLowerCase();
    if (banned.some((b) => words.includes(b))) continue;

    const email = fact(p.email).toLowerCase().replace(/^mailto:/, "");
    const phone = fact(p.phone);
    out.push({
      name,
      type: p.type in DONOR_ORG_TYPES ? p.type : "foundation",
      country: clean(p.country, 100),
      website: p.website.trim(),
      contactPerson: fact(p.contact_person),
      email: EMAIL.test(email) ? email : "",
      phone: (phone.match(/\d/g)?.length ?? 0) >= 7 ? phone.replace(/[^\d+()\-.\s/ext]/gi, "").trim().slice(0, 50) : "",
      address: fact(p.address),
      focusAreas: p.focus_areas.map((f) => clean(f, 60)).filter(Boolean).join(", "),
      typicalGrant: clean(p.typical_grant, 100),
      deadline: p.deadline && /^\d{4}-\d{2}-\d{2}$/.test(p.deadline) ? p.deadline : null,
      whyMatch: clean(p.why_match, 2000),
      fitScore: Math.min(10, Math.max(1, Math.round(Number(p.fit_score) || 1))),
      sources: checked(p.website) && !sources.includes(p.website.trim()) ? [p.website.trim(), ...sources] : sources,
    });
  }
  return out;
}

/** How a funder is recognised again: its website's domain, and its name with country (rows the team added may have no website). */
export function prospectKeys(p: { website: string; name: string; country: string }): string[] {
  const domain = websiteDomain(p.website);
  const name = p.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return [...(domain ? [`site:${domain}`] : []), ...(name ? [`name:${name}|${p.country.toLowerCase().trim()}`] : [])];
}

/** "12 new funders, 3 updated · strategy update to review" (or why it didn't run). */
export function donorSummary(r: NotificationPayloads["donors.ready"]) {
  if (r.status !== "done") return r.message ?? "Open it to see why.";
  const found = r.added || r.updated ? [r.added && `${r.added} new funder${r.added === 1 ? "" : "s"}`, r.updated && `${r.updated} updated`].filter(Boolean).join(", ") : "No new funders this week";
  return r.proposal ? `${found} · strategy update to review` : found;
}
