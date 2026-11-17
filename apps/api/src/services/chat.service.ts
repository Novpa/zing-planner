import { Prisma } from "@prisma/client";
import type { z } from "zod";
import {
  extractMentionIds,
  plainMessageText,
  type ChannelDTO,
  type createChannelSchema,
  type listMessagesQuerySchema,
  type MessageDTO,
} from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { currentCompanyId } from "../lib/tenant";
import { HttpError, notFound } from "../lib/http";
import type { AccessClaims } from "../lib/tokens";
import { emitToChannel, emitToUser, joinChannelRoom, leaveChannelRoom, onlineUserIds } from "../lib/realtime";
import { messageInclude, toMessageDTO } from "../mappers/chat.mapper";
import { notify } from "./notifications.service";

type ListQuery = z.output<typeof listMessagesQuerySchema>;
type CreateChannelInput = z.output<typeof createChannelSchema>;
const DEFAULT_CHANNEL = { name: "general", topic: "Company-wide announcements and chatter" };

const channelInclude = {
  members: { include: { user: { select: { id: true, name: true, avatarColor: true } } } },
  _count: { select: { members: true } },
} satisfies Prisma.ChannelInclude;
type ChannelWithMembers = Prisma.ChannelGetPayload<{ include: typeof channelInclude }>;

function toChannelDTO(c: ChannelWithMembers, me: string, unread: Map<string, number>): ChannelDTO {
  const mine = c.members.find((m) => m.userId === me);
  const other = c.type === "DIRECT" ? (c.members.find((m) => m.userId !== me)?.user ?? null) : null;
  return {
    id: c.id,
    type: c.type,
    name: c.type === "DIRECT" ? (other?.name ?? "Unknown") : c.name!,
    topic: c.topic,
    isDefault: c.isDefault,
    otherUser: other,
    memberCount: c._count.members,
    joined: !!mine,
    unreadCount: unread.get(c.id) ?? 0,
    lastMessageAt: c.lastMessageAt.toISOString(),
    lastReadAt: mine?.lastReadAt.toISOString() ?? null,
  };
}

async function unreadCounts(userId: string): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<{ channelId: string; count: number }[]>`
    SELECT m."channelId", COUNT(*)::int AS count
    FROM "Message" m
    JOIN "ChannelMember" cm ON cm."channelId" = m."channelId" AND cm."userId" = ${userId}
    WHERE m."createdAt" > cm."lastReadAt" AND m."authorId" <> ${userId} AND m."deletedAt" IS NULL
    GROUP BY m."channelId"`;
  return new Map(rows.map((r) => [r.channelId, r.count]));
}

/** Makes sure #general exists and the user belongs to every default channel. */
export async function ensureDefaultMemberships(userId: string) {
  if (!(await prisma.channel.findFirst({ where: { isDefault: true } }))) {
    await prisma.channel.upsert({
      where: { companyId_name: { companyId: currentCompanyId(), name: DEFAULT_CHANNEL.name } },
      create: { type: "PUBLIC", ...DEFAULT_CHANNEL, isDefault: true },
      update: { isDefault: true },
    });
  }
  const missing = await prisma.channel.findMany({ where: { isDefault: true, members: { none: { userId } } }, select: { id: true } });
  if (!missing.length) return;
  await prisma.channelMember.createMany({ data: missing.map((c) => ({ channelId: c.id, userId })), skipDuplicates: true });
  missing.forEach((c) => joinChannelRoom(userId, c.id));
}

async function loadChannel(id: string, auth: AccessClaims) {
  const channel = await prisma.channel.findUnique({ where: { id }, include: channelInclude });
  // A DM you're not part of doesn't exist as far as you're concerned.
  if (!channel || (channel.type === "DIRECT" && !channel.members.some((m) => m.userId === auth.sub))) throw notFound("Channel");
  return channel;
}

async function assertMember(auth: AccessClaims, channelId: string) {
  const channel = await loadChannel(channelId, auth);
  if (!channel.members.some((m) => m.userId === auth.sub)) throw new HttpError(403, "Join this channel first", "not_a_member");
  return channel;
}

