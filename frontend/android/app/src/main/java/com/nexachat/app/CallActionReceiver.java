package com.nexachat.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Handles "Decline" on the incoming call notification (app closed/background). */
public class CallActionReceiver extends BroadcastReceiver {

    public static final String ACTION_DECLINE = "com.nexachat.app.action.DECLINE_CALL";
    private static final String TAG = "NexaChatCall";
    private static final String PREFS = "nexachat_prefs";
    private static final String KEY_FCM_TOKEN = "fcm_token";
    private static final String DECLINE_URL =
        "https://nexachat-lgfm.onrender.com/api/push/call-decline";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (!ACTION_DECLINE.equals(intent.getAction())) return;

        NotificationHelper.cancelIncomingCall(context);

        final String callId = intent.getStringExtra("callId");
        if (callId == null || callId.isEmpty()) return;

        final String token = context
            .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_FCM_TOKEN, "");
        if (token == null || token.isEmpty()) return;

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(DECLINE_URL);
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
                Log.w(TAG, "Call decline failed", e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }
}
