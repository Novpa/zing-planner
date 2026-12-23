import { env } from "../lib/env";

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Minimal, client-safe HTML wrapper shared by every email. */
function layout({ heading, body, cta }: { heading: string; body: string; cta?: { label: string; url: string } }) {
  return `<!doctype html>
<html><body style="margin:0;background:#f4f4f5;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#18181b">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
    <table role="presentation" width="100%" style="max-width:520px;background:#fff;border-radius:12px;border:1px solid #e4e4e7">
      <tr><td style="padding:28px">
        <p style="margin:0 0 20px;font-weight:600;color:#6366f1">⚡ Zing Planner</p>
        <h1 style="margin:0 0 12px;font-size:20px">${escape(heading)}</h1>
        <div style="font-size:14px;line-height:1.6;color:#3f3f46">${body}</div>
        ${
          cta
            ? `<p style="margin:24px 0 0"><a href="${cta.url}" style="display:inline-block;background:#6366f1;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:500">${escape(cta.label)}</a></p>`
            : ""
        }
      </td></tr>
    </table>
    <p style="font-size:12px;color:#a1a1aa;margin-top:16px">You can change email preferences in Zing Planner → Settings.</p>
  </td></tr></table>
</body></html>`;
}

export function inviteEmail({ name, inviteUrl, invitedBy, company, validFor }: { name: string; inviteUrl: string; invitedBy: string; company: string; validFor: string }): EmailContent {
  return {
    subject: `${invitedBy} invited you to ${company} on Zing Planner`,
    text: `Hi ${name},\n\n${invitedBy} invited you to join ${company} on Zing Planner. Set your password here (link valid for ${validFor}):\n${inviteUrl}\n`,
    html: layout({
      heading: `You're invited, ${name}`,
      body: `<p>${escape(invitedBy)} invited you to join <b>${escape(company)}</b> on Zing Planner, your team's home for tasks, calendar and time tracking.</p><p>The link is valid for ${validFor}.</p>`,
      cta: { label: "Set up my account", url: inviteUrl },
    }),
  };
}

export function passwordResetEmail({ name, resetUrl, sentBy, validFor }: { name: string; resetUrl: string; sentBy: string; validFor: string }): EmailContent {
  return {
    subject: "Set a new Zing Planner password",
    text: `Hi ${name},\n\n${sentBy} sent you a link to choose a new Zing Planner password (valid for ${validFor}):\n${resetUrl}\n\nYour current password keeps working until you set a new one. If you didn't ask for this, you can ignore this email.\n`,
    html: layout({
      heading: "Choose a new password",
      body: `<p>Hi ${escape(name)}, ${escape(sentBy)} sent you a link to choose a new Zing Planner password. It's valid for ${validFor}.</p><p>Your current password keeps working until you set a new one. If you didn't ask for this, you can ignore this email.</p>`,
      cta: { label: "Set a new password", url: resetUrl },
    }),
  };
}

export function reminderEmail({ title, whenText, path }: { title: string; whenText: string; path: string }): EmailContent {
  return {
    subject: `${title} ${whenText}`,
    text: `${title} ${whenText}.\n\nOpen in Zing Planner: ${env.webOrigin}${path}\n`,
    html: layout({ heading: title, body: `<p>${escape(whenText[0].toUpperCase() + whenText.slice(1))}.</p>`, cta: { label: "Open in Zing Planner", url: `${env.webOrigin}${path}` } }),
  };
}

export function taskAssignedEmail({ title, byName, taskId }: { title: string; byName: string; taskId: string }): EmailContent {
  const url = `${env.webOrigin}/tasks?task=${taskId}`;
  return {
    subject: `${byName} assigned you “${title}”`,
    text: `${byName} assigned you a task: ${title}\n\n${url}\n`,
    html: layout({ heading: "New task for you", body: `<p>${escape(byName)} assigned you <b>${escape(title)}</b>.</p>`, cta: { label: "View task", url } }),
  };
}

export function donorResearchEmail({ heading, summary, runId }: { heading: string; summary: string; runId: string }): EmailContent {
  const url = `${env.webOrigin}/donors/runs/${runId}`;
  return {
    subject: `${heading}: ${summary}`,
    text: `${heading}: ${summary}\n\nOpen it in Zing Planner: ${url}\n`,
    html: layout({ heading, body: `<p>${escape(summary)}.</p>`, cta: { label: "Review in Zing Planner", url } }),
  };
}

export interface DigestItem {
  label: string;
  meta?: string;
}

export function digestEmail({
  name,
  dateText,
  overdue,
  dueToday,
  events,
}: {
  name: string;
  dateText: string;
  overdue: DigestItem[];
  dueToday: DigestItem[];
  events: DigestItem[];
}): EmailContent {
  const section = (title: string, items: DigestItem[], color = "#18181b") =>
    items.length
      ? `<p style="margin:18px 0 6px;font-weight:600;color:${color}">${title} (${items.length})</p><ul style="margin:0;padding-left:18px">${items
          .map((i) => `<li>${escape(i.label)}${i.meta ? ` <span style="color:#71717a">· ${escape(i.meta)}</span>` : ""}</li>`)
          .join("")}</ul>`
      : "";
  const textSection = (title: string, items: DigestItem[]) =>
    items.length ? `${title}:\n${items.map((i) => `  - ${i.label}${i.meta ? ` (${i.meta})` : ""}`).join("\n")}\n\n` : "";

  return {
    subject: `Your day: ${dueToday.length} due, ${events.length} on the calendar${overdue.length ? `, ${overdue.length} overdue` : ""}`,
    text: `Good morning ${name}! Here's ${dateText}.\n\n${textSection("Overdue", overdue)}${textSection("Due today", dueToday)}${textSection("Schedule", events)}${env.webOrigin}\n`,
    html: layout({
      heading: `Good morning, ${name}`,
      body: `<p>Here's your plan for ${escape(dateText)}.</p>${section("Overdue", overdue, "#dc2626")}${section("Due today", dueToday)}${section("Schedule", events)}`,
      cta: { label: "Open Today", url: env.webOrigin },
    }),
  };
}
