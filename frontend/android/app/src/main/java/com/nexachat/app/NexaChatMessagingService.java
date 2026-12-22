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

            // WhatsApp-style: when the app is open on screen, the in-app banner
            // already alerts the user, so do not show a second system banner.
            if (!NexaChatApp.isForeground && (title != null || body != null)) {
                NotificationHelper.showNotification(
                    this,
                    title != null && !title.isEmpty() ? title : "NexaChat",
                    body != null && !body.isEmpty() ? body : "New message",
                    data.get("tag"),
                    data.get("url"),
                    remoteMessage.getMessageId()
                );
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
