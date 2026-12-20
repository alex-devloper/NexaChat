import { Request, Response } from "express";
import crypto from "crypto";
import User from "../models/User";

const PLAN_DAYS = 30;

/**
 * Razorpay webhook: activates a plan even when the browser closes
 * right after payment. Mounted before express.json so the raw body
 * is available for signature verification.
 */
export async function razorpayWebhook(req: Request, res: Response) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    console.error("razorpay webhook: RAZORPAY_WEBHOOK_SECRET is not set");
    return res.status(503).json({ message: "Webhook is not configured" });
  }

  const signature = req.headers["x-razorpay-signature"];
  if (typeof signature !== "string") {
    return res.status(400).json({ message: "Missing signature" });
  }

  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
  const expected = crypto.createHmac("sha256", secret).update(raw).digest("hex");

  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(400).json({ message: "Invalid signature" });
  }

  // Always answer 200 after this point so Razorpay stops retrying on
  // events we do not use.
  try {
    const event = JSON.parse(raw.toString("utf8") || "{}");
    const type: string = event?.event || "";

    if (type !== "payment.captured" && type !== "order.paid") {
      return res.json({ ok: true, ignored: type });
    }

    const payment = event?.payload?.payment?.entity || {};
    const paymentId: string = payment.id || "";
    const notes = payment.notes || {};
    const userId: string = notes.userId || "";
    const plan: string = notes.plan || "";

    if (!userId || (plan !== "pro" && plan !== "business")) {
      console.error("razorpay webhook: missing userId or plan in notes", paymentId);
      return res.json({ ok: true, skipped: true });
    }

    const user = await User.findById(userId);
    if (!user) {
      console.error("razorpay webhook: user not found", userId);
      return res.json({ ok: true, skipped: true });
    }

    // Same payment must not extend the plan twice.
    if (paymentId && user.planPaymentId === paymentId) {
      return res.json({ ok: true, duplicate: true });
    }

    const now = Date.now();
    const current = user.planExpiresAt ? new Date(user.planExpiresAt).getTime() : 0;
    const start = current > now ? current : now;

    if (plan === "business") user.accountType = "business";
    user.plan = plan as "pro" | "business";
    user.planExpiresAt = new Date(start + PLAN_DAYS * 24 * 60 * 60 * 1000);
    if (paymentId) user.planPaymentId = paymentId;

    await user.save();

    return res.json({ ok: true });
  } catch (err) {
    console.error("razorpay webhook error:", err);
    return res.json({ ok: true });
  }
}

export default razorpayWebhook;
