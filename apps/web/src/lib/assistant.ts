"use client";

import { useQuery } from "@tanstack/react-query";
import type { AssistantChatInput, AssistantStatusDTO, AssistantStreamEvent } from "@orbit/shared";
import { api, ApiError } from "./api";
import { useFeature } from "./company";

export function useAssistantStatus() {
  return useQuery({
    queryKey: ["assistant", "status"],
    queryFn: () => api<AssistantStatusDTO>("/assistant/status"),
    enabled: useFeature("assistant"),
    staleTime: 10 * 60_000,
  });
}

/** POSTs the conversation and calls `onEvent` for each server-sent event as it arrives. */
export async function streamAssistant(messages: AssistantChatInput["messages"], onEvent: (e: AssistantStreamEvent) => void, signal: AbortSignal, deep = false) {
  const post = () =>
    fetch("/api/v1/assistant/chat", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, deep }),
      signal,
    });

  let res = await post();
  if (res.status === 401) {
    await api("/auth/me"); // refreshes an expired access token
    res = await post();
  }
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, body?.error?.code ?? "error", body?.error?.message ?? "The assistant is unavailable.");
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const line = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      if (line.startsWith("data: ")) onEvent(JSON.parse(line.slice(6)) as AssistantStreamEvent);
    }
  }
}
