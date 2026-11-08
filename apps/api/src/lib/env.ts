function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env var ${name}`);
  return value;
}

export const env = {
  port: Number(process.env.PORT ?? 4100),
  webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:3100",
  jwtAccessSecret: required("JWT_ACCESS_SECRET"),
  jwtRefreshSecret: required("JWT_REFRESH_SECRET"),
  isProd: process.env.NODE_ENV === "production",
  isTest: process.env.NODE_ENV === "test",
  /** Without Redis, background jobs fall back to in-process timers. */
  redisUrl: process.env.REDIS_URL,
  /** Without SMTP, emails are printed to the console. */
  smtpUrl: process.env.SMTP_URL,
  mailFrom: process.env.MAIL_FROM ?? "Orbit <no-reply@orbit.local>",
  /** AI assistant; the feature is hidden when no key is set. */
  geminiApiKey: process.env.GEMINI_API_KEY || undefined,
  /** Tried in order; a model that fails or stalls is skipped for a while. */
  geminiModels: [
    process.env.GEMINI_MODEL || "gemini-3-flash-preview",
    ...(process.env.GEMINI_FALLBACK_MODELS ?? "gemini-3.5-flash-lite").split(",").map((m) => m.trim()),
  ].filter((m, i, all) => m && all.indexOf(m) === i),
  /** Google Calendar sync; the integration is hidden until both are set. */
  googleClientId: process.env.GOOGLE_CLIENT_ID || undefined,
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || undefined,
  /** Public HTTPS origin Google can reach for push notifications; without it Orbit polls. */
  googleWebhookBaseUrl: process.env.GOOGLE_WEBHOOK_BASE_URL || undefined,
  /** 32-byte key (base64) for encrypting third-party tokens at rest. */
  tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY || undefined,
  /** Set DISABLE_WORKERS=1 to run the API without background jobs (e.g. when a separate worker runs them). */
  runWorkers: process.env.DISABLE_WORKERS !== "1",
};
