import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { api } from "./api";

const TOKEN_KEY = "nexachat_fcm_token";

let listenersAttached = false;

function readNativeToken(): string {
  try {
    const native = (window as any).NexaChatNative;
    if (native && typeof native.getFcmToken === "function") {
      return String(native.getFcmToken() || "");
    }
  } catch {
    // ignore
  }
  return "";
}

export function isNativeApp(): boolean {
  try {
    if (Capacitor.isNativePlatform()) return true;
  } catch {
    // fall through
  }
  if (typeof window === "undefined") return false;
  const win = window as any;
  if (win.androidBridge) return true;
  if (typeof navigator !== "undefined" && /; wv\)/.test(navigator.userAgent)) {
    return true;
  }
  return false;
}

export async function syncNativeToken(): Promise<void> {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return;
  try {
    await api.post("/api/push/fcm-subscribe", { token });
  } catch {
    // ignore
  }
}

async function attachListeners(): Promise<void> {
  if (listenersAttached) return;
  listenersAttached = true;

  PushNotifications.addListener("registration", async (token) => {
    try {
      localStorage.setItem(TOKEN_KEY, token.value);
    } catch {
      // ignore
    }
    await syncNativeToken();
  });

  PushNotifications.addListener("registrationError", (err) => {
    console.error("Native push registration error:", err);
  });

  PushNotifications.addListener("pushNotificationReceived", () => {
    // In-app handling is done by the socket; nothing extra needed.
  });

  PushNotifications.addListener(
    "pushNotificationActionPerformed",
    (action) => {
      const url = (action.notification.data as any)?.url;
      if (url && typeof window !== "undefined") {
        window.location.href = url;
      }
    }
  );
}

export async function initNativePush(): Promise<boolean> {
  if (!isNativeApp()) return false;

  try {
    // Listeners must exist before register(), otherwise the token event can be missed.
    await attachListeners();

    const perm = await PushNotifications.requestPermissions();
    if (perm.receive !== "granted") return false;

    // Always ask Firebase for the current token. Old tokens can become invalid
    // after a reinstall or a long time offline.
    await PushNotifications.register();

    // Also read the token saved by the native side; this works even when the
    // plugin token event was missed while the app was closed.
    for (let i = 0; i < 12; i++) {
      const nativeToken = readNativeToken();
      if (nativeToken) {
        localStorage.setItem(TOKEN_KEY, nativeToken);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    await syncNativeToken();
  } catch (err) {
    console.error("Native push init failed:", err);
    return false;
  }
  return true;
}

/** Open the phone's notification settings page for this app. */
export function refreshNativeToken(): void {
  try {
    const native = (window as any).NexaChatNative;
    if (native && typeof native.refreshFcmToken === "function") {
      native.refreshFcmToken();
    }
  } catch {
    // ignore
  }
}

export function openNotificationSettings(): void {
  try {
    const native = (window as any).NexaChatNative;
    if (native && typeof native.openNotificationSettings === "function") {
      native.openNotificationSettings();
    }
  } catch {
    // ignore
  }
}

export async function disableNativePush(): Promise<void> {
  if (!isNativeApp()) return;

  try {
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) {
      await api.post("/api/push/fcm-unsubscribe", { token });
    }
  } catch {
    // ignore
  }

  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}
