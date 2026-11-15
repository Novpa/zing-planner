"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { format, isSameDay, isToday, isYesterday } from "date-fns";
import { AlertCircle, ArrowDown, Hash, Pencil, Trash2 } from "lucide-react";
import type { ChannelDTO, MessageDTO, PublicUser } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { useUsers } from "@/lib/users";
import { activeChannel, getSocket } from "@/lib/socket";
import { flattenMessages, useDeleteMessage, useEditMessage, useMarkRead, useMessages, usePresence, useSendMessage, type PendingMessage } from "@/lib/chat";
import { cn } from "@/lib/cn";
import { Avatar } from "@/components/ui";
import { Composer, type ComposerHandle } from "./composer";
import { CallLinkCard, callIdsIn, MessageBody, TaskLinkCard, taskIdsIn } from "./message-body";
import { ChannelCallButton } from "@/components/calls/call-button";

const GROUP_WINDOW_MS = 5 * 60_000;
const NEAR_BOTTOM_PX = 120;

function dayLabel(d: Date) {
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  return format(d, "EEEE, MMMM d");
}

function useTypingIndicator(channelId: string, meId?: string) {
  const [typers, setTypers] = useState<Record<string, { name: string; until: number }>>({});
  useEffect(() => {
    const socket = getSocket();
    const onTyping = ({ channelId: id, userId, name }: { channelId: string; userId: string; name: string }) => {
      if (id !== channelId || userId === meId) return;
      setTypers((t) => ({ ...t, [userId]: { name, until: Date.now() + 3500 } }));
    };
    const onMessage = (m: MessageDTO) => m.channelId === channelId && setTypers((t) => Object.fromEntries(Object.entries(t).filter(([id]) => id !== m.author.id)));
    socket.on("typing", onTyping);
    socket.on("message:new", onMessage);
    const sweep = setInterval(() => setTypers((t) => Object.fromEntries(Object.entries(t).filter(([, v]) => v.until > Date.now()))), 1000);
    return () => {
      socket.off("typing", onTyping);
      socket.off("message:new", onMessage);
      clearInterval(sweep);
    };
  }, [channelId, meId]);
  const names = Object.values(typers).map((t) => t.name.split(" ")[0]);
  if (!names.length) return null;
  return names.length === 1 ? `${names[0]} is typing…` : names.length === 2 ? `${names[0]} and ${names[1]} are typing…` : "Several people are typing…";
}

