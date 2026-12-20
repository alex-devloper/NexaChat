import { Link } from "react-router-dom";

// Change this one line when the support mailbox changes.
const SUPPORT_EMAIL = "nexachat.help@gmail.com";
const UPDATED = "18 December 2026";

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div
      style={{
        maxWidth: 760,
        margin: "0 auto",
        padding: "28px 18px 60px",
        lineHeight: 1.65,
      }}
    >
      <Link to="/" style={{ fontWeight: 700, fontSize: 14 }}>
        ← NexaChat
      </Link>

      <h1 style={{ fontSize: 26, margin: "14px 0 4px" }}>{title}</h1>
      <p style={{ color: "var(--text-muted)", fontSize: 13, margin: 0 }}>
        Last updated: {UPDATED}
      </p>

      <div style={{ fontSize: 15 }}>{children}</div>

      <p style={{ color: "var(--text-muted)", fontSize: 13, marginTop: 26 }}>
        Questions? Write to{" "}
        <a href={`mailto:${SUPPORT_EMAIL}`} style={{ fontWeight: 700 }}>
          {SUPPORT_EMAIL}
        </a>
        .
      </p>
    </div>
  );
}

export function Terms() {
  return (
    <Shell title="Terms of Service">
      <p>
        NexaChat is a messaging app for chats, calls, photos and business
        profiles. By making an account you agree to these terms.
      </p>

      <h2>Your account</h2>
      <p>
        You must be 13 years or older. Keep your password private. You are
        responsible for what happens on your account.
      </p>

      <h2>Acceptable use</h2>
      <p>You may not use NexaChat to:</p>
      <ul>
        <li>send spam, threats, or illegal content;</li>
        <li>harass other people;</li>
        <li>impersonate a person or a business;</li>
        <li>break the law or the rights of others.</li>
      </ul>
      <p>We can remove content or close an account that breaks these rules.</p>

      <h2>Free, Pro and Business plans</h2>
      <p>
        Chat and calls are free. Free accounts see ads, can upload files up to
        5 MB and get normal photo quality.
      </p>
      <p>
        Pro (₹299 per month) removes ads and adds 25 MB uploads, HD photo
        quality, custom wallpaper, chat export and a Pro badge.
      </p>
      <p>
        Business (₹999 per month) includes everything in Pro and adds a
        Business badge on chats and a business profile card with name,
        category, description, address, website and hours.
      </p>
      <p>
        Prices include applicable taxes. A plan runs for 30 days from the
        payment date. Paid features stop when the plan ends.
      </p>

      <h2>Payments</h2>
      <p>
        Payments are handled by Razorpay. We do not store your card or bank
        details. When a plan ends, the business features stop until you pay
        again. We do not charge you automatically.
      </p>

      <h2>Service changes</h2>
      <p>
        We may change or stop a feature. If we stop the paid service for good,
        we refund the unused part of your plan.
      </p>

      <h2>Liability</h2>
      <p>
        NexaChat is provided as it is. We do not promise that the service will
        never stop or that messages will always arrive. To the extent the law
        allows, we are not liable for indirect loss.
      </p>
    </Shell>
  );
}

export function Privacy() {
  return (
    <Shell title="Privacy Policy">
      <p>
        This page explains what data NexaChat collects and how we use it.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>your name, username, email and password (stored hashed);</li>
        <li>your profile photo, about text and business details, if you add them;</li>
        <li>your messages, photos and videos, so they can be delivered;</li>
        <li>basic technical data such as last seen time and device type.</li>
      </ul>

      <h2>How we use it</h2>
      <p>
        We use your data to run the app: to deliver messages, show your profile,
        send calls and notifications, and to keep accounts safe.
      </p>

      <h2>Who can see your data</h2>
      <p>
        Your messages go only to the people in the chat. Your profile is visible
        to people who open your profile. We do not sell your data.
      </p>

      <h2>Service providers</h2>
      <p>
        We use hosting, a database, push notification and payment providers.
        They process data only to give us that service. Razorpay handles
        payments and sees the payment data you enter there.
      </p>

      <h2>Your choices</h2>
      <p>
        You can hide last seen in Settings. You can delete your account and your
        data from Settings → Delete account. You can also write to us to ask for
        deletion. When you delete your account, we remove your profile, chats,
        messages, photos and notification settings. We keep data only as long as
        we need it.
      </p>

      <h2>Reporting abuse</h2>
      <p>
        You can block a contact from chat settings. You can also report a contact
        from chat settings or write to us. We review reports and can remove
        content or close accounts that break the rules.
      </p>

      <h2>Security</h2>
      <p>
        Passwords are hashed. Traffic uses HTTPS. No system is fully safe, so
        use a strong password.
      </p>
    </Shell>
  );
}

export function Refund() {
  return (
    <Shell title="Refund and Cancellation Policy">
      <p>
        This policy applies to the paid Pro and Business plans of NexaChat.
      </p>

      <h2>Plan length</h2>
      <p>
        A plan is prepaid for 30 days. There is no automatic renewal, so you can
        cancel any time — you simply do not pay again.
      </p>

      <h2>Refunds</h2>
      <p>
        If a payment was charged twice, or you were charged but the plan did not
        start, write to us within 7 days. We check the payment and refund the
        full amount to the same method.
      </p>
      <p>
        If you used the plan and changed your mind, we can refund the unused full
        days within the first 7 days. After that we do not give refunds for the
        running month.
      </p>

      <h2>How long a refund takes</h2>
      <p>
        We approve a refund within 3 working days. Razorpay then sends the money
        back, usually in 5 to 7 working days.
      </p>

      <h2>How to ask</h2>
      <p>
        Send the payment id (it starts with <code>pay_</code>) and the email of
        your account to us. We reply on the same email.
      </p>
    </Shell>
  );
}
