import type { EmailContent } from "../emails/templates";
import { deliverMail } from "../lib/mailer";
import { getQueue, QUEUES } from "../lib/queue";

/** Queues an email (retried with backoff); sends inline when no queue is configured. */
export async function sendEmail(to: string, content: EmailContent) {
  const message = { to, ...content };
  const queue = getQueue(QUEUES.email);
  if (!queue) return deliverMail(message);
  await queue.add("send", message, {
    attempts: 5,
    backoff: { type: "exponential", delay: 10_000 },
    removeOnComplete: 1000,
    removeOnFail: 5000,
  });
}
