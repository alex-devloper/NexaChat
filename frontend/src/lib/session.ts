import { API_URL } from "./api";

/**
 * Logging out must never leave one account's data behind for the next user on
 * the same browser: tokens, unread badges and per-chat preferences all go.
 */
export function clearSession(): void {
  // Stop notifications for this account on this device.
  try {
    const fcmToken = localStorage.getItem("nexachat_fcm_token");
    if (fcmToken) {
      void fetch(`${API_URL}/api/push/fcm-unsubscribe`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: fcmToken }),
      }).catch(() => {});
    }

    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker
        .getRegistration("/")
        .then(async (reg) => {
          const subscription = await reg?.pushManager.getSubscription();
          if (!subscription) return;
          await fetch(`${API_URL}/api/push/unsubscribe`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: subscription.endpoint }),
          }).catch(() => {});
          await subscription.unsubscribe().catch(() => {});
        })
        .catch(() => {});
    }
  } catch {
    // Notifications are best-effort on logout.
  }

  localStorage.removeItem("user");
  localStorage.removeItem("unread_counts");
  localStorage.removeItem("nexachat_chat_prefs");
  localStorage.removeItem("nexachat_fcm_token");

  // Clear the HttpOnly session cookie on the backend (best effort).
  void fetch(`${API_URL}/api/auth/logout`, {
    method: "POST",
    credentials: "include",
  }).catch(() => {});

  // Tell the shared socket to drop its authenticated connection.
  window.dispatchEvent(new Event("nexa:auth"));
}

/** Clears everything and sends the user back to the login screen. */
export function logoutAndRedirect(): void {
  clearSession();
  window.location.href = "/login";
}
