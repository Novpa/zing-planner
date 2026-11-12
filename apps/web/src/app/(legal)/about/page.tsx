import Link from "next/link";

export const metadata = {
  title: "Orbit · Work planning for the gaynav team",
  description: "Orbit is gaynav's internal app for planning tasks, scheduling work on a calendar, tracking time and talking as a team.",
};

/** Public home page for Google's consent screen: says what Orbit is without needing a login. */
export default function AboutPage() {
  return (
    <>
      <h1>Orbit: work planning for the gaynav team</h1>
      <p>
        Orbit is gaynav&apos;s internal app where our team plans its work. Everyone keeps their tasks, calendar, time tracking and team
        chat in one place, so it&apos;s easy to see what&apos;s planned today and how the week is going.
      </p>

      <h2>What Orbit does</h2>
      <ul>
        <li>
          <strong className="text-foreground">Tasks and lists:</strong> organise work in spaces, folders and lists, with due dates,
          priorities and assignees.
        </li>
        <li>
          <strong className="text-foreground">Calendar planning:</strong> drag tasks onto your calendar to block time for them, and see
          meetings next to your plan.
        </li>
        <li>
          <strong className="text-foreground">Time tracking and reports:</strong> start a timer on a task and see where the week&apos;s
          hours went.
        </li>
        <li>
          <strong className="text-foreground">Team chat and video calls:</strong> message colleagues and start calls from a conversation
          or a calendar block.
        </li>
        <li>
          <strong className="text-foreground">Reminders:</strong> get notified before meetings start and when tasks are due.
        </li>
      </ul>

      <h2>Why Orbit asks for Google Calendar access</h2>
      <p>
        Connecting Google Calendar is optional. When a team member connects their Google account, Orbit shows their Google Calendar
        events inside Orbit and copies the time blocks they plan in Orbit back to their Google Calendar, so both calendars stay the same.
        Orbit only uses calendar events for this sync. It does not read email, contacts or other Google data, and it never sells or shares
        the data. See the{" "}
        <Link className="text-accent hover:underline" href="/privacy">
          privacy policy
        </Link>{" "}
        for details.
      </p>

      <h2>Who can use it</h2>
      <p>
        Orbit is for gaynav employees only. Accounts are created by an administrator; there is no public sign-up. Team members can{" "}
        <Link className="text-accent hover:underline" href="/login">
          sign in here
        </Link>
        .
      </p>
    </>
  );
}
