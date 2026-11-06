"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import type { ChannelDTO } from "@orbit/shared";
import { api } from "@/lib/api";
import { useChannels } from "@/lib/chat";
import { Conversation } from "@/components/chat/conversation";

export default function ChannelPage() {
  const { channelId } = useParams<{ channelId: string }>();
  const { data: channels } = useChannels();
  const listed = channels?.find((c) => c.id === channelId);
  // Not in your list (e.g. a link to a channel you haven't joined): load it directly.
  const { data: fetched, error } = useQuery({
    queryKey: ["chat", "channel", channelId],
    queryFn: () => api<{ channel: ChannelDTO }>(`/chat/channels/${channelId}`).then((r) => r.channel),
    enabled: !!channels && !listed,
  });
  const channel = listed ?? fetched;

  return (
    <div className="flex h-full flex-col">
      <Link href="/chat" className="flex items-center gap-1 border-b border-border px-3 py-2 text-sm text-muted md:hidden">
        <ChevronLeft className="size-4" /> Conversations
      </Link>
      <div className="min-h-0 flex-1">
        {error ? (
          <p className="p-6 text-sm text-muted">This conversation doesn&apos;t exist or you don&apos;t have access to it.</p>
        ) : channel && !channel.joined ? (
          <p className="p-6 text-sm text-muted">Join #{channel.name} from “Browse channels” to read and post.</p>
        ) : channel ? (
          <Conversation key={channel.id} channel={channel} />
        ) : (
          <div className="h-full animate-pulse bg-foreground/[0.02]" />
        )}
      </div>
    </div>
  );
}