export async function listChannels(auth: AccessClaims): Promise<ChannelDTO[]> {
  const [channels, unread] = await Promise.all([
    ensureDefaultMemberships(auth.sub).then(() => prisma.channel.findMany({ where: { members: { some: { userId: auth.sub } } }, include: channelInclude })),
    unreadCounts(auth.sub),
  ]);
  return channels.map((c) => toChannelDTO(c, auth.sub, unread));
}

export async function browseChannels(auth: AccessClaims): Promise<ChannelDTO[]> {
  const channels = await prisma.channel.findMany({ where: { type: "PUBLIC" }, include: channelInclude, orderBy: { name: "asc" } });
  return channels.map((c) => toChannelDTO(c, auth.sub, new Map()));
}

export async function getChannel(auth: AccessClaims, id: string): Promise<ChannelDTO> {
  const [channel, unread] = await Promise.all([loadChannel(id, auth), unreadCounts(auth.sub)]);
  return toChannelDTO(channel, auth.sub, unread);
}

export async function createChannel(auth: AccessClaims, { name, topic }: CreateChannelInput) {
  if (await prisma.channel.findUnique({ where: { companyId_name: { companyId: currentCompanyId(), name } } })) throw new HttpError(409, `#${name} already exists`, "channel_exists");
  const channel = await prisma.channel.create({
    data: { type: "PUBLIC", name, topic: topic ?? null, createdById: auth.sub, members: { create: { userId: auth.sub } } },
    include: channelInclude,
  });
  joinChannelRoom(auth.sub, channel.id);
  return toChannelDTO(channel, auth.sub, new Map());
}

export async function join(auth: AccessClaims, channelId: string) {
  const channel = await loadChannel(channelId, auth);
  if (channel.type !== "PUBLIC") throw new HttpError(400, "You can't join a direct message", "not_public");
  await prisma.channelMember.upsert({
    where: { channelId_userId: { channelId, userId: auth.sub } },
    create: { channelId, userId: auth.sub },
    update: {},
  });
  joinChannelRoom(auth.sub, channelId);
  emitToChannel(channelId, "channel:updated", { channelId });
  return getChannel(auth, channelId);
}

export async function leave(auth: AccessClaims, channelId: string) {
  const channel = await assertMember(auth, channelId);
  if (channel.type !== "PUBLIC") throw new HttpError(400, "You can't leave a direct message", "not_public");
  if (channel.isDefault) throw new HttpError(400, `Everyone stays in #${channel.name}`, "default_channel");
  await prisma.channelMember.delete({ where: { channelId_userId: { channelId, userId: auth.sub } } });
  leaveChannelRoom(auth.sub, channelId);
  emitToChannel(channelId, "channel:updated", { channelId });
}

/** Returns the one DM between the caller and `userId`, creating it on first use. */
export async function openDm(auth: AccessClaims, userId: string): Promise<ChannelDTO> {
  if (userId === auth.sub) throw new HttpError(400, "You can't message yourself", "self_dm");
  const dmKey = [auth.sub, userId].sort().join(":");
  // Usually the DM already exists, so look it up alongside the other reads instead of always attempting a create.
  const [other, existing, unread] = await Promise.all([
    prisma.user.findFirst({ where: { id: userId, active: true }, select: { id: true } }),
    prisma.channel.findUnique({ where: { dmKey }, include: channelInclude }),
    unreadCounts(auth.sub),
  ]);
  if (!other) throw notFound("User");
  let channel = existing;
  if (!channel) {
    try {
      channel = await prisma.channel.create({
        data: { type: "DIRECT", dmKey, members: { create: [{ userId: auth.sub }, { userId }] } },
        include: channelInclude,
      });
    } catch (err) {
      // Created concurrently by the other person: just open it.
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
      channel = await prisma.channel.findUniqueOrThrow({ where: { dmKey }, include: channelInclude });
    }
  }
  const id = channel.id;
  [auth.sub, userId].forEach((u) => joinChannelRoom(u, id));
  return toChannelDTO(channel, auth.sub, unread);
}

