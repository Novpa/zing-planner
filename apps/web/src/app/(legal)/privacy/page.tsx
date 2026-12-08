export const metadata = { title: "Privacy · Zing Planner" };

export default function PrivacyPage() {
  return (
    <>
      <h1>Privacy policy</h1>
      <p>Last updated: December 7, 2026</p>
      <p>
        Zing Planner is an internal planning tool used only by employees of gaynav. Accounts are created by an administrator; there is no
        public sign-up.
      </p>

      <h2>What Zing Planner stores</h2>
      <ul>
        <li>Your name, work email, role, time zone and notification preferences.</li>
        <li>The tasks, calendar blocks, time entries, chat messages and call recordings you and your colleagues create in Zing Planner.</li>
      </ul>

      <h2>Google Calendar</h2>
      <p>
        If you choose to connect a Google account, Zing Planner asks for access to your calendar events so it can show your Google events in
        Zing Planner and copy the blocks you plan in Zing Planner to your Google Calendar. Zing Planner stores the events it syncs and an encrypted access
        token. It does not read your email, contacts or any other Google data.
      </p>
      <p>
        Zing Planner&apos;s use of information received from Google APIs adheres to the Google API Services User Data Policy, including the
        Limited Use requirements. The data is used only to provide calendar sync to you, is not sold, is not used for advertising, and is
        not shared with anyone outside your company.
      </p>
      <p>You can disconnect Google at any time in Zing Planner under Settings → Integrations, which deletes the stored token.</p>

      <h2>Service providers</h2>
      <p>
        Zing Planner runs on hosting providers (Vercel for the website, Railway for the server and database). Video calls are carried by 8x8
        (Jitsi as a Service). Files in tables are stored privately in Cloudflare R2. The optional AI assistant sends the question you ask,
        plus the details needed to answer it (tasks and calendar, and the tables, notes and files it reads for a review), to OpenAI. It
        only reads what you yourself can see. If you use the microphone button, your recording is sent to OpenAI to be turned into
        text and is not stored by Zing Planner. Reading answers aloud uses your device&apos;s own voice; nothing is sent for that.
      </p>

      <h2>Your choices</h2>
      <p>
        Ask your administrator to correct or delete your account and data. For questions, contact{" "}
        <a className="text-accent hover:underline" href="mailto:dev@gaynav.com">
          dev@gaynav.com
        </a>
        .
      </p>
    </>
  );
}
