import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { api } from "../lib/api";

export default function ForgotPassword() {
  const navigate = useNavigate();

  const [step, setStep] = useState<"request" | "verify" | "reset">("request");

  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  const [msg, setMsg] = useState("");
  const [isError, setIsError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    if (!email.trim()) {
      setMsg("Please enter your email address");
      setIsError(true);
      return;
    }

    setLoading(true);
    setMsg("");
    setIsError(false);

    try {
      const res = await api.post("/api/auth/forgot-password", {
        email: email.trim(),
      });

      setMsg(res.data?.message || "If that email is registered, a reset code has been sent.");
      setStep("verify");
    } catch (err: unknown) {
      const text =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Could not send the code. Please try again.";
      setMsg(text);
      setIsError(true);
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    if (otp.trim().length !== 6) {
      setMsg("Enter the 6-digit code");
      setIsError(true);
      return;
    }

    setLoading(true);
    setMsg("");
    setIsError(false);

    try {
      const res = await api.post("/api/auth/verify-reset-otp", {
        email: email.trim(),
        otp: otp.trim(),
      });

      setResetToken(res.data?.resetToken || "");
      setMsg("Code verified. Now set a new password.");
      setStep("reset");
    } catch (err: unknown) {
      const text =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Could not verify the code. Please try again.";
      setMsg(text);
      setIsError(true);
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    if (password.length < 6) {
      setMsg("Password must be at least 6 characters");
      setIsError(true);
      return;
    }

    if (password !== confirm) {
      setMsg("Both passwords must match");
      setIsError(true);
      return;
    }

    setLoading(true);
    setMsg("");
    setIsError(false);

    try {
      await api.post("/api/auth/reset-password", {
        token: resetToken,
        newPassword: password,
      });

      setDone(true);
      setMsg("Password updated. You can now sign in.");
    } catch (err: unknown) {
      const text =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Could not reset your password. Please try again.";
      setMsg(text);
      setIsError(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <Link to="/login" className="auth-back">
          ← Back to login
        </Link>

        <div className="auth-brand">
          <img className="brand-logo" src="/nexachat-logo.svg" alt="" />
          <span className="brand-name">NexaChat</span>
        </div>

        {done ? (
          <>
            <h1 className="auth-title">Password updated</h1>
            <p className="auth-sub">
              Your new password is ready. Sign in to get back to your chats.
            </p>

            <button
              type="button"
              className="auth-submit"
              onClick={() => navigate("/login")}
            >
              Continue to login
            </button>
          </>
        ) : step === "request" ? (
          <>
            <h1 className="auth-title">Trouble logging in?</h1>
            <p className="auth-sub">
              Enter your email and we&apos;ll send you a 6-digit reset code.
            </p>

            <form className="auth-form" onSubmit={handleRequest}>
              <label className="auth-label" htmlFor="forgot-email">
                Email address
              </label>
              <input
                id="forgot-email"
                className="auth-input"
                type="email"
                placeholder="you@example.com"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />

              <button
                type="submit"
                className="auth-submit"
                disabled={loading || !email.trim()}
              >
                {loading ? "Sending code…" : "Send reset code"}
              </button>
            </form>

            {msg && (
              <div className={isError ? "auth-error" : "auth-success"}>{msg}</div>
            )}
          </>
        ) : step === "verify" ? (
          <>
            <h1 className="auth-title">Enter reset code</h1>
            <p className="auth-sub">
              We sent a 6-digit code to <strong>{email}</strong>. It expires in
              10 minutes.
            </p>

            <form className="auth-form" onSubmit={handleVerify}>
              <label className="auth-label" htmlFor="reset-otp">
                Reset code
              </label>
              <input
                id="reset-otp"
                className="auth-input"
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="123456"
                value={otp}
                onChange={(e) =>
                  setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
              />

              <button
                type="submit"
                className="auth-submit"
                disabled={loading || otp.length !== 6}
              >
                {loading ? "Verifying…" : "Verify code"}
              </button>
            </form>

            {msg && (
              <div className={isError ? "auth-error" : "auth-success"}>{msg}</div>
            )}

            <div className="auth-links">
              <button
                type="button"
                className="auth-link-btn"
                onClick={() => {
                  setStep("request");
                  setOtp("");
                  setMsg("");
                  setIsError(false);
                }}
              >
                Use a different email
              </button>
            </div>
          </>
        ) : (
          <>
            <h1 className="auth-title">Set new password</h1>
            <p className="auth-sub">
              Code verified. Choose a new password for your account.
            </p>

            <form className="auth-form" onSubmit={handleReset}>
              <label className="auth-label" htmlFor="reset-pass">
                New password
              </label>
              <input
                id="reset-pass"
                className="auth-input"
                type="password"
                placeholder="At least 6 characters"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />

              <label className="auth-label" htmlFor="reset-confirm">
                Confirm password
              </label>
              <input
                id="reset-confirm"
                className="auth-input"
                type="password"
                placeholder="Repeat password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />

              <button
                type="submit"
                className="auth-submit"
                disabled={loading || !password || !confirm}
              >
                {loading ? "Updating…" : "Reset password"}
              </button>
            </form>

            {msg && (
              <div className={isError ? "auth-error" : "auth-success"}>{msg}</div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
