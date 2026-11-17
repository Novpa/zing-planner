"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import type { ChannelDTO, CreateChannelInput, MeDTO, MessageDTO } from "@orbit/shared";
import { api } from "./api";
import { useFeature } from "./company";

type MessagePage = { messages: MessageDTO[]; hasMore: boolean };
export type PendingMessage = MessageDTO & { pending?: boolean; failed?: boolean };

export const chatKeys = {
  channels: ["chat", "channels"] as const,
  browse: ["chat", "browse"] as const,
  presence: ["chat", "presence"] as const,
  messages: (channelId: string) => ["chat", "messages", channelId] as const,
};

export function useChannels() {
  return useQuery({
    queryKey: chatKeys.channels,
    queryFn: () => api<{ channels: ChannelDTO[] }>("/chat/channels").then((r) => r.channels),
    enabled: useFeature("chat"),
  });
}

export function useBrowseChannels(enabled: boolean) {
  return useQuery({
    queryKey: chatKeys.browse,
    queryFn: () => api<{ channels: ChannelDTO[] }>("/chat/channels/browse").then((r) => r.channels),
    enabled: useFeature("chat") && enabled,
  });
}

export function usePresence() {
  return useQuery({
    queryKey: chatKeys.presence,
    queryFn: () => api<{ online: string[] }>("/chat/presence").then((r) => new Set(r.online)),
    enabled: useFeature("chat"),
    staleTime: Infinity, // kept fresh by socket presence events
  });
}

const messagesQuery = (channelId: string) => ({
  queryKey: chatKeys.messages(channelId),
  queryFn: ({ pageParam }: { pageParam: string }) =>
    api<MessagePage>(`/chat/channels/${channelId}/messages?limit=50${pageParam ? `&before=${pageParam}` : ""}`),
  initialPageParam: "",
  // Pages go backwards in time: the "next" page is older messages.
  getNextPageParam: (last: MessagePage) => (last.hasMore ? last.messages[0]?.id : undefined),
  staleTime: Infinity, // live updates arrive over the socket
});

export function useMessages(channelId: string) {
  return useInfiniteQuery(messagesQuery(channelId));
}

/** Start loading a conversation before it's opened (hover/press), so it appears with its messages. */
export function prefetchMessages(qc: QueryClient, channelId: string) {
  void qc.prefetchInfiniteQuery(messagesQuery(channelId));
}

/** Messages oldest → newest across all loaded pages. */
export function flattenMessages(data: InfiniteData<MessagePage> | undefined): PendingMessage[] {
  if (!data) return [];
  return [...data.pages].reverse().flatMap((p) => p.messages);
}

// ---------- Cache helpers (used by mutations and socket events)

/** Add or replace a message in the newest page. Removes a matching optimistic copy from the same author. */
export function upsertMessage(qc: QueryClient, message: MessageDTO) {
  qc.setQueryData<InfiniteData<MessagePage>>(chatKeys.messages(message.channelId), (data) => {
    if (!data) return data;
    const pages = data.pages.map((p) => ({ ...p, messages: [...p.messages] }));
    for (const page of pages) {
      const i = page.messages.findIndex((m) => m.id === message.id);
      if (i !== -1) {
        page.messages[i] = message;
        return { ...data, pages };
      }
    }
    const newest = pages[0];
    const temp = newest.messages.findIndex((m) => (m as PendingMessage).pending && m.author.id === message.author.id && m.body === message.body);
    if (temp !== -1) newest.messages.splice(temp, 1);
    newest.messages.push(message);
    return { ...data, pages };
  });
}

function patchChannel(qc: QueryClient, channelId: string, patch: (c: ChannelDTO) => ChannelDTO) {
  qc.setQueryData<ChannelDTO[]>(chatKeys.channels, (list) => list?.map((c) => (c.id === channelId ? patch(c) : c)));
}

export function bumpUnread(qc: QueryClient, message: MessageDTO) {
  const known = qc.getQueryData<ChannelDTO[]>(chatKeys.channels)?.some((c) => c.id === message.channelId);
  if (!known) return qc.invalidateQueries({ queryKey: chatKeys.channels }); // e.g. a brand-new DM
  patchChannel(qc, message.channelId, (c) => ({ ...c, unreadCount: c.unreadCount + 1, lastMessageAt: message.createdAt }));
}

