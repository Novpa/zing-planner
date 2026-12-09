"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AiUsageMonthDTO, CreateCompanyInput, InviteCompanyAdminInput, PlatformAdminDTO, PlatformCompanyDTO, UpdateCompanyInput } from "@orbit/shared";
import { api } from "./api";

/** The platform owner's companies console (setup and head count only, never a company's content). */
export const platformKeys = {
  companies: ["platform", "companies"] as const,
  company: (id: string) => ["platform", "company", id] as const,
};

type CompanyDetail = { company: PlatformCompanyDTO; admins: PlatformAdminDTO[]; aiUsage: AiUsageMonthDTO[] };

export function useCompanies() {
  return useQuery({ queryKey: platformKeys.companies, queryFn: () => api<{ companies: PlatformCompanyDTO[] }>("/platform/companies").then((r) => r.companies) });
}

export function usePlatformCompany(id: string) {
  return useQuery({ queryKey: platformKeys.company(id), queryFn: () => api<CompanyDetail>(`/platform/companies/${id}`) });
}

/** Keeps the list and the detail page in step after a change, and "me" (it may be the platform owner's own company). */
function useApply() {
  const qc = useQueryClient();
  return (company: PlatformCompanyDTO) => {
    qc.setQueryData<CompanyDetail>(platformKeys.company(company.id), (d) => d && { ...d, company });
    qc.setQueryData<PlatformCompanyDTO[]>(platformKeys.companies, (list) => list?.map((c) => (c.id === company.id ? company : c)));
    qc.invalidateQueries({ queryKey: ["me"] });
  };
}

export function useCreateCompany() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCompanyInput) => api<{ company: PlatformCompanyDTO }>("/platform/companies", { method: "POST", json: input }).then((r) => r.company),
    meta: { successToast: "Company created" },
    onSuccess: (company) => qc.setQueryData<PlatformCompanyDTO[]>(platformKeys.companies, (list) => list && [...list, company]),
  });
}

export function useUpdateCompany(id: string) {
  const apply = useApply();
  return useMutation({
    mutationFn: (patch: UpdateCompanyInput) => api<{ company: PlatformCompanyDTO }>(`/platform/companies/${id}`, { method: "PATCH", json: patch }).then((r) => r.company),
    meta: { successToast: "Changes saved" },
    onSuccess: apply,
  });
}

export function useCompanyLogo(id: string) {
  const apply = useApply();
  const upload = useMutation({
    mutationFn: (file: File) =>
      api<{ company: PlatformCompanyDTO }>(`/platform/companies/${id}/logo`, { method: "PUT", headers: { "Content-Type": file.type }, body: file }).then((r) => r.company),
    meta: { successToast: "Logo updated" },
    onSuccess: apply,
  });
  const remove = useMutation({
    mutationFn: () => api<{ company: PlatformCompanyDTO }>(`/platform/companies/${id}/logo`, { method: "DELETE" }).then((r) => r.company),
    meta: { successToast: "Logo removed" },
    onSuccess: apply,
  });
  return { upload, remove };
}

export function useInviteAdmin(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: InviteCompanyAdminInput) => api<{ admin: PlatformAdminDTO; inviteUrl: string }>(`/platform/companies/${id}/admins`, { method: "POST", json: input }),
    meta: { successToast: (_data, input) => `Invite emailed to ${(input as InviteCompanyAdminInput).email}` },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["platform"] }), // admins and head count
  });
}

export function useResendInvite(id: string) {
  return useMutation({
    mutationFn: (userId: string) => api<{ inviteUrl: string }>(`/platform/companies/${id}/admins/${userId}/resend`, { method: "POST" }),
    meta: { successToast: "New invite link emailed" },
  });
}

/** Emails anyone (in any company) a link to choose a new password. */
export function useSendPasswordReset() {
  return useMutation({
    mutationFn: (email: string) => api<{ url: string; name: string; company: string }>("/platform/password-reset", { method: "POST", json: { email } }),
    meta: { successToast: (_data, email) => `Password reset link emailed to ${email as string}` },
  });
}
