import type { User } from "@prisma/client";
import type { PublicUser } from "@orbit/shared";

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    timezone: user.timezone,
    avatarColor: user.avatarColor,
  };
}
