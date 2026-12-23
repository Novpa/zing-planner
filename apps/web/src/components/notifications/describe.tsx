import { AlarmClock, AtSign, CalendarClock, FileText, HandCoins, Sun, UserPlus } from "lucide-react";
import { donorSummary, type NotificationDTO } from "@orbit/shared";

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Icon, text, and where clicking should go, for each notification type. */
export function describeNotification(n: NotificationDTO): { icon: typeof Sun; text: React.ReactNode; taskId?: string; href?: string } {
  switch (n.type) {
    case "event.starting":
      return {
        icon: CalendarClock,
        text: (
          <>
            <b className="font-medium">{n.payload.title}</b> starts at {time(n.payload.startAt)}
          </>
        ),
        taskId: n.payload.taskId ?? undefined,
        href: n.payload.taskId ? undefined : "/",
      };
    case "task.due":
      return {
        icon: AlarmClock,
        text: (
          <>
            <b className="font-medium">{n.payload.title}</b> is due at {time(n.payload.dueAt)}
          </>
        ),
        taskId: n.payload.taskId,
      };
    case "task.assigned":
      return {
        icon: UserPlus,
        text: (
          <>
            {n.payload.byName} assigned you <b className="font-medium">{n.payload.title}</b>
          </>
        ),
        taskId: n.payload.taskId,
      };
    case "chat.mention":
      return {
        icon: AtSign,
        text: (
          <>
            {n.payload.byName} mentioned you in <b className="font-medium">{n.payload.channelName}</b>: “{n.payload.preview}”
          </>
        ),
        href: `/chat/${n.payload.channelId}`,
      };
    case "note.mention":
      return {
        icon: FileText,
        text: (
          <>
            {n.payload.byName} mentioned you in <b className="font-medium">{n.payload.title}</b>
          </>
        ),
        href: `/notes/${n.payload.noteId}`,
      };
    case "donors.ready":
      return {
        icon: HandCoins,
        text: (
          <>
            <b className="font-medium">{n.payload.status === "done" ? "Donor research is ready" : "Donor research didn't run"}</b>: {donorSummary(n.payload)}
          </>
        ),
        href: `/donors/runs/${n.payload.runId}`,
      };
    case "digest": {
      const { dueToday, overdue, events } = n.payload;
      return {
        icon: Sun,
        text: (
          <>
            Your day: {dueToday} due, {events} on the calendar{overdue ? <span className="text-danger">, {overdue} overdue</span> : null}
          </>
        ),
        href: "/",
      };
    }
  }
}
