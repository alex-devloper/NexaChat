import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import FcmToken from "../models/FcmToken";

let initialized = false;

function ensureInitialized(): boolean {
  if (initialized) return true;
  if (getApps().length > 0) {
    initialized = true;
    return true;
  }

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const path = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;

  try {
    let creds: any = null;
    if (raw) {
      creds = JSON.parse(raw);
    } else if (path) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      creds = require(path);
    }
    if (!creds) return false;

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
    // WhatsApp-style: always send a data-only message. The Android app then
    // builds the notification itself, with the right channel and sound, both in
    // the background and when the app is closed.
    const result = await getMessaging().sendEachForMulticast({
      tokens: tokenList,
      data: {
        title: payload.title,
        body: payload.body,
        url: payload.url || "/",
        tag: payload.tag || "",
      },
      android: {
        priority: "high",
        ttl: 24 * 60 * 60 * 1000,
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
