"use client";

import { useParams, useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { ChannelList } from "@/components/chat/channel-list";

/** Chat fills the whole content area: channel list on the left, conversation on the right. */
export default function ChatLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { channelId } = useParams<{ channelId?: string }>();
  return (
    <div className="-mx-4 -my-6 flex h-[calc(100dvh-3.5rem)] md:-mx-8 md:h-screen">
      {/* On small screens show either the list or the conversation. */}
      <aside className={cn("w-full shrink-0 border-r border-border bg-surface md:block md:w-60", channelId && "max-md:hidden")}>
        <ChannelList activeId={channelId} onNavigate={(id) => router.push(`/chat/${id}`)} />
      </aside>
      <section className={cn("min-w-0 flex-1 bg-surface", !channelId && "max-md:hidden")}>{children}</section>
    </div>
  );
}
