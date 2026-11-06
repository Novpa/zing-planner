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
  /** Set DISABLE_WORKERS=1 to run the API without background jobs (e.g. when a separate worker runs them). */
  runWorkers: process.env.DISABLE_WORKERS !== "1",
};
