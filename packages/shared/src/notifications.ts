export type NotificationPayloads = {
  "event.starting": { eventId: string; title: string; startAt: string; taskId: string | null };
  "task.due": { taskId: string; title: string; dueAt: string };
  "task.assigned": { taskId: string; title: string; byName: string };
  digest: { dueToday: number; overdue: number; events: number };
  "chat.mention": { channelId: string; channelName: string; messageId: string; byName: string; preview: string };
  "note.mention": { noteId: string; title: string; byName: string };
  /** The weekly donor research finished (or couldn't run). */
  "donors.ready": { runId: string; status: "done" | "failed" | "skipped"; added: number; updated: number; proposal: boolean; message?: string };
};
export type NotificationType = keyof NotificationPayloads;

export type NotificationDTO = {
  [T in NotificationType]: {
    id: string;
    type: T;
    payload: NotificationPayloads[T];
    readAt: string | null;
    createdAt: string;
  };
}[NotificationType];
