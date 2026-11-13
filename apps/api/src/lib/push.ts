import * as webpush from "web-push";
import type { PushMessage } from "@orbit/shared";
import { env } from "./env";

export const pushEnabled = () => !!(env.vapidPublicKey && env.vapidPrivateKey);

if (pushEnabled()) webpush.setVapidDetails(env.vapidSubject, env.vapidPublicKey!, env.vapidPrivateKey!);

export interface Device {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** "ok", or "gone" when the browser revoked this subscription (uninstalled, permission removed). */
export type SendResult = "ok" | "gone" | "error";
type Sender = (device: Device, message: PushMessage) => Promise<SendResult>;

const realSender: Sender = async (device, message) => {
  try {
    await webpush.sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, JSON.stringify(message), {
      TTL: 60 * 60, // a reminder an hour late is no longer useful
      urgency: message.requireInteraction ? "high" : "normal",
    });
    return "ok";
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return "gone";
    console.error("[push] send failed", status ?? err);
    return "error";
  }
};

let sender: Sender = realSender;

/** Everything "sent" while testing, for assertions. */
export const testPushes: { endpoint: string; message: PushMessage }[] = [];

/** Tests replace the network call; pass null to restore. */
export function setPushSenderForTests(fake: Sender | null) {
  sender = fake ?? realSender;
}

export function sendPush(device: Device, message: PushMessage): Promise<SendResult> {
  if (env.isTest) testPushes.push({ endpoint: device.endpoint, message });
  return sender(device, message);
}
