package com.nexachat.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.util.Log;
import androidx.core.app.RemoteInput;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Sends a quick reply typed in a message notification (app closed/background). */
public class MessageReplyReceiver extends BroadcastReceiver {

    public static final String ACTION_REPLY = "com.nexachat.app.action.QUICK_REPLY";
    public static final String KEY_REPLY_TEXT = "nexa_reply_text";
    private static final String TAG = "NexaChatReply";
    private static final String PREFS = "nexachat_prefs";
    private static final String KEY_FCM_TOKEN = "fcm_token";
    private static final String REPLY_URL =
        "https://nexachat-lgfm.onrender.com/api/push/reply";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (!ACTION_REPLY.equals(intent.getAction())) return;

        Bundle results = RemoteInput.getResultsFromIntent(intent);
        CharSequence typed = results != null
            ? results.getCharSequence(KEY_REPLY_TEXT)
            : null;
        final String message = typed != null ? typed.toString().trim() : "";
        final String senderId = intent.getStringExtra("senderId");
        final String tag = intent.getStringExtra("tag");

        if (message.isEmpty() || senderId == null || senderId.isEmpty()) return;

        final String token = context
            .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_FCM_TOKEN, "");
        if (token == null || token.isEmpty()) return;

        final Context appContext = context.getApplicationContext();
        final PendingResult pending = goAsync();

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(REPLY_URL);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(10000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");

                String body = "{\"token\":\"" + jsonEscape(token) +
                    "\",\"toUserId\":\"" + jsonEscape(senderId) +
                    "\",\"message\":\"" + jsonEscape(message) + "\"}";

                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body.getBytes(StandardCharsets.UTF_8));
                }

                int code = conn.getResponseCode();
                if (code >= 200 && code < 300) {
                    NotificationHelper.cancelMessage(appContext, tag);
                } else {
                    Log.w(TAG, "Quick reply rejected: HTTP " + code);
                }
            } catch (Exception e) {
                Log.w(TAG, "Quick reply failed", e);
            } finally {
                if (conn != null) conn.disconnect();
                try {
                    pending.finish();
                } catch (Exception ignored) {
                    // ignore
                }
            }
        }).start();
    }

    private static String jsonEscape(String value) {
        if (value == null) return "";
        StringBuilder out = new StringBuilder(value.length() + 16);
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '\\':
                    out.append("\\\\");
                    break;
                case '"':
                    out.append("\\\"");
                    break;
                case '\n':
                    out.append("\\n");
                    break;
                case '\r':
                    out.append("\\r");
                    break;
                case '\t':
                    out.append("\\t");
                    break;
                default:
                    if (c < 0x20) {
                        out.append(String.format("\\u%04x", (int) c));
                    } else {
                        out.append(c);
                    }
            }
        }
        return out.toString();
    }
}