function MessageRow({
  message,
  grouped,
  meId,
  onEdit,
}: {
  message: PendingMessage;
  grouped: boolean;
  meId?: string;
  onEdit: (m: MessageDTO) => void;
}) {
  const remove = useDeleteMessage();
  const { data: me } = useMe();
  const time = new Date(message.createdAt);
  const mine = message.author.id === meId;
  const canDelete = mine || me?.role === "ADMIN";
  const taskIds = message.deletedAt ? [] : taskIdsIn(message.body);
  const callIds = message.deletedAt ? [] : callIdsIn(message.body);
  const mentionsMe = !!meId && message.mentions.includes(meId);

  return (
    <div
      className={cn(
        "group relative flex gap-3 px-4 transition-colors hover:bg-foreground/[0.025]",
        grouped ? "py-0.5" : "pt-2.5 pb-0.5",
        mentionsMe && "bg-warning/[0.07] hover:bg-warning/10",
      )}
    >
      <div className="w-8 shrink-0">
        {grouped ? (
          <span className="invisible block pt-1 text-right text-[10px] text-muted group-hover:visible">{format(time, "h:mm")}</span>
        ) : (
          <Avatar name={message.author.name} color={message.author.avatarColor} size={32} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {!grouped && (
          <p className="flex items-baseline gap-2">
            <span className="text-sm font-semibold">{message.author.name}</span>
            <time className="text-[11px] text-muted" dateTime={message.createdAt} title={format(time, "PPpp")}>
              {format(time, "h:mm a")}
            </time>
          </p>
        )}
        {message.deletedAt ? (
          <p className="text-sm italic text-muted">This message was deleted.</p>
        ) : (
          <div className={cn(message.pending && "opacity-60")}>
            <MessageBody body={message.body} meId={meId} />
            {message.editedAt && <span className="text-[11px] text-muted"> (edited)</span>}
            {taskIds.map((id) => (
              <TaskLinkCard key={id} taskId={id} />
            ))}
            {callIds.map((id) => (
              <CallLinkCard key={id} callId={id} />
            ))}
          </div>
        )}
        {message.failed && (
          <p className="mt-0.5 flex items-center gap-1 text-xs text-danger">
            <AlertCircle className="size-3.5" /> Not sent. Check your connection and try again.
          </p>
        )}
      </div>
      {!message.deletedAt && !message.pending && !message.failed && (mine || canDelete) && (
        <div className="absolute -top-3 right-4 hidden rounded-lg border border-border bg-surface shadow-sm group-hover:flex">
          {mine && (
            <button onClick={() => onEdit(message)} className="p-1.5 text-muted hover:text-foreground" aria-label="Edit message">
              <Pencil className="size-3.5" />
            </button>
          )}
          {canDelete && (
            <button onClick={() => remove.mutate(message)} className="p-1.5 text-muted hover:text-danger" aria-label="Delete message">
              <Trash2 className="size-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Conversation({ channel }: { channel: ChannelDTO }) {
  const { data: me } = useMe();
  const { data: users = [] } = useUsers();
  const { data: online } = usePresence();
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } = useMessages(channel.id);
  const send = useSendMessage(channel.id);
  const edit = useEditMessage();
  const markRead = useMarkRead();
  const messages = useMemo(() => flattenMessages(data), [data]);
  const scroller = useRef<HTMLDivElement>(null);
  const topSentinel = useRef<HTMLDivElement>(null);
  const composer = useRef<ComposerHandle>(null);
  const [editing, setEditing] = useState<MessageDTO | null>(null);
  const [showJump, setShowJump] = useState(false);
  const typing = useTypingIndicator(channel.id, me?.id);
  // Where the "New" divider goes: the read position when the channel was opened.
  const [readMarker] = useState(() => (channel.unreadCount ? channel.lastReadAt : null));

  // Mark read on open and whenever the tab comes back into view.
  const { mutate: markReadMutate } = markRead;
  useEffect(() => {
    activeChannel.id = channel.id;
    if (channel.unreadCount) markReadMutate(channel.id);
    const onVisible = () => document.visibilityState === "visible" && markReadMutate(channel.id);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      activeChannel.id = null;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [channel.id, channel.unreadCount, markReadMutate]);

  // Scroll handling: stick to the bottom for new messages; keep position when older ones load above.
  const isNearBottom = () => {
    const el = scroller.current;
    return !el || el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
  };
  const prevHeight = useRef(0);
  const prevFirstId = useRef<string | undefined>(undefined);
  const prevLastId = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !messages.length) return;
    const firstId = messages[0].id;
    const last = messages[messages.length - 1];
    if (prevFirstId.current === undefined) {
      el.scrollTop = el.scrollHeight; // first render
    } else if (firstId !== prevFirstId.current) {
      el.scrollTop += el.scrollHeight - prevHeight.current; // older page prepended
    } else if (last.id !== prevLastId.current) {
      const wasNearBottom = el.scrollHeight - prevHeight.current + (prevHeight.current - el.scrollTop - el.clientHeight) < NEAR_BOTTOM_PX + (el.scrollHeight - prevHeight.current);
      if (last.author.id === me?.id || wasNearBottom) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      else setShowJump(true);
    }
    prevHeight.current = el.scrollHeight;
    prevFirstId.current = firstId;
    prevLastId.current = last.id;
  }, [messages, me?.id]);

  // Load older messages when the top comes into view.
  useEffect(() => {
    const el = topSentinel.current;
    if (!el) return;
    const obs = new IntersectionObserver(([entry]) => entry.isIntersecting && hasNextPage && !isFetchingNextPage && fetchNextPage(), {
      root: scroller.current,
      rootMargin: "200px",
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  const onTyping = useCallback(() => getSocket().emit("typing", { channelId: channel.id }), [channel.id]);
  const people = useMemo(() => users.filter((u) => u.id !== me?.id), [users, me?.id]);
  const isDm = channel.type === "DIRECT";
  const otherOnline = isDm && channel.otherUser && online?.has(channel.otherUser.id);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4">
        {isDm && channel.otherUser ? (
          <span className="relative">
            <Avatar name={channel.otherUser.name} color={channel.otherUser.avatarColor} size={28} />
            <span className={cn("absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-surface", otherOnline ? "bg-emerald-500" : "bg-muted/50")} />
          </span>
        ) : (
          <Hash className="size-5 text-muted" />
        )}
        <div className="min-w-0">
          <h1 className="truncate font-semibold">{channel.name}</h1>
          <p className="truncate text-xs text-muted">
            {isDm ? (otherOnline ? "Online" : "Offline") : channel.topic || `${channel.memberCount} member${channel.memberCount === 1 ? "" : "s"}`}
          </p>
        </div>
        <ChannelCallButton channelId={channel.id} />
      </header>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scroller}
          className="h-full overflow-y-auto pb-2"
          onScroll={() => isNearBottom() && setShowJump(false)}
          role="log"
          aria-live="polite"
          aria-label={`Messages in ${channel.name}`}
        >
          <div ref={topSentinel} />
          {isFetchingNextPage && <p className="py-2 text-center text-xs text-muted">Loading earlier messages…</p>}
          {!hasNextPage && !isLoading && (
            <div className="px-4 pb-4 pt-8">
              <p className="text-lg font-semibold">{isDm ? channel.name : `Welcome to #${channel.name}`}</p>
              <p className="text-sm text-muted">
                {isDm ? `This is the start of your conversation with ${channel.name}.` : channel.topic || "This is the very beginning of the channel."}
              </p>
            </div>
          )}
          {isLoading &&
            Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="flex gap-3 px-4 py-2.5">
                <div className="size-8 animate-pulse rounded-full bg-foreground/5" />
                <div className="h-10 flex-1 animate-pulse rounded bg-foreground/5" />
              </div>
            ))}
          {messages.map((m, i) => {
            const prev = messages[i - 1];
            const date = new Date(m.createdAt);
            const newDay = !prev || !isSameDay(new Date(prev.createdAt), date);
            const unreadStart = !!readMarker && m.author.id !== me?.id && m.createdAt > readMarker && (!prev || prev.createdAt <= readMarker);
            const grouped =
              !newDay && !unreadStart && !!prev && prev.author.id === m.author.id && !prev.deletedAt && date.getTime() - new Date(prev.createdAt).getTime() < GROUP_WINDOW_MS;
            return (
              <Fragment key={m.id}>
                {newDay && (
                  <div className="my-3 flex items-center gap-3 px-4 text-xs font-medium text-muted">
                    <span className="h-px flex-1 bg-border" /> {dayLabel(date)} <span className="h-px flex-1 bg-border" />
                  </div>
                )}
                {unreadStart && (
                  <div className="my-1 flex items-center gap-3 px-4 text-xs font-medium text-danger">
                    <span className="h-px flex-1 bg-danger/50" /> New
                  </div>
                )}
                <MessageRow
                  message={m}
                  grouped={grouped}
                  meId={me?.id}
                  onEdit={(msg) => {
                    setEditing(msg);
                    composer.current?.edit(msg.body);
                  }}
                />
              </Fragment>
            );
          })}
        </div>
        {showJump && (
          <button
            onClick={() => {
              scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
              setShowJump(false);
            }}
            className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground shadow-lg"
          >
            <ArrowDown className="size-3.5" /> New messages
          </button>
        )}
      </div>

      <div className="shrink-0 px-4 pb-3">
        <p className="h-5 px-1 text-xs text-muted" aria-live="polite">
          {typing}
        </p>
        <Composer
          ref={composer}
          placeholder={isDm ? `Message ${channel.name}` : `Message #${channel.name}`}
          people={people}
          editing={!!editing}
          onCancelEdit={() => setEditing(null)}
          onTyping={onTyping}
          onEditLast={() => {
            const last = [...messages].reverse().find((m) => m.author.id === me?.id && !m.deletedAt && !(m as PendingMessage).pending);
            if (!last) return;
            setEditing(last);
            composer.current?.edit(last.body);
          }}
          onSend={(body) => {
            if (editing) {
              if (body !== editing.body) edit.mutate({ id: editing.id, body });
              setEditing(null);
            } else {
              send.mutate(body);
            }
          }}
        />
      </div>
    </div>
  );
}

/** Shown the instant you pick someone for a new DM, while the conversation is created. */
export function OpeningConversation({ user, failed, onRetry }: { user: Pick<PublicUser, "name" | "avatarColor">; failed: boolean; onRetry: () => void }) {
  return (
    <div className="flex h-full min-h-0 flex-col" aria-busy={!failed}>
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4">
        <Avatar name={user.name} color={user.avatarColor} size={28} />
        <div className="min-w-0">
          <h1 className="truncate font-semibold">{user.name}</h1>
          <p className="truncate text-xs text-muted">{failed ? "Couldn't open" : "Opening…"}</p>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col justify-end px-4 pb-4">
        {failed ? (
          <p className="flex items-center gap-2 text-sm text-danger">
            <AlertCircle className="size-4" /> Couldn&apos;t start the conversation.
            <button onClick={onRetry} className="font-medium underline">
              Try again
            </button>
          </p>
        ) : (
          <>
            <p className="text-lg font-semibold">{user.name}</p>
            <p className="text-sm text-muted">This is the start of your conversation with {user.name}.</p>
          </>
        )}
      </div>
      <div className="shrink-0 px-4 pb-3 pt-5">
        <div className="h-11 rounded-xl border border-border bg-foreground/[0.02] px-3 py-2.5 text-sm text-muted">Message {user.name}</div>
      </div>
    </div>
  );
}
