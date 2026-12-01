export const metadata = { title: "Terms · Zing Planner" };

export default function TermsPage() {
  return (
    <>
      <h1>Terms of use</h1>
      <p>Last updated: November 12, 2026</p>
      <p>
        Zing Planner is provided by gaynav for use by its employees to plan work, track time and communicate. By signing in you agree to use it
        for company work and in line with company policies.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>Keep your password private. Tell an administrator straight away if you think someone else has used your account.</li>
        <li>Administrators can create, change and deactivate accounts.</li>
      </ul>

      <h2>Content and recordings</h2>
      <ul>
        <li>Work you add to Zing Planner belongs to the company.</li>
        <li>Only record a call after telling everyone in it. Zing Planner shows a recording notice to all participants.</li>
      </ul>

      <h2>Availability</h2>
      <p>Zing Planner is an internal tool provided as is. We may change or pause features at any time.</p>

      <h2>Contact</h2>
      <p>
        Questions:{" "}
        <a className="text-accent hover:underline" href="mailto:dev@gaynav.com">
          dev@gaynav.com
        </a>
        .
      </p>
    </>
  );
}
