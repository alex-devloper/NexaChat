import crypto from "crypto";
import { Router } from "express";
import bcrypt from "bcryptjs";
import User, { toPublicUser } from "../models/User";
import { requireAuth, signToken } from "../middleware/auth";
import { authLimiter, loginLimiter, searchLimiter } from "../middleware/rateLimit";
import {
  cleanString,
  isValidEmail,
  isValidPassword,
  isValidUsername,
  LIMITS,
} from "../utils/validate";

const router = Router();

const AUTH_COOKIE = "nexachat_token";

function authCookieOptions() {
  const isProduction = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: (isProduction ? "none" : "lax") as "none" | "lax",
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
}

const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;
const RESET_OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const OTP_LOCK_MS = 10 * 60 * 1000;

function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * The website address used in email links. APP_URL wins, but an APP_URL that
 * points at the API itself (a common mistake) made reset links open the API
 * and show {"message":"Not found"}. In that case the page that asked wins.
 */
function resolveSiteUrl(origin: string, requestHost?: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const configured = process.env.APP_URL?.replace(/\/+$/, "");
  const fallback = cleanOrigin.startsWith("http")
    ? cleanOrigin
    : "http://localhost:5173";

  if (!configured) return fallback;

  try {
    if (requestHost && new URL(configured).host === requestHost) {
      return fallback;
    }
  } catch {
    return fallback;
  }

  return configured;
}

/** POST /api/auth/signup */
router.post("/signup", authLimiter, async (req, res) => {
  try {
    const name = cleanString(req.body?.name, LIMITS.name);
    const normalizedUsername = cleanString(
      req.body?.username,
      LIMITS.username
    ).toLowerCase();
    const normalizedEmail = cleanString(
      req.body?.email,
      LIMITS.email
    ).toLowerCase();
    const password =
      typeof req.body?.password === "string" ? req.body.password : "";

    if (!name || !normalizedUsername || !normalizedEmail || !password) {
      return res
        .status(400)
        .json({ message: "Name, username, email and password are required" });
    }

    if (!isValidUsername(normalizedUsername)) {
      return res.status(400).json({
        message:
          "Username must be 3-24 characters (letters, numbers, dot or underscore)",
      });
    }

    if (!isValidEmail(normalizedEmail)) {
      return res
        .status(400)
        .json({ message: "Please enter a valid email address" });
    }

    if (!isValidPassword(password)) {
      return res
        .status(400)
        .json({ message: "Password must be 6-128 characters" });
    }

    const existing = await User.findOne({
      $or: [{ email: normalizedEmail }, { username: normalizedUsername }],
    });

    if (existing) {
      return res
        .status(409)
        .json({ message: "Email or username already registered" });
    }

    const hashed = await bcrypt.hash(String(password), 10);

    const user = await User.create({
      name,
      username: normalizedUsername,
      email: normalizedEmail,
      password: hashed,
      about: "",
      profilePic: "",
    });

    const token = signToken(user._id.toString(), user.tokenVersion ?? 0);

    res.cookie(AUTH_COOKIE, token, authCookieOptions());

    // The session lives in the HttpOnly cookie only; never send it to JS.
    return res.status(201).json({
      message: "Signup successful 🎉",
      user: toPublicUser(user),
    });
  } catch (err) {
    console.error("signup error:", err);
    return res.status(500).json({ message: "Signup failed" });
  }
});

/** POST /api/auth/login */
router.post("/login", loginLimiter, async (req, res) => {
  try {
    const emailOrUsername = cleanString(
      req.body?.emailOrUsername,
      LIMITS.email
    );
    const password =
      typeof req.body?.password === "string" ? req.body.password : "";

    if (!emailOrUsername || !password) {
      return res
        .status(400)
        .json({ message: "Email/username and password are required" });
    }

    const identifier = emailOrUsername.toLowerCase();

    const user = await User.findOne({
      $or: [{ email: identifier }, { username: identifier }],
    });

    if (!user) {
      return res.status(401).json({ message: "Invalid credentials" });
    }

    const ok = await bcrypt.compare(String(password), user.password);
    if (!ok) {
      return res.status(401).json({ message: "Invalid credentials" });
    }

    // Presence is set by the socket only, so a login that never connects
    // (or an app closed right away) cannot show a stale "Online".
    user.lastSeen = new Date();
    await user.save();

    const token = signToken(user._id.toString(), user.tokenVersion ?? 0);
    res.cookie(AUTH_COOKIE, token, authCookieOptions());

    return res.json({
      user: toPublicUser(user),
    });
  } catch (err) {
    console.error("login error:", err);
    return res.status(500).json({ message: "Login failed" });
  }
});

