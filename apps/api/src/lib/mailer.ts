import nodemailer, { type Transporter } from "nodemailer";
import { env } from "./env";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Emails "sent" during tests land here instead of SMTP. */
export const testOutbox: MailMessage[] = [];

let transport: Transporter | null = null;

/** Actually sends one email. Call through email.service so it's queued and retried. */
export async function deliverMail(message: MailMessage) {
  if (env.isTest) {
    testOutbox.push(message);
    return;
  }
  if (!env.smtpUrl) {
    console.log(`[mail] to=${message.to} subject="${message.subject}"\n${message.text}\n`);
    return;
  }
  transport ??= nodemailer.createTransport(env.smtpUrl);
  await transport.sendMail({ from: env.mailFrom, ...message });
}
