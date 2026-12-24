import { Router } from "express";
import mongoose from "mongoose";

import PushSubscription from "../models/PushSubscription";
import FcmToken from "../models/FcmToken";
import { requireAuth } from "../middleware/auth";
import { deliveryLimiter, pushLimiter } from "../middleware/rateLimit";
import { getVapidPublicKey, pushIsConfigured } from "../lib/push";
import { fcmIsConfigured } from "../lib/fcm";
import {
  declineCallFromDevice,
  markCallRinging,
  markMessagesDeliveredForUser,
  sendMessageFromDevice,
} from "../socket";
import { cleanString, LIMITS } from "../utils/validate";

const router = Router();

const MAX_SUBSCRIPTIONS_PER_USER = 10;

/** GET /api/push/public-key — the key the browser needs to subscribe. */
router.get("/public-key", requireAuth, (_req, res) => {
  return res.json({
    enabled: pushIsConfigured(),
    publicKey: getVapidPublicKey(),
  });
});

/** POST /api/push/subscribe — store this browser's push endpoint. */
router.post("/subscribe", requireAuth, pushLimiter, async (req, res) => {
  try {
    if (!pushIsConfigured()) {
      return res
        .status(503)
        .json({ message: "Push notifications are not configured on the server" });
    }

    const endpoint = cleanString(req.body?.endpoint, 500);
    const p256dh = cleanString(req.body?.keys?.p256dh, 200);
    const auth = cleanString(req.body?.keys?.auth, 200);

    if (!endpoint || !p256dh || !auth) {
      return res.status(400).json({ message: "Invalid push subscription" });
    }

    if (!/^https:\/\//i.test(endpoint)) {
      return res.status(400).json({ message: "Invalid push endpoint" });
    }

    // Keep a hard cap per account so a single user cannot hoard endpoints.
    const count = await PushSubscription.countDocuments({ user: req.userId });
    const existing = await PushSubscription.findOne({ endpoint });

    if (!existing && count >= MAX_SUBSCRIPTIONS_PER_USER) {
      return res.status(429).json({
        message: "Too many notification devices for this account",
      });
    }

    await PushSubscription.findOneAndUpdate(
      { endpoint },
      {
        endpoint,
        p256dh,
        auth,
        user: new mongoose.Types.ObjectId(req.userId),
        userAgent: cleanString(req.headers["user-agent"] || "", 200),
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    return res.status(201).json({ ok: true });
  } catch (err) {
    console.error("push subscribe error:", err);
    return res.status(500).json({ message: "Could not save subscription" });
  }
});

/** POST /api/push/unsubscribe — remove this browser's subscription. */
router.post("/unsubscribe", requireAuth, pushLimiter, async (req, res) => {
  try {
    const endpoint = cleanString(req.body?.endpoint, 500);
    if (!endpoint) {
      return res.status(400).json({ message: "Endpoint required" });
    }

    // Scope by user: you can only remove your own subscriptions.
    await PushSubscription.deleteOne({ endpoint, user: req.userId });

    return res.json({ ok: true });
  } catch (err) {
    console.error("push unsubscribe error:", err);
    return res.status(500).json({ message: "Could not remove subscription" });
  }
});

/** POST /api/push/fcm-subscribe — store this device's FCM token (native APK). */
router.post("/fcm-subscribe", requireAuth, pushLimiter, async (req, res) => {
  try {
    const token = cleanString(req.body?.token, 500);
    if (!token) {
      return res.status(400).json({ message: "FCM token required" });
    }

    await FcmToken.findOneAndUpdate(
      { token },
      {
        token,
        user: new mongoose.Types.ObjectId(req.userId),
        userAgent: cleanString(req.headers["user-agent"] || "", 200),
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    return res.status(201).json({ ok: true });
  } catch (err) {
    console.error("fcm subscribe error:", err);
    return res.status(500).json({ message: "Could not save FCM token" });
  }
});

/** POST /api/push/fcm-unsubscribe — remove this device's FCM token. */
router.post("/fcm-unsubscribe", requireAuth, pushLimiter, async (req, res) => {
  try {
    const token = cleanString(req.body?.token, 500);
    if (!token) {
      return res.status(400).json({ message: "FCM token required" });
    }

    await FcmToken.deleteOne({ token, user: req.userId });
    return res.json({ ok: true });
  } catch (err) {
    console.error("fcm unsubscribe error:", err);
    return res.status(500).json({ message: "Could not remove FCM token" });
  }
});

/**
 * POST /api/push/fcm-delivered — the phone confirms that a message reached
 * the device (app open, background or closed). The device is identified by
 * its FCM token, so no login cookie is needed on the native side.
 */
router.post("/fcm-delivered", deliveryLimiter, async (req, res) => {
  try {
    const token = cleanString(req.body?.token, 500);
    const rawIds = Array.isArray(req.body?.messageIds)
      ? req.body.messageIds
      : [];
    const ids = rawIds
      .map(String)
      .filter((id: string) => mongoose.isValidObjectId(id))
      .slice(0, 100);

    if (!token || !ids.length) {
      return res.status(400).json({ message: "Invalid delivery receipt" });
    }

    const device = await FcmToken.findOne({ token }).select("user").lean();
    if (!device) {
      // Unknown or replaced token: nothing to mark.
      return res.json({ ok: true });
    }

    await markMessagesDeliveredForUser(String(device.user), ids);
    return res.json({ ok: true });
  } catch (err) {
    console.error("fcm delivered error:", err);
    return res.status(500).json({ message: "Could not save delivery receipt" });
  }
});

/** POST /api/push/call-ringing — the phone shows the incoming call and rings. */
router.post("/call-ringing", deliveryLimiter, async (req, res) => {
  try {
    const token = cleanString(req.body?.token, 500);
    const callId = cleanString(req.body?.callId, 64);
    if (!token || !callId) {
      return res.status(400).json({ message: "Invalid call receipt" });
    }

    const device = await FcmToken.findOne({ token }).select("user").lean();
    if (device) {
      markCallRinging(callId, String(device.user));
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error("call ringing error:", err);
    return res.status(500).json({ message: "Could not confirm ringing" });
  }
});

/** POST /api/push/call-decline — decline from the phone notification. */
router.post("/call-decline", deliveryLimiter, async (req, res) => {
  try {
    const token = cleanString(req.body?.token, 500);
    const callId = cleanString(req.body?.callId, 64);
    if (!token || !callId) {
      return res.status(400).json({ message: "Invalid call decline" });
    }

    const device = await FcmToken.findOne({ token }).select("user").lean();
    if (device) {
      declineCallFromDevice(callId, String(device.user));
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error("call decline error:", err);
    return res.status(500).json({ message: "Could not decline call" });
  }
});

/**
 * POST /api/push/reply — a message typed in the phone notification's Reply
 * action while the app is closed or in the background. The device is
 * identified by its FCM token, the same way as the delivery receipt.
 */
router.post("/reply", deliveryLimiter, async (req, res) => {
  try {
    const token = cleanString(req.body?.token, 500);
    const toUserId = cleanString(req.body?.toUserId, 64);
    const text = cleanString(req.body?.message, LIMITS.message);

    if (!token || !toUserId || !text || !mongoose.isValidObjectId(toUserId)) {
      return res.status(400).json({ message: "Invalid reply" });
    }

    const device = await FcmToken.findOne({ token }).select("user").lean();
    if (!device) {
      return res.status(404).json({ message: "Device not registered" });
    }

    const sent = await sendMessageFromDevice(
      String(device.user),
      toUserId,
      text
    );
    if (!sent) {
      return res.status(400).json({ message: "Could not send reply" });
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error("push reply error:", err);
    return res.status(500).json({ message: "Could not send reply" });
  }
});

/** GET /api/push/fcm-status — is FCM configured on the server. */
router.get("/fcm-status", requireAuth, (_req, res) => {
  return res.json({ configured: fcmIsConfigured() });
});

export default router;
