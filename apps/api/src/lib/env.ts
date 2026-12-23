import fs from "node:fs";
import path from "node:path";

function readPrivateKey(): string | undefined {
  const file = process.env.JAAS_PRIVATE_KEY_FILE;
  if (file) {
    // A wrong path only switches video calls off; it shouldn't stop the whole API.
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      if (!process.env.JAAS_PRIVATE_KEY) {
        console.warn(`[calls] JAAS_PRIVATE_KEY_FILE not found at ${file}: video calls are disabled`);
        return undefined;
      }
      console.warn(`[calls] JAAS_PRIVATE_KEY_FILE not found at ${file}: using JAAS_PRIVATE_KEY instead`);
    }
  }
  return process.env.JAAS_PRIVATE_KEY?.replace(/\\n/g, "\n") || undefined;
}

/** URL settings pasted into dashboards often carry stray spaces or a trailing slash. */
function url(value: string | undefined): string | undefined {
  const v = value?.trim().replace(/\/+$/, "");
  return v || undefined;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env var ${name}`);
  return value;
}

const webOrigin = url(process.env.WEB_ORIGIN) ?? "http://localhost:3100";

export const env = {
  port: Number(process.env.PORT ?? 4100),
  /** The web app's main address: every link Zing Planner sends (emails, invites, Google) uses it. */
  webOrigin,
  /** Every address the web app may be opened from (the main one, plus e.g. an old domain while people move). */
  webOrigins: [webOrigin, ...(process.env.EXTRA_WEB_ORIGINS ?? "").split(",").map((o) => url(o))].filter(
    (o, i, all): o is string => !!o && all.indexOf(o) === i,
  ),
  jwtAccessSecret: required("JWT_ACCESS_SECRET"),
  jwtRefreshSecret: required("JWT_REFRESH_SECRET"),
  isProd: process.env.NODE_ENV === "production",
  isTest: process.env.NODE_ENV === "test",
  /** Without Redis, background jobs fall back to in-process timers. */
  redisUrl: process.env.REDIS_URL,
  /** Without SMTP, emails are printed to the console. */
  smtpUrl: process.env.SMTP_URL,
  mailFrom: process.env.MAIL_FROM ?? "Zing Planner <no-reply@zingplanner.local>",
  /** AI assistant (OpenAI); the feature is hidden when no key is set. */
  openaiApiKey: process.env.OPENAI_API_KEY || undefined,
  /** Tried in order; a model that fails or stalls is skipped for a while. */
  openaiModels: [
    process.env.OPENAI_MODEL || "gpt-5.4-mini",
    ...(process.env.OPENAI_FALLBACK_MODELS ?? "gpt-5.4-nano").split(",").map((m) => m.trim()),
  ].filter((m, i, all) => m && all.indexOf(m) === i),
  /** For reviews, strategy documents and "Think harder" (several times the price; the usual models are the fallback). */
  openaiDeepModel: process.env.OPENAI_DEEP_MODEL?.trim() || "gpt-5.4",
  /** Weekly donor research (web search): OpenAI's flagship, thinking hard; the deep model is the fallback. */
  openaiResearchModel: process.env.OPENAI_RESEARCH_MODEL?.trim() || "gpt-6.3-astra",
  openaiResearchEffort: (["low", "medium", "high", "xhigh", "max"] as const).find((e) => e === process.env.OPENAI_RESEARCH_EFFORT?.trim()) ?? "high",
  /** Speech to text for the mic button, tried in order (gpt-4o-mini-transcribe shuts down 2027-02-26). */
  openaiTranscribeModels: [process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-transcribe", "gpt-4o-mini-transcribe"].filter((m, i, all) => all.indexOf(m) === i),
  /** Files in table cells (Cloudflare R2, S3-compatible); the Files column is hidden until all four are set. */
  r2: {
    accountId: process.env.R2_ACCOUNT_ID || undefined,
    accessKeyId: process.env.R2_ACCESS_KEY_ID || undefined,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || undefined,
    bucket: process.env.R2_BUCKET || undefined,
  },
  /** Google Calendar sync; the integration is hidden until both are set. */
  googleClientId: process.env.GOOGLE_CLIENT_ID || undefined,
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || undefined,
  /** Public HTTPS origin Google can reach for push notifications; without it Zing Planner polls. */
  googleWebhookBaseUrl: url(process.env.GOOGLE_WEBHOOK_BASE_URL),
  /** Web Push (system notifications on phones and laptops); hidden until both keys are set. */
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY?.trim() || undefined,
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY?.trim() || undefined,
  vapidSubject: process.env.VAPID_SUBJECT?.trim() || "mailto:no-reply@zingplanner.com",
  /** 32-byte key (base64) for encrypting third-party tokens at rest. */
  tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY || undefined,
  /** 8x8 Jitsi-as-a-Service video calls; hidden until all three are set. */
  jaasAppId: process.env.JAAS_APP_ID || undefined,
  /** The API key id from the JaaS console ("vpaas-magic-cookie-…/abc123", or just the part after the slash). */
  jaasKeyId: process.env.JAAS_API_KEY_ID || undefined,
  /** The matching RSA private key (PEM). Newlines may be written as \n; or use JAAS_PRIVATE_KEY_FILE. */
  jaasPrivateKey: readPrivateKey(),
  /** Where browser-recorded calls are stored (relative paths: from apps/api). Keep it on a backed-up disk (or sync it to B2/R2). */
  recordingsDir: path.resolve(process.env.RECORDINGS_DIR || "storage/recordings"),
  /** Images in notes. Defaults next to the recordings (so on the same volume in production). */
  noteFilesDir: path.resolve(process.env.NOTE_FILES_DIR || path.join(path.dirname(path.resolve(process.env.RECORDINGS_DIR || "storage/recordings")), "note-files")),
  /** Set DISABLE_WORKERS=1 to run the API without background jobs (e.g. when a separate worker runs them). */
  runWorkers: process.env.DISABLE_WORKERS !== "1",
};
