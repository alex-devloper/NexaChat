export type NotificationResult = {
  ok: boolean;
  message: string;
  push: boolean;
  /** true when the browser allows OS-level notifications */
  os: boolean;
};

const ALERTS_KEY = "nexachat_alerts";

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
  return localStorage.getItem(ALERTS_KEY) === "1";
}

/** In-app alerts only: shown as a banner while NexaChat is open. */
export async function enablePush(): Promise<NotificationResult> {
  localStorage.setItem(ALERTS_KEY, "1");
  return {
    ok: true,
    message: "Alerts turned on",
    push: true,
    os: false,
  };
}

export async function disablePush(): Promise<void> {
  localStorage.removeItem(ALERTS_KEY);
}
