import type { Message, User } from "@prisma/client";
import { extractMentionIds, type MessageDTO } from "@orbit/shared";

export const messageInclude = { author: { select: { id: true, name: true, avatarColor: true } } } as const;
type MessageWithAuthor = Message & { author: Pick<User, "id" | "name" | "avatarColor"> };

export function toMessageDTO(m: MessageWithAuthor): MessageDTO {
  const deleted = !!m.deletedAt;
  return {
    id: m.id,
    channelId: m.channelId,
    author: m.author,
    body: deleted ? "" : m.body,
    mentions: deleted ? [] : extractMentionIds(m.body),
    editedAt: m.editedAt?.toISOString() ?? null,
    deletedAt: m.deletedAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}