export async function listMessages(auth: AccessClaims, channelId: string, { before, limit }: ListQuery) {
  // One cheap lookup for members (the common case); the full check only to pick the right error.
  const membership = await prisma.channelMember.findUnique({ where: { channelId_userId: { channelId, userId: auth.sub } }, select: { userId: true } });
  if (!membership) await assertMember(auth, channelId);
  let cursor: Prisma.MessageWhereInput = {};
  if (before) {
    const anchor = await prisma.message.findFirst({ where: { id: before, channelId } });
    if (!anchor) throw notFound("Message");
    // (createdAt, id) keyset so identical timestamps never skip or repeat a message.
    cursor = { OR: [{ createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: anchor.id } }] };
  }
  const rows = await prisma.message.findMany({
    where: { channelId, ...cursor },
    include: messageInclude,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
  });
  const hasMore = rows.length > limit;
  return { messages: rows.slice(0, limit).reverse().map(toMessageDTO), hasMore };
}

export async function sendMessage(auth: AccessClaims, channelId: string, body: string): Promise<MessageDTO> {
  const channel = await assertMember(auth, channelId);
  const now = new Date();
  const [message] = await prisma.$transaction([
    prisma.message.create({ data: { channelId, authorId: auth.sub, body, createdAt: now }, include: messageInclude }),
    prisma.channel.update({ where: { id: channelId }, data: { lastMessageAt: now } }),
    prisma.channelMember.update({ where: { channelId_userId: { channelId, userId: auth.sub } }, data: { lastReadAt: now } }),
  ]);
  const dto = toMessageDTO(message);
  emitToChannel(channelId, "message:new", dto);
  await notifyMentions(channel, dto);
  return dto;
}

async function notifyMentions(channel: ChannelWithMembers, message: MessageDTO) {
  const memberIds = new Set(channel.members.map((m) => m.userId));
  const candidates = message.mentions.filter((id) => id !== message.author.id);
  if (!candidates.length) return;
  const users = await prisma.user.findMany({ where: { id: { in: candidates }, active: true }, select: { id: true } });

  for (const { id } of users) {
    if (!memberIds.has(id)) {
      // Mentioning someone in a public channel brings them in; DMs stay between their two people.
      if (channel.type !== "PUBLIC") continue;
      await prisma.channelMember.create({ data: { channelId: channel.id, userId: id } });
      joinChannelRoom(id, channel.id);
    }
    const text = plainMessageText(message.body);
    await notify(id, "chat.mention", {
      channelId: channel.id,
      channelName: channel.type === "PUBLIC" ? `#${channel.name}` : message.author.name,
      messageId: message.id,
      byName: message.author.name,
      preview: text.length > 140 ? `${text.slice(0, 139)}…` : text,
    });
  }
}

async function findOwnMessage(auth: AccessClaims, id: string, { allowAdmin }: { allowAdmin: boolean }) {
  const message = await prisma.message.findUnique({ where: { id } });
  if (!message || message.deletedAt) throw notFound("Message");
  await assertMember(auth, message.channelId); // also hides DMs you're not in
  if (message.authorId !== auth.sub && !(allowAdmin && auth.role === "ADMIN")) {
    throw new HttpError(403, "You can only change your own messages", "forbidden");
  }
  return message;
}

export async function editMessage(auth: AccessClaims, id: string, body: string): Promise<MessageDTO> {
  await findOwnMessage(auth, id, { allowAdmin: false });
  const message = await prisma.message.update({ where: { id }, data: { body, editedAt: new Date() }, include: messageInclude });
  const dto = toMessageDTO(message);
  emitToChannel(message.channelId, "message:updated", dto);
  return dto;
}

/** Soft delete: the row stays (so threads keep their shape) but the text is gone. */
export async function deleteMessage(auth: AccessClaims, id: string) {
  await findOwnMessage(auth, id, { allowAdmin: true });
  const message = await prisma.message.update({ where: { id }, data: { body: "", deletedAt: new Date() }, include: messageInclude });
  emitToChannel(message.channelId, "message:updated", toMessageDTO(message));
}

export async function markRead(auth: AccessClaims, channelId: string) {
  await assertMember(auth, channelId);
  const lastReadAt = new Date();
  await prisma.channelMember.update({ where: { channelId_userId: { channelId, userId: auth.sub } }, data: { lastReadAt } });
  emitToUser(auth.sub, "channel:read", { channelId, lastReadAt: lastReadAt.toISOString() });
}

export const presence = () => onlineUserIds();
