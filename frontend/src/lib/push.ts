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

export async function pushAlreadyEnabled(): Promise<boolean> {
  if (isNativeApp()) {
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

  localStorage.setItem(ALERTS_KEY, "1");
  return {
    ok: true,
    message: "Alerts turned on",
    push: true,
    os: false,
  };
}

export async function disablePush(): Promise<void> {
  if (isNativeApp()) {
    await disableNativePush();
  }
  localStorage.removeItem(ALERTS_KEY);
}
