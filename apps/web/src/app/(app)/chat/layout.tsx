"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import type { PublicUser } from "@orbit/shared";
import { useOpenDm } from "@/lib/chat";
import { cn } from "@/lib/cn";
import { ChannelList } from "@/components/chat/channel-list";
import { OpeningConversation } from "@/components/chat/conversation";
import { FeatureGate } from "@/components/feature-gate";

/** A new DM being created: shown immediately, swapped for the real conversation once it exists. */
type Opening = { user: PublicUser; from: string | undefined; failed: boolean };

/** Chat fills the whole content area: channel list on the left, conversation on the right. */
export default function ChatLayout({ children }: { children: React.ReactNode }) {
  return (
    <FeatureGate feature="chat">
      <Chat>{children}</Chat>
    </FeatureGate>
  );
}

function Chat({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { channelId } = useParams<{ channelId?: string }>();
  const openDm = useOpenDm();
  const [opening, setOpening] = useState<Opening | null>(null);
  const currentChannel = useRef(channelId);
  useEffect(() => {
    currentChannel.current = channelId;
  }, [channelId]);

  const startDm = (user: PublicUser) => {
    const from = channelId;
    setOpening({ user, from, failed: false });
    openDm
      .mutateAsync(user.id)
      .then((c) => {
        // Only jump there if they haven't moved on to another conversation meanwhile.
        if (currentChannel.current === from) router.push(`/chat/${c.id}`);
        setOpening(null);
      })
      .catch(() => setOpening((o) => (o?.user.id === user.id ? { ...o, failed: true } : o)));
  };
  // Hidden as soon as the URL moves on (the new conversation, or anything else they clicked).
  const shown = opening && opening.from === channelId ? opening : null;

  return (
    <div className="-mx-4 -my-6 flex h-[calc(100dvh-3.5rem)] md:-mx-8 md:h-screen">
      {/* On small screens show either the list or the conversation. */}
      <aside className={cn("w-full shrink-0 border-r border-border bg-surface md:block md:w-60", (channelId || shown) && "max-md:hidden")}>
        <ChannelList activeId={channelId} onNavigate={(id) => router.push(`/chat/${id}`)} onStartDm={startDm} />
      </aside>
      <section className={cn("min-w-0 flex-1 bg-surface", !channelId && !shown && "max-md:hidden")}>
        {shown ? <OpeningConversation user={shown.user} failed={shown.failed} onRetry={() => startDm(shown.user)} /> : children}
      </section>
    </div>
  );
}
