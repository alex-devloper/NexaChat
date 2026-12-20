import { api } from "./api";
import {
  disableNativePush,
  initNativePush,
  isNativeApp,
  openNotificationSettings,
} from "./nativePush";

export type NotificationResult = {
  ok: boolean;
  message: string;
  push: boolean;
  /** true when the device allows OS-level notifications */
  os: boolean;
};

const ALERTS_KEY = "nexachat_alerts";
const FCM_TOKEN_KEY = "nexachat_fcm_token";

export function pushSupported(): boolean {
  return typeof window !== "undefined";
}

/** True when the browser already allowed OS-level notifications. */
export function notificationsAllowed(): boolean {
  return (
    typeof Notification !== "undefined" && Notification.permission === "granted"
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);

  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }

  return output;
}

async function ensureServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;

  try {
    const existing = await navigator.serviceWorker.getRegistration("/");
    if (!existing) {
      await navigator.serviceWorker.register("/sw.js");
    }
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

export async function pushAlreadyEnabled(): Promise<boolean> {
  if (isNativeApp()) {
    // The user may have turned background alerts off inside the app.
    if (localStorage.getItem(ALERTS_KEY) === "0") return false;

    try {
      const native = (window as any).NexaChatNative;
      if (native && typeof native.areNotificationsEnabled === "function") {
        const allowed = !!native.areNotificationsEnabled();
        if (allowed && !localStorage.getItem(FCM_TOKEN_KEY)) {
          // Permission is on but the token is not saved yet: register now.
          void initNativePush();
        }
        return allowed;
      }
    } catch {
      // ignore
    }
    return !!localStorage.getItem(FCM_TOKEN_KEY);
  }
  return localStorage.getItem(ALERTS_KEY) === "1";
}

/**
 * Alerts on. On the native APK this registers the device for background push
 * (system banner + tone even when the app is closed or in the background).
 * In a browser this asks for permission and subscribes to web push.
 */
export async function enablePush(): Promise<NotificationResult> {
  if (isNativeApp()) {
    const granted = await initNativePush();
    if (!granted) {
      // Permission is off or was denied before, so open the phone settings page.
      openNotificationSettings();
      return {
        ok: false,
        message: "Notifications are off. Turn them on for NexaChat in phone settings.",
        push: false,
        os: false,
      };
    }
    localStorage.setItem(ALERTS_KEY, "1");
    return {
      ok: true,
      message: "Background notifications turned on",
      push: true,
      os: true,
    };
  }

  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    return {
      ok: false,
      message: "This browser does not support notifications",
      push: false,
      os: false,
    };
  }

  const permission =
    Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();

  if (permission !== "granted") {
    return {
      ok: false,
      message: "Notifications are blocked. Allow them in your browser settings.",
      push: false,
      os: false,
    };
  }

  try {
    const keyRes = await api.get("/api/push/public-key");
    const publicKey = String(keyRes.data?.publicKey || "");

    if (!keyRes.data?.enabled || !publicKey) {
      return {
        ok: false,
        message: "Background notifications are not configured on the server",
        push: false,
        os: false,
      };
    }

    const reg = await ensureServiceWorker();
    if (!reg) {
      return {
        ok: false,
        message: "Could not start browser notifications",
        push: false,
        os: false,
      };
    }

    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });
    }

    const json = subscription.toJSON();
    await api.post("/api/push/subscribe", {
      endpoint: json.endpoint,
      keys: json.keys,
    });

    localStorage.setItem(ALERTS_KEY, "1");
    return {
      ok: true,
      message: "Alerts turned on",
      push: true,
      os: true,
    };
  } catch {
    return {
      ok: false,
      message: "Could not turn on notifications. Please try again.",
      push: false,
      os: false,
    };
  }
}

export async function disablePush(): Promise<void> {
  if (isNativeApp()) {
    await disableNativePush();
    localStorage.setItem(ALERTS_KEY, "0");
    return;
  }

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const subscription = await reg?.pushManager.getSubscription();

      if (subscription) {
        await api
          .post("/api/push/unsubscribe", { endpoint: subscription.endpoint })
          .catch(() => {});
        await subscription.unsubscribe().catch(() => {});
      }
    }
  } catch {
    // ignore
  }

  localStorage.removeItem(ALERTS_KEY);
}
