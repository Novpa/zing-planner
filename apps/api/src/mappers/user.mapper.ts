import type { Company, User } from "@prisma/client";
import { toCompanyDTO } from "../services/companies.service";
import type { MeDTO, PublicUser } from "@orbit/shared";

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

export function toMeDTO(user: User, company: Company): MeDTO {
  return {
    ...toPublicUser(user),
    emailNotifications: user.emailNotifications,
    reminderLeadMin: user.reminderLeadMin,
    dailyDigest: user.dailyDigest,
    company: toCompanyDTO(company),
    isSuperAdmin: user.isSuperAdmin,
  };
}
