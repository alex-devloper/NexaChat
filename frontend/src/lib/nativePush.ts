import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { api } from "./api";

let initialized = false;

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function initNativePush(): Promise<boolean> {
  if (!isNativeApp()) return false;
  if (initialized) return true;

  try {
    const perm = await PushNotifications.requestPermissions();
    if (perm.receive !== "granted") return false;

    await PushNotifications.register();

    PushNotifications.addListener("registration", async (token) => {
      try {
        localStorage.setItem("nexachat_fcm_token", token.value);
        await api.post("/api/push/fcm-subscribe", { token: token.value });
      } catch {
        // ignore
      }
    });

    PushNotifications.addListener("registrationError", (err) => {
      console.error("Native push registration error:", err);
    });

    PushNotifications.addListener("pushNotificationReceived", (notification) => {
      // In-app handling is done by the socket; nothing extra needed.
      console.log("Push received:", notification);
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
  } catch (err) {
    console.error("Native push init failed:", err);
    return false;
  }
  return true;
}
