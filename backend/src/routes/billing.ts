import { Router } from "express";
import crypto from "crypto";
import mongoose from "mongoose";
import User, { toPublicUser } from "../models/User";
import { requireAuth } from "../middleware/auth";
import {
  PLAN_FEATURES,
  PLAN_PRICES_PAISE,
  getActivePlan,
} from "../lib/plans";

const router = Router();

function razorpayConfigured(): boolean {
  return !!process.env.RAZORPAY_KEY_ID && !!process.env.RAZORPAY_KEY_SECRET;
}

/** GET /api/billing/status — current plan info for the signed-in user. */
router.get("/status", requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ message: "User not found" });

    const activePlan = getActivePlan(user);

    return res.json({
      accountType: user.accountType,
      plan: user.plan,
      planExpiresAt: user.planExpiresAt,
      activePlan,
      active: activePlan !== "free",
      configured: razorpayConfigured(),
      prices: PLAN_PRICES_PAISE,
      features: PLAN_FEATURES,
    });
  } catch (err) {
    console.error("billing status error:", err);
    return res.status(500).json({ message: "Could not load billing status" });
  }
});

/** POST /api/billing/create-order — { plan: "pro"|"business" } */
router.post("/create-order", requireAuth, async (req, res) => {
  try {
    if (!razorpayConfigured()) {
      return res.status(503).json({ message: "Billing is not configured" });
    }

    const plan = req.body?.plan;
    if (plan === "business") {
      return res.status(400).json({ message: "Business plan is not available yet" });
    }
    if (plan !== "pro") {
      return res.status(400).json({ message: "plan must be pro" });
    }

    const amount = PLAN_PRICES_PAISE[plan as "pro"];
    const keyId = process.env.RAZORPAY_KEY_ID as string;
    const keySecret = process.env.RAZORPAY_KEY_SECRET as string;

    const receipt = `nx_${req.userId}_${Date.now()}`.slice(0, 40);

    const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const response = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount,
        currency: "INR",
        receipt,
        notes: { userId: req.userId, plan },
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error("razorpay create-order failed:", response.status, text);
      return res.status(502).json({ message: "Could not create payment order" });
    }

    const order = (await response.json()) as { id: string; amount: number; currency: string };

    return res.json({
      keyId,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      plan,
    });
  } catch (err) {
    console.error("create-order error:", err);
    return res.status(500).json({ message: "Could not create payment order" });
  }
});

/** POST /api/billing/verify — verify signature and activate plan. */
router.post("/verify", requireAuth, async (req, res) => {
  try {
    if (!razorpayConfigured()) {
      return res.status(503).json({ message: "Billing is not configured" });
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, plan } =
      req.body || {};

    if (
      typeof razorpay_order_id !== "string" ||
      typeof razorpay_payment_id !== "string" ||
      typeof razorpay_signature !== "string" ||
      (plan !== "pro" && plan !== "business")
    ) {
      return res.status(400).json({ message: "Invalid payment details" });
    }

    const keyId = process.env.RAZORPAY_KEY_ID as string;
    const keySecret = process.env.RAZORPAY_KEY_SECRET as string;
    const amount = PLAN_PRICES_PAISE[plan as "pro" | "business"];
    const expected = crypto
      .createHmac("sha256", keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    if (expected !== razorpay_signature) {
      return res.status(400).json({ message: "Payment verification failed" });
    }

    // The plan and amount must come from the order this server created, not
    // from the browser. Otherwise a paid "pro" order could be claimed as
    // "business".
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const orderRes = await fetch(
      `https://api.razorpay.com/v1/orders/${encodeURIComponent(
        razorpay_order_id
      )}`,
      { headers: { Authorization: `Basic ${auth}` } }
    );

    if (!orderRes.ok) {
      console.error("razorpay verify order fetch failed:", orderRes.status);
      return res.status(502).json({ message: "Could not verify payment" });
    }

    const order = (await orderRes.json()) as {
      amount?: number;
      currency?: string;
      notes?: { userId?: string; plan?: string };
    };

    if (
      order.amount !== amount ||
      order.currency !== "INR" ||
      order.notes?.userId !== req.userId ||
      order.notes?.plan !== plan
    ) {
      return res.status(400).json({ message: "Payment verification failed" });
    }

    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ message: "User not found" });

    if (plan === "business") user.accountType = "business";
    user.plan = plan;
    const now = Date.now();
    const current = user.planExpiresAt ? new Date(user.planExpiresAt).getTime() : 0;
    const start = current > now ? current : now;
    user.planExpiresAt = new Date(start + 30 * 24 * 60 * 60 * 1000);
    // Lets the webhook recognize a payment already applied here.
    user.planPaymentId = razorpay_payment_id;

    await user.save();

    return res.json({ user: toPublicUser(user) });
  } catch (err) {
    console.error("verify error:", err);
    return res.status(500).json({ message: "Could not verify payment" });
  }
});

export default router;