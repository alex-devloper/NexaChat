import { Link, Navigate } from "react-router-dom";

import AdSlot from "../components/AdSlot";

const SUPPORT_EMAIL = "nexachat.help@gmail.com";

/**
 * Public home page. Anyone can open it without an account, so visitors and
 * the AdSense review team can read what NexaChat is before signing up.
 */
export default function Welcome() {
  // Signed-in users go straight to their chats.
  if (localStorage.getItem("user")) {
    return <Navigate to="/chat" replace />;
  }

  return (
    <div className="wl-page">
      <header className="wl-nav">
        <Link to="/" className="wl-brand">
          <img className="brand-logo" src="/nexachat-logo.svg" alt="" />
          <span className="brand-name">NexaChat</span>
        </Link>
        <div className="wl-nav-actions">
          <Link to="/login" className="wl-btn wl-btn-ghost">
            Log in
          </Link>
          <Link to="/signup" className="wl-btn wl-btn-primary">
            Create account
          </Link>
        </div>
      </header>

      <main>
        <section className="wl-hero">
          <h1>Private chat, voice and video calls</h1>
          <p className="wl-hero-sub">
            NexaChat is a fast and simple messaging app. Send messages, share
            photos and videos, and make voice or video calls with the people you
            care about. It works in your browser and on Android.
          </p>
          <div className="wl-hero-actions">
            <Link to="/signup" className="wl-btn wl-btn-primary">
              Get started free
            </Link>
            <Link to="/login" className="wl-btn wl-btn-ghost">
              I have an account
            </Link>
          </div>
        </section>

        <section className="wl-section">
          <h2>What you can do</h2>
          <div className="wl-grid">
            <div className="wl-card">
              <h3>Instant chat</h3>
              <p>
                Send text messages that arrive right away. See when your
                messages are delivered and read.
              </p>
            </div>
            <div className="wl-card">
              <h3>Voice and video calls</h3>
              <p>
                Call your contacts directly from the chat. Accept or decline
                calls without leaving the app.
              </p>
            </div>
            <div className="wl-card">
              <h3>Photos and videos</h3>
              <p>
                Share photos, videos and files in any chat. Free accounts can
                send files up to 5 MB.
              </p>
            </div>
            <div className="wl-card">
              <h3>Your privacy</h3>
              <p>
                Your messages go only to the people in the chat. We do not sell
                your data. You can hide last seen or delete your account any
                time.
              </p>
            </div>
            <div className="wl-card">
              <h3>Notifications</h3>
              <p>
                Get an alert when a new message or call comes in, so you never
                miss an important chat.
              </p>
            </div>
            <div className="wl-card">
              <h3>Works on phone and computer</h3>
              <p>
                Use NexaChat in a web browser or install the Android app. Your
                chats stay in the same account.
              </p>
            </div>
          </div>
        </section>

        <AdSlot />

        <section className="wl-section">
          <h2>How it works</h2>
          <ol className="wl-steps">
            <li>
              <strong>Create a free account.</strong> Sign up with your name,
              username, email and a password.
            </li>
            <li>
              <strong>Find your people.</strong> Search a name or username and
              start a chat.
            </li>
            <li>
              <strong>Talk, call and share.</strong> Send messages, photos and
              videos, or start a voice or video call.
            </li>
          </ol>
        </section>

        <section className="wl-section">
          <h2>Free and Pro plans</h2>
          <div className="wl-grid wl-grid-2">
            <div className="wl-card">
              <h3>Free</h3>
              <p>Chat, calls, photos and videos at no cost.</p>
              <ul>
                <li>Shows ads</li>
                <li>File uploads up to 5 MB</li>
                <li>Normal photo quality</li>
              </ul>
            </div>
            <div className="wl-card wl-card-pro">
              <h3>Pro — ₹299 per month</h3>
              <p>For people who want a clean and faster experience.</p>
              <ul>
                <li>No ads</li>
                <li>File uploads up to 25 MB</li>
                <li>HD photo quality</li>
                <li>Custom chat wallpaper</li>
                <li>Export chat history</li>
                <li>Pro badge on your profile</li>
              </ul>
            </div>
          </div>
          <p className="wl-note">
            A plan runs for 30 days. There is no automatic renewal. You can
            upgrade from Settings after you log in.
          </p>
        </section>

        <AdSlot />

        <section className="wl-section">
          <h2>Questions</h2>
          <div className="wl-faq">
            <div>
              <h3>Is NexaChat free?</h3>
              <p>
                Yes. You can chat, make calls and share photos without paying.
                The free plan shows ads. You can remove ads with the Pro plan.
              </p>
            </div>
            <div>
              <h3>Can I delete my account?</h3>
              <p>
                Yes. After you log in, go to Settings and choose Delete account.
                We remove your profile, chats and messages.
              </p>
            </div>
            <div>
              <h3>Do you sell my data?</h3>
              <p>
                No. We use your data only to run the app. Read our privacy
                policy for the full details.
              </p>
            </div>
            <div>
              <h3>How do I get help?</h3>
              <p>
                Write to{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. We reply
                on the same email.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="wl-footer">
        <Link to="/terms">Terms of Service</Link>
        <Link to="/privacy">Privacy Policy</Link>
        <Link to="/refund">Refund Policy</Link>
        <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
        <span>© {new Date().getFullYear()} NexaChat</span>
      </footer>
    </div>
  );
}
