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

/** Read the real OS notification permission from the native side. */
function readNativePermission(): boolean | null {
  try {
    const native = (window as any).NexaChatNative;
    if (native && typeof native.areNotificationsEnabled === "function") {
      return !!native.areNotificationsEnabled();
    }
  } catch {
    // ignore
  }
  return null;
}

export async function syncNativeToken(): Promise<void> {
  // The user turned background alerts off inside the app: stay unsubscribed.
  if (localStorage.getItem("nexachat_alerts") === "0") return;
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

  let granted = false;

  try {
    // Listeners must exist before register(), otherwise the token event can be missed.
    await attachListeners();

    try {
      const perm = await PushNotifications.requestPermissions();
      granted = perm.receive === "granted";
    } catch (err) {
      console.error("Push permission request failed:", err);
    }

    // Trust the phone's real notification setting when the plugin says no.
    const nativeAllowed = readNativePermission();
    if (nativeAllowed === true) granted = true;

    // Register the token even when notifications are turned off, so delivery
    // receipts (Sent -> Delivered) still work while the app is closed.
    // Always ask Firebase for the current token. Old tokens can become invalid
    // after a reinstall or a long time offline.
    try {
      await PushNotifications.register();
    } catch (err) {
      console.error("Push register failed:", err);
    }

    // Read the token from the native side or from the plugin event. The native
    // side works even when the plugin event was missed while the app was closed.
    let freshToken = "";
    for (let i = 0; i < 12; i++) {
      freshToken = readNativeToken();
      if (freshToken) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!freshToken) {
      freshToken = localStorage.getItem(TOKEN_KEY) || "";
    }
    if (freshToken) {
      localStorage.setItem(TOKEN_KEY, freshToken);
    }

    await syncNativeToken();
  } catch (err) {
    console.error("Native push init failed:", err);
    return false;
  }
  return granted;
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