/** GET /api/auth/search/:query (private) */
router.get("/search/:query", requireAuth, searchLimiter, async (req, res) => {
  try {
    const q = cleanString(req.params.query, LIMITS.search).toLowerCase();
    if (!q) return res.status(400).json({ message: "Search text required" });

    const user = await User.findOne({ username: q });

    if (!user || user._id.toString() === req.userId) {
      return res.status(404).json({ message: "User not found" });
    }

    return res.json({
      user: {
        userId: user._id.toString(),
        name: user.name,
        username: user.username,
        profilePic: user.profilePic || "",
      },
    });
  } catch (err) {
    console.error("search error:", err);
    return res.status(500).json({ message: "Search failed" });
  }
});

/** GET /api/auth/suggest?q=... (private) — live username suggestions */
router.get("/suggest", requireAuth, searchLimiter, async (req, res) => {
  try {
    const raw = cleanString(req.query.q, LIMITS.search).toLowerCase();

    // Too short to be useful (and keeps the query cheap).
    if (raw.length < 2) return res.json({ users: [] });

    const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const contains = new RegExp(escaped, "i");

    const matches = await User.find({
      _id: { $ne: req.userId },
      $or: [{ username: contains }, { name: contains }],
    })
      .select("name username profilePic")
      .limit(40)
      .lean();

    // Prefix matches first (like typing "chi" → "chiraj"), then name matches.
    const rank = (u: {
      name?: string;
      username?: string;
    }): number => {
      const username = (u.username || "").toLowerCase();
      const name = (u.name || "").toLowerCase();
      if (username.startsWith(raw)) return 0;
      if (name.startsWith(raw)) return 1;
      if (username.includes(raw)) return 2;
      return 3;
    };

    const users = matches
      .map((u) => ({ u, r: rank(u) }))
      .sort(
        (a, b) =>
          a.r - b.r ||
          (a.u.username || "").localeCompare(b.u.username || "")
      )
      .slice(0, 8)
      .map(({ u }) => ({
        userId: String(u._id),
        name: u.name,
        username: u.username,
        profilePic: u.profilePic || "",
      }));

    return res.json({ users });
  } catch (err) {
    console.error("suggest error:", err);
    return res.status(500).json({ message: "Search failed" });
  }
});

/** POST /api/auth/forgot-password */
router.post("/forgot-password", authLimiter, async (req, res) => {
  try {
    const email = cleanString(req.body?.email, LIMITS.email).toLowerCase();
    if (!isValidEmail(email)) {
      return res.status(400).json({ message: "Please enter a valid email" });
    }

    const user = await User.findOne({ email });

    // Same response either way: never reveal whether an email is registered.
    const genericMessage =
      "If that email is registered, a password reset link has been sent.";

    if (!user) {
      return res.json({ message: genericMessage });
    }

    const rawToken = crypto.randomBytes(32).toString("hex");

    user.resetTokenHash = hashToken(rawToken);
    user.resetTokenExpiry = new Date(Date.now() + RESET_TOKEN_TTL_MS);

    // OTP for password reset: 6 digits, hashed, short-lived.
    const otp = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
    user.resetOtpHash = hashToken(otp);
    user.resetOtpExpiry = new Date(Date.now() + RESET_OTP_TTL_MS);
    user.resetOtpAttempts = 0;
    user.resetOtpLockedUntil = null;

    await user.save();

    const resetBaseUrl = resolveSiteUrl(
      cleanString(req.headers.origin, 200),
      req.headers.host
    );

    const resetUrl = `${resetBaseUrl}/reset-password?token=${rawToken}`;

    const isProduction = process.env.NODE_ENV === "production";

    const expose = !isProduction && process.env.EXPOSE_RESET_TOKEN === "true";

    // Optional email delivery via Resend (set RESEND_API_KEY + MAIL_FROM).
    const resendKey = process.env.RESEND_API_KEY;
    if (resendKey) {
      try {
        const mailRes = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${resendKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: process.env.MAIL_FROM || "NexaChat <onboarding@resend.dev>",
            to: [email],
            subject: "Reset your NexaChat password",
            html: `<p>Your password reset code is:</p><p style="font-size:24px;font-weight:700;letter-spacing:4px">${otp}</p><p>This code expires in 10 minutes.</p><p>If you did not request this, ignore this email.</p>`,
          }),
        });

        // fetch does not throw on 401/403/422, so a rejected send looked fine.
        if (!mailRes.ok) {
          console.error(
            "forgot-password email rejected:",
            mailRes.status,
            (await mailRes.text()).slice(0, 300)
          );
        }
      } catch (mailErr) {
        console.error("forgot-password email error:", mailErr);
      }
    } else if (!isProduction) {
      console.log(`🔐 Password reset OTP (dev only): ${otp}`);
    } else {
      console.warn(
        "No mail provider is configured: a password reset link was generated but not delivered."
      );
    }

    const payload: Record<string, unknown> = { message: genericMessage };

    if (expose) {
      payload.resetToken = rawToken;
      payload.resetUrl = resetUrl;
      payload.resetOtp = otp;
    }

    return res.json(payload);
  } catch (err) {
    console.error("forgot-password error:", err);
    return res.status(500).json({ message: "Could not process request" });
  }
});

