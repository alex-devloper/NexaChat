package com.nexachat.app;

import android.content.SharedPreferences;
import android.util.Log;
import androidx.annotation.NonNull;
import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public class NexaChatMessagingService extends FirebaseMessagingService {

    private static final String TAG = "NexaChatFCM";
    private static final String PREFS = "nexachat_prefs";
    private static final String KEY_FCM_TOKEN = "fcm_token";

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);

        try {
            Map<String, String> data = remoteMessage.getData();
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
