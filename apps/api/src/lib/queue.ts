import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "./env";

export const QUEUES = {
  email: "orbit-email",
  scheduler: "orbit-scheduler",
  google: "orbit-google",
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

let connection: IORedis | null = null;
const queues = new Map<QueueName, Queue>();

/** Shared Redis connection, or null when Redis isn't configured (tests, minimal dev). */
export function redisConnection(): IORedis | null {
  if (!env.redisUrl || env.isTest) return null;
  connection ??= new IORedis(env.redisUrl, { maxRetriesPerRequest: null }); // required by BullMQ workers
  return connection;
}

export function getQueue(name: QueueName): Queue | null {
  const conn = redisConnection();
  if (!conn) return null;
  if (!queues.has(name)) queues.set(name, new Queue(name, { connection: conn }));
  return queues.get(name)!;
}

export async function closeQueues() {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
  connection?.disconnect();
  connection = null;
}
