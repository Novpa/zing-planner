"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { MessageSquare } from "lucide-react";
import { useChannels } from "@/lib/chat";

/** Opens the most useful conversation: anything unread first, otherwise #general. */
export default function ChatIndexPage() {
  const router = useRouter();
  const { data: channels } = useChannels();

  useEffect(() => {
    if (!channels?.length || window.matchMedia("(max-width: 767px)").matches) return; // phones start on the list
    const target = channels.find((c) => c.unreadCount > 0) ?? channels.find((c) => c.isDefault) ?? channels[0];
    router.replace(`/chat/${target.id}`);
  }, [channels, router]);

  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-muted">
      <MessageSquare className="size-8" />
      <p className="text-sm">Pick a conversation</p>
    </div>
  );
}
