package com.nexachat.app;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;
import com.google.firebase.messaging.FirebaseMessaging;

public class MainActivity extends BridgeActivity {
    private static final int NOTIFICATION_PERMISSION_REQUEST = 101;
    private static final String PREFS = "nexachat_prefs";
    private static final String KEY_FCM_TOKEN = "fcm_token";

    private void refreshFcmToken() {
        try {
            FirebaseMessaging.getInstance()
                .getToken()
                .addOnSuccessListener(token -> {
                    if (token != null && !token.isEmpty()) {
                        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
                        prefs.edit().putString(KEY_FCM_TOKEN, token).apply();
                    }
                });
        } catch (Exception e) {
            // ignore
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        refreshFcmToken();

        // Let the web app read the latest FCM token and open notification settings.
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void openNotificationSettings() {
                    runOnUiThread(() -> {
                        try {
                            Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                            intent.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                            startActivity(intent);
                        } catch (Exception e) {
                            Intent fallback = new Intent(
                                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.parse("package:" + getPackageName())
                            );
                            startActivity(fallback);
                        }
                    });
                }
                @JavascriptInterface
                public boolean areNotificationsEnabled() {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        return ContextCompat.checkSelfPermission(
                            MainActivity.this,
                            Manifest.permission.POST_NOTIFICATIONS
                        ) == PackageManager.PERMISSION_GRANTED;
                    }
                    return NotificationManagerCompat.from(MainActivity.this).areNotificationsEnabled();
                }
                @JavascriptInterface
                public String getFcmToken() {
                    return getSharedPreferences(PREFS, MODE_PRIVATE)
                        .getString(KEY_FCM_TOKEN, "");
                }

                @JavascriptInterface
                public void refreshFcmToken() {
                    MainActivity.this.refreshFcmToken();
                }
            }, "NexaChatNative");
        }

        // Ask for notification permission on Android 13 and newer.
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            ActivityCompat.requestPermissions(
                this,
                new String[] { Manifest.permission.POST_NOTIFICATIONS },
                NOTIFICATION_PERMISSION_REQUEST
            );
        }
    }
}
