package com.nexachat.app;

import android.content.SharedPreferences;
import android.util.Log;
import androidx.annotation.NonNull;
import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;

public class NexaChatMessagingService extends FirebaseMessagingService {

    private static final String TAG = "NexaChatFCM";
    private static final String PREFS = "nexachat_prefs";
    private static final String KEY_FCM_TOKEN = "fcm_token";
    private static final String DELIVERED_URL =
        "https://nexachat-lgfm.onrender.com/api/push/fcm-delivered";
    private static final String RINGING_URL =
        "https://nexachat-lgfm.onrender.com/api/push/call-ringing";

    /** Tells the caller that this phone received the call push and is ringing. */
    private void confirmCallRinging(final String callId) {
        if (callId == null || callId.isEmpty()) return;

        final String token = getSharedPreferences(PREFS, MODE_PRIVATE)
            .getString(KEY_FCM_TOKEN, "");
        if (token == null || token.isEmpty()) return;

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(RINGING_URL);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(10000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");

                String safeToken = token.replace("\\", "").replace("\"", "");
                String safeId = callId.replace("\\", "").replace("\"", "");
                String body = "{\"token\":\"" + safeToken +
                    "\",\"callId\":\"" + safeId + "\"}";

                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body.getBytes(StandardCharsets.UTF_8));
                }
                conn.getResponseCode();
            } catch (Exception e) {
                Log.w(TAG, "Call ringing ack failed", e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    /** Confirms to the server that this message reached the phone. */
    private void confirmDelivery(Map<String, String> data) {
        final String messageId = data != null ? data.get("messageId") : null;
        if (messageId == null || messageId.isEmpty()) return;

        final String token = getSharedPreferences(PREFS, MODE_PRIVATE)
            .getString(KEY_FCM_TOKEN, "");
        if (token == null || token.isEmpty()) return;

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(DELIVERED_URL);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(10000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");

                String safeToken = token.replace("\\", "").replace("\"", "");
                String safeId = messageId.replace("\\", "").replace("\"", "");
                String body = "{\"token\":\"" + safeToken +
                    "\",\"messageIds\":[\"" + safeId + "\"]}";

                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body.getBytes(StandardCharsets.UTF_8));
                }
                conn.getResponseCode();
            } catch (Exception e) {
                Log.w(TAG, "Delivery ack failed", e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);

        try {
            Map<String, String> data = remoteMessage.getData();
            confirmDelivery(data);

            RemoteMessage.Notification notification = remoteMessage.getNotification();

            String title = notification != null && notification.getTitle() != null
                ? notification.getTitle()
                : data.get("title");
            String body = notification != null && notification.getBody() != null
                ? notification.getBody()
                : data.get("body");

            boolean isCall = data != null && "call".equals(data.get("type"));

            if (isCall) {
                // Incoming call while the app is closed or in the background:
                // ring with a full-screen call notification. The open app uses
                // the in-app call screen from the socket instead.
                String callId = data.get("callId");
                if (!NexaChatApp.isForeground && callId != null && !callId.isEmpty()) {
                    String fromName = data.get("fromName");
                    if (fromName == null || fromName.isEmpty()) {
                        fromName = title != null && !title.isEmpty() ? title : "Someone";
                    }
                    NotificationHelper.showIncomingCall(
                        this,
                        fromName,
                        data.get("callType"),
                        data.get("url"),
                        callId
                    );
                    confirmCallRinging(callId);
                }
            } else if (title != null || body != null) {
                String senderId = data != null ? data.get("senderId") : null;
                if (senderId == null || senderId.isEmpty()) {
                    // Older payloads: the chat tag is "chat-<senderId>".
                    String tagValue = data != null ? data.get("tag") : null;
                    if (tagValue != null && tagValue.startsWith("chat-")) {
                        senderId = tagValue.substring(5);
                    }
                }

                // Always show the message card in the notification shade, like
                // Instagram/WhatsApp. Skip it only when the user is already
                // looking at that exact chat with the app open.
                boolean viewingChat =
                    NexaChatApp.isForeground &&
                    senderId != null &&
                    !senderId.isEmpty() &&
                    senderId.equals(NexaChatApp.activeChatUserId);
                if (!viewingChat) {
                    NotificationHelper.showNotification(
                        this,
                        title != null && !title.isEmpty() ? title : "NexaChat",
                        body != null && !body.isEmpty() ? body : "New message",
                        data.get("tag"),
                        data.get("url"),
                        remoteMessage.getMessageId(),
                        senderId,
                        NexaChatApp.isForeground
                    );
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "Failed to show local notification", e);
        }

        // Keep the Capacitor JS event working for the open app.
        try {
            PushNotificationsPlugin.sendRemoteMessage(remoteMessage);
        } catch (Exception e) {
            Log.e(TAG, "Failed to forward message to app", e);
        }
    }

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            prefs.edit().putString(KEY_FCM_TOKEN, token).apply();
        } catch (Exception e) {
            Log.e(TAG, "Failed to save FCM token", e);
        }
        try {
            PushNotificationsPlugin.onNewToken(token);
        } catch (Exception e) {
            Log.e(TAG, "Failed to forward FCM token", e);
        }
    }
}