/** POST /api/auth/verify-reset-otp — check the OTP and issue a short-lived reset token. */
router.post("/verify-reset-otp", authLimiter, async (req, res) => {
  try {
    const email = cleanString(req.body?.email, LIMITS.email).toLowerCase();
    const otp = cleanString(req.body?.otp, 10);

    if (!email || !otp) {
      return res
        .status(400)
        .json({ message: "Email and reset code are required" });
    }

    const user = await User.findOne({ email });
    if (!user || !user.resetOtpHash || !user.resetOtpExpiry) {
      return res.status(400).json({ message: "Invalid or expired reset code" });
    }

    if (
      user.resetOtpLockedUntil &&
      new Date(user.resetOtpLockedUntil).getTime() > Date.now()
    ) {
      return res
        .status(429)
        .json({ message: "Too many attempts. Try again in a few minutes." });
    }

    const expired = new Date(user.resetOtpExpiry).getTime() <= Date.now();
    const matches = user.resetOtpHash === hashToken(otp);

    if (expired || !matches) {
      user.resetOtpAttempts = (user.resetOtpAttempts ?? 0) + 1;
      if (user.resetOtpAttempts >= MAX_OTP_ATTEMPTS) {
        user.resetOtpLockedUntil = new Date(Date.now() + OTP_LOCK_MS);
        user.resetOtpHash = null;
        user.resetOtpExpiry = null;
        user.resetOtpAttempts = 0;
      }
      await user.save();
      return res.status(400).json({ message: "Invalid or expired reset code" });
    }

    // OTP is consumed; a short-lived token lets the user set a new password.
    const rawToken = crypto.randomBytes(32).toString("hex");
    user.resetTokenHash = hashToken(rawToken);
    user.resetTokenExpiry = new Date(Date.now() + 5 * 60 * 1000);
    user.resetOtpHash = null;
    user.resetOtpExpiry = null;
    user.resetOtpAttempts = 0;
    user.resetOtpLockedUntil = null;
    await user.save();

    return res.json({ resetToken: rawToken });
  } catch (err) {
    console.error("verify-reset-otp error:", err);
    return res.status(500).json({ message: "Could not verify code" });
  }
});

/** POST /api/auth/reset-password */
router.post("/reset-password", authLimiter, async (req, res) => {
  try {
    const token = cleanString(req.body?.token, 200);
    const newPassword =
      typeof req.body?.newPassword === "string" ? req.body.newPassword : "";

    if (!newPassword) {
      return res
        .status(400)
        .json({ message: "New password is required" });
    }

    if (!isValidPassword(newPassword)) {
      return res
        .status(400)
        .json({ message: "Password must be 6-128 characters" });
    }

    if (!token) {
      return res
        .status(400)
        .json({ message: "Reset token is required" });
    }

    const user = await User.findOne({
      resetTokenHash: hashToken(token),
      resetTokenExpiry: { $gt: new Date() },
    });

    if (!user) {
      return res.status(400).json({ message: "Invalid or expired reset link" });
    }

    user.password = await bcrypt.hash(newPassword, 10);
    user.resetTokenHash = null;
    user.resetTokenExpiry = null;
    user.resetOtpHash = null;
    user.resetOtpExpiry = null;
    user.resetOtpAttempts = 0;
    user.resetOtpLockedUntil = null;
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();

    return res.json({ message: "Password reset successful ✅" });
  } catch (err) {
    console.error("reset-password error:", err);
    return res.status(500).json({ message: "Could not reset password" });
  }
});

/** POST /api/auth/change-password — logged in users only */
router.post("/change-password", requireAuth, authLimiter, async (req, res) => {
  try {
    const currentPassword =
      typeof req.body?.currentPassword === "string"
        ? req.body.currentPassword
        : "";
    const newPassword =
      typeof req.body?.newPassword === "string" ? req.body.newPassword : "";

    if (!currentPassword || !newPassword) {
      return res
        .status(400)
        .json({ message: "Current and new password are required" });
    }

    if (!isValidPassword(newPassword)) {
      return res
        .status(400)
        .json({ message: "Password must be 6-128 characters" });
    }

    if (currentPassword === newPassword) {
      return res
        .status(400)
        .json({ message: "New password must be different" });
    }

    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ message: "User not found" });

    const ok = await bcrypt.compare(currentPassword, user.password);
    if (!ok) {
      return res.status(401).json({ message: "Current password is incorrect" });
    }

    user.password = await bcrypt.hash(newPassword, 10);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();

    // Old tokens are invalid now, so give this device a fresh session token.
    const token = signToken(user._id.toString(), user.tokenVersion);
    res.cookie(AUTH_COOKIE, token, authCookieOptions());

    return res.json({ message: "✅ Password changed successfully" });
  } catch (err) {
    console.error("change-password error:", err);
    return res.status(500).json({ message: "Could not change password" });
  }
});

/** POST /api/auth/logout — clear the session cookie. */
router.post("/logout", (_req, res) => {
  res.clearCookie(AUTH_COOKIE, authCookieOptions());
  return res.json({ message: "Logged out" });
});

export default router;
