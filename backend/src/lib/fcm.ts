import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import FcmToken from "../models/FcmToken";

let initialized = false;
let loggedMissing = false;

function ensureInitialized(): boolean {
  if (initialized) return true;
  if (getApps().length > 0) {
    initialized = true;
    return true;
  }

  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "").trim();
  const path = (process.env.FIREBASE_SERVICE_ACCOUNT_PATH || "").trim();

  try {
    let creds: any = null;

    if (raw) {
      // Dashboards often paste the JSON wrapped in quotes, or as base64.
      const text = raw.replace(/^["']|["']$/g, "");
      try {
        creds = JSON.parse(text);
      } catch {
        try {
          creds = JSON.parse(Buffer.from(text, "base64").toString("utf8"));
        } catch {
          creds = null;
        }
      }

      // Some dashboards turn real newlines into "\n" inside private_key.
      if (creds && typeof creds.private_key === "string") {
        creds.private_key = creds.private_key.replace(/\\n/g, "\n");
      }
    } else if (path) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      creds = require(path);
    }

    if (!creds || !creds.project_id || !creds.private_key) {
      if (!loggedMissing) {
        loggedMissing = true;
        console.warn(
          "FCM not configured: set FIREBASE_SERVICE_ACCOUNT_JSON to the Firebase service account JSON."
        );
      }
      return false;
    }

    initializeApp({ credential: cert(creds) });
    initialized = true;
    return true;
  } catch (err) {
    console.error("FCM init failed:", err);
  }

  return false;
}

export function fcmIsConfigured(): boolean {
  return ensureInitialized();
}

export type FcmPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
  messageId?: string;
  senderId?: string;
  type?: string;
  callId?: string;
  callType?: string;
  fromUserId?: string;
  fromName?: string;
  ttlMs?: number;
};

export async function sendFcmToUser(
  userId: string,
  payload: FcmPayload
): Promise<void> {
  if (!ensureInitialized()) return;

  const tokens = await FcmToken.find({ user: userId }).select("token");
  if (tokens.length === 0) return;

  const tokenList = tokens.map((t) => t.token);

  try {
    // Data-only message so the Android app receives it even when the app is
    // closed (as long as the phone has internet). Our native service then
    // shows the notification itself and confirms delivery to the server.
    // When the phone has no internet, FCM keeps the message queued, so the
    // sender still sees only "Sent" until it reaches the device.
    const result = await getMessaging().sendEachForMulticast({
      tokens: tokenList,
      data: {
        title: payload.title,
        body: payload.body,
        url: payload.url || "/",
        tag: payload.tag || "",
        messageId: payload.messageId || "",
        senderId: payload.senderId || "",
        type: payload.type || "",
        callId: payload.callId || "",
        callType: payload.callType || "",
        fromUserId: payload.fromUserId || "",
        fromName: payload.fromName || "",
      },
      android: {
        priority: "high",
        ttl: payload.ttlMs ?? 24 * 60 * 60 * 1000,
      },
      webpush: {
        headers: { Urgency: "high" },
        notification: {
          title: payload.title,
          body: payload.body,
          ...(payload.icon ? { icon: payload.icon } : {}),
        },
      },
    });

    if (result.failureCount > 0) {
      console.error(
        `FCM send failed for ${result.failureCount} of ${tokenList.length} device(s)`
      );
    }

    result.responses.forEach((resp, idx) => {
      if (!resp.success) {
        const code = resp.error?.code;
        console.error("FCM send failed for one token:", code);
        if (
          code === "messaging/registration-token-not-registered" ||
          code === "messaging/invalid-registration-token"
        ) {
          FcmToken.deleteOne({ token: tokenList[idx] }).catch(() => {});
        }
      }
    });
  } catch (err) {
    console.error("FCM send failed:", err);
  }
}