export function setRead(qc: QueryClient, channelId: string, lastReadAt = new Date().toISOString()) {
  patchChannel(qc, channelId, (c) => ({ ...c, unreadCount: 0, lastReadAt }));
}

/** The existing DM with `userId`, if it's already in your list. */
export const findDm = (channels: ChannelDTO[] | undefined, userId: string) => channels?.find((c) => c.type === "DIRECT" && c.otherUser?.id === userId);

// ---------- Mutations

export function useSendMessage(channelId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => api<{ message: MessageDTO }>(`/chat/channels/${channelId}/messages`, { method: "POST", json: { body } }).then((r) => r.message),
    onMutate: (body) => {
      const me = qc.getQueryData<MeDTO>(["me"]);
      if (!me) return;
      const temp: PendingMessage = {
        id: `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        channelId,
        author: { id: me.id, name: me.name, avatarColor: me.avatarColor },
        body,
        mentions: [],
        editedAt: null,
        deletedAt: null,
        createdAt: new Date().toISOString(),
        pending: true,
      };
      qc.setQueryData<InfiniteData<MessagePage>>(chatKeys.messages(channelId), (data) =>
        data && { ...data, pages: [{ ...data.pages[0], messages: [...data.pages[0].messages, temp] }, ...data.pages.slice(1)] },
      );
      return { tempId: temp.id };
    },
    onSuccess: (message) => {
      upsertMessage(qc, message);
      patchChannel(qc, channelId, (c) => ({ ...c, lastMessageAt: message.createdAt, unreadCount: 0 }));
    },
    onError: (_e, _body, ctx) => {
      qc.setQueryData<InfiniteData<MessagePage>>(chatKeys.messages(channelId), (data) =>
        data && {
          ...data,
          pages: data.pages.map((p) => ({ ...p, messages: p.messages.map((m) => (m.id === ctx?.tempId ? { ...m, pending: false, failed: true } : m)) })),
        },
      );
    },
  });
}

export function removeMessage(qc: QueryClient, channelId: string, id: string) {
  qc.setQueryData<InfiniteData<MessagePage>>(chatKeys.messages(channelId), (data) =>
    data && { ...data, pages: data.pages.map((p) => ({ ...p, messages: p.messages.filter((m) => m.id !== id) })) },
  );
}

export function useEditMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: string }) =>
      api<{ message: MessageDTO }>(`/chat/messages/${id}`, { method: "PATCH", json: { body } }).then((r) => r.message),
    onSuccess: (message) => upsertMessage(qc, message),
  });
}

export function useDeleteMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (message: MessageDTO) => api<void>(`/chat/messages/${message.id}`, { method: "DELETE" }),
    onMutate: (message) => upsertMessage(qc, { ...message, body: "", deletedAt: new Date().toISOString() }),
    onError: (_e, message) => upsertMessage(qc, message),
  });
}

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (channelId: string) => api<void>(`/chat/channels/${channelId}/read`, { method: "POST" }),
    onMutate: (channelId) => setRead(qc, channelId),
  });
}

export function useCreateChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateChannelInput) => api<{ channel: ChannelDTO }>("/chat/channels", { method: "POST", json: input }).then((r) => r.channel),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatKeys.channels });
      qc.invalidateQueries({ queryKey: chatKeys.browse });
    },
  });
}

export function useJoinChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<{ channel: ChannelDTO }>(`/chat/channels/${id}/join`, { method: "POST" }).then((r) => r.channel),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatKeys.channels });
      qc.invalidateQueries({ queryKey: chatKeys.browse });
    },
  });
}

export function useLeaveChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/chat/channels/${id}/leave`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatKeys.channels });
      qc.invalidateQueries({ queryKey: chatKeys.browse });
    },
  });
}

export function useOpenDm() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api<{ channel: ChannelDTO }>("/chat/dm", { method: "POST", json: { userId } }).then((r) => r.channel),
    onSuccess: (channel) => {
      // Put it in the list right away so the conversation opens without another round trip.
      qc.setQueryData<ChannelDTO[]>(chatKeys.channels, (list) => list && (list.some((c) => c.id === channel.id) ? list : [...list, channel]));
      prefetchMessages(qc, channel.id);
      qc.invalidateQueries({ queryKey: chatKeys.channels });
    },
  });
}
