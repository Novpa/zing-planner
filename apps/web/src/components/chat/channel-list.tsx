"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Hash, Plus, Search } from "lucide-react";
import type { ChannelDTO, PublicUser } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { useUsers } from "@/lib/users";
import { useQueryClient } from "@tanstack/react-query";
import { findDm, prefetchMessages, useBrowseChannels, useChannels, useCreateChannel, useJoinChannel, usePresence } from "@/lib/chat";
import { cn } from "@/lib/cn";
import { Avatar, Button, Input, Label } from "@/components/ui";
import { Modal } from "@/components/modal";

/** The shared Modal: focus trap, Escape, and a backdrop that absorbs the click that closes it. */
function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <Modal title={title} onClose={onClose} className="max-w-md">
      <div className="px-4 pb-4 pt-3">{children}</div>
    </Modal>
  );
}

function NewChannelDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const create = useCreateChannel();
  return (
    <Dialog title="Create a channel" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ name, topic: topic || null }, { onSuccess: (c) => onDone(c.id) });
        }}
      >
        <div>
          <Label htmlFor="channel-name">Name</Label>
          <Input id="channel-name" autoFocus required placeholder="e.g. design-team" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="channel-topic">Topic (optional)</Label>
          <Input id="channel-topic" placeholder="What's this channel about?" value={topic} onChange={(e) => setTopic(e.target.value)} />
        </div>
        {create.error && <p className="text-sm text-danger">{create.error.message}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            Create
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function BrowseDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const { data: channels = [], isLoading } = useBrowseChannels(true);
  const join = useJoinChannel();
  return (
    <Dialog title="Browse channels" onClose={onClose}>
      <ul className="max-h-80 space-y-1 overflow-y-auto">
        {isLoading && <li className="h-10 animate-pulse rounded bg-foreground/5" />}
        {channels.map((c) => (
          <li key={c.id} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-foreground/[0.03]">
            <Hash className="size-4 shrink-0 text-muted" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{c.name}</p>
              <p className="truncate text-xs text-muted">{c.topic || `${c.memberCount} member${c.memberCount === 1 ? "" : "s"}`}</p>
            </div>
            {c.joined ? (
              <Button variant="ghost" className="h-7 px-2 text-xs" onClick={() => onDone(c.id)}>
                Open
              </Button>
            ) : (
              <Button variant="outline" className="h-7 px-2 text-xs" disabled={join.isPending} onClick={() => join.mutate(c.id, { onSuccess: () => onDone(c.id) })}>
                Join
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function NewDmDialog({ onClose, onDone, onStart }: { onClose: () => void; onDone: (id: string) => void; onStart: (user: PublicUser) => void }) {
  const { data: me } = useMe();
  const { data: users = [] } = useUsers();
  const { data: online } = usePresence();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const { data: channels } = useChannels();
  const people = users.filter((u) => u.id !== me?.id && u.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Dialog title="New message" onClose={onClose}>
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <Input autoFocus placeholder="Find a teammate" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
      </div>
      <ul className="max-h-72 overflow-y-auto">
        {people.map((u) => (
          <li key={u.id}>
            <button
              onClick={() => {
                // Existing DM: go straight there. New one: the layout shows it instantly while it's created.
                const existing = findDm(channels, u.id);
                if (existing) onDone(existing.id);
                else onStart(u);
              }}
              onMouseEnter={() => {
                const existing = findDm(channels, u.id);
                if (existing) prefetchMessages(qc, existing.id);
              }}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-foreground/[0.04]"
            >
              <span className="relative">
                <Avatar name={u.name} color={u.avatarColor} size={28} />
                {online?.has(u.id) && <span className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-surface bg-emerald-500" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{u.name}</span>
                <span className="block truncate text-xs text-muted">{u.email}</span>
              </span>
            </button>
          </li>
        ))}
        {!people.length && <li className="px-2 py-6 text-center text-sm text-muted">No one matches “{q}”</li>}
      </ul>
    </Dialog>
  );
}

function Row({ channel, active, online }: { channel: ChannelDTO; active: boolean; online: boolean }) {
  const qc = useQueryClient();
  const unread = channel.unreadCount > 0;
  const prefetch = () => prefetchMessages(qc, channel.id);
  return (
    <Link
      href={`/chat/${channel.id}`}
      onMouseEnter={prefetch}
      onFocus={prefetch}
      onTouchStart={prefetch}
      className={cn(
        "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
        active ? "bg-accent/10 text-accent" : unread ? "font-semibold text-foreground hover:bg-foreground/5" : "text-muted hover:bg-foreground/5 hover:text-foreground",
      )}
    >
      {channel.type === "DIRECT" && channel.otherUser ? (
        <span className="relative shrink-0">
          <Avatar name={channel.otherUser.name} color={channel.otherUser.avatarColor} size={18} />
          <span className={cn("absolute -bottom-0.5 -right-0.5 size-2 rounded-full border border-surface", online ? "bg-emerald-500" : "bg-muted/50")} />
        </span>
      ) : (
        <Hash className="size-4 shrink-0" />
      )}
      <span className="min-w-0 flex-1 truncate">{channel.name}</span>
      {unread && !active && (
        <span className="min-w-5 rounded-full bg-accent px-1.5 text-center text-[11px] font-semibold leading-5 text-accent-foreground">
          {channel.unreadCount > 99 ? "99+" : channel.unreadCount}
        </span>
      )}
    </Link>
  );
}

type DialogKind = "channel" | "browse" | "dm" | null;

export function ChannelList({ activeId, onNavigate, onStartDm }: { activeId?: string; onNavigate: (id: string) => void; onStartDm: (user: PublicUser) => void }) {
  const { data: channels = [], isLoading } = useChannels();
  const { data: online } = usePresence();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const { publicChannels, dms } = useMemo(
    () => ({
      publicChannels: channels.filter((c) => c.type === "PUBLIC").sort((a, b) => a.name.localeCompare(b.name)),
      dms: channels.filter((c) => c.type === "DIRECT").sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt)),
    }),
    [channels],
  );
  const done = (id: string) => {
    setDialog(null);
    onNavigate(id);
  };

  const sectionHeader = (title: string, action: () => void, label: string) => (
    <div className="mb-1 mt-4 flex items-center justify-between px-2 first:mt-0">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h2>
      <button onClick={action} className="rounded p-0.5 text-muted hover:bg-foreground/5 hover:text-foreground" aria-label={label}>
        <Plus className="size-4" />
      </button>
    </div>
  );

  return (
    <nav className="flex h-full flex-col overflow-y-auto p-3" aria-label="Conversations">
      {sectionHeader("Channels", () => setDialog("channel"), "Create channel")}
      {isLoading && Array.from({ length: 3 }, (_, i) => <div key={i} className="mx-2 my-1 h-6 animate-pulse rounded bg-foreground/5" />)}
      {publicChannels.map((c) => (
        <Row key={c.id} channel={c} active={c.id === activeId} online={false} />
      ))}
      <button onClick={() => setDialog("browse")} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted hover:bg-foreground/5 hover:text-foreground">
        <Search className="size-4" /> Browse channels
      </button>

      {sectionHeader("Direct messages", () => setDialog("dm"), "New direct message")}
      {dms.map((c) => (
        <Row key={c.id} channel={c} active={c.id === activeId} online={!!c.otherUser && !!online?.has(c.otherUser.id)} />
      ))}
      {!isLoading && !dms.length && (
        <button onClick={() => setDialog("dm")} className="px-2 py-1.5 text-left text-sm text-muted hover:text-foreground">
          Message a teammate…
        </button>
      )}

      {dialog === "channel" && <NewChannelDialog onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "browse" && <BrowseDialog onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "dm" && (
        <NewDmDialog
          onClose={() => setDialog(null)}
          onDone={done}
          onStart={(user) => {
            setDialog(null);
            onStartDm(user);
          }}
        />
      )}
    </nav>
  );
}
