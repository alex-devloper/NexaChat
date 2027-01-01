package com.nexachat.app;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;
import com.google.firebase.messaging.FirebaseMessaging;

public class MainActivity extends BridgeActivity {
    private static final int NOTIFICATION_PERMISSION_REQUEST = 101;
    private static final String PREFS = "nexachat_prefs";
    private static final String KEY_FCM_TOKEN = "fcm_token";
    private static final String KEY_PENDING_URL = "pending_url";
    private static final String KEY_PENDING_END_CALL = "pending_end_call";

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

    /** Remember the chat link from a tapped notification until the app reads it. */
    private void handleOpenIntent(Intent intent) {
        if (intent == null) return;
        String url = intent.getStringExtra("url");
        if (url != null && !url.isEmpty()) {
            getSharedPreferences(PREFS, MODE_PRIVATE)
                .edit()
                .putString(KEY_PENDING_URL, url)
                .apply();
            intent.removeExtra("url");
        }

        // "End call" from the ongoing-call notification.
        if (intent.getBooleanExtra("endCall", false)) {
            getSharedPreferences(PREFS, MODE_PRIVATE)
                .edit()
                .putLong(KEY_PENDING_END_CALL, System.currentTimeMillis())
                .apply();
            intent.removeExtra("endCall");
            dispatchWebEvent("nexa:end-call");
        }
    }

    private void dispatchOpenUrlEvent() {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().post(() ->
                    getBridge().getWebView().evaluateJavascript(
                        "window.dispatchEvent(new Event('nexa:open-url'))",
                        null
                    )
                );
            }
        } catch (Exception e) {
            // ignore
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleOpenIntent(intent);
        dispatchOpenUrlEvent();
    }

    /** Tells the web app that the app went to background or came back. */
    private void dispatchWebEvent(String eventName) {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().evaluateJavascript(
                    "window.dispatchEvent(new Event('" + eventName + "'))",
                    null
                );
            }
        } catch (Exception e) {
            // ignore
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        lockWebViewZoom();
        NexaChatApp.isForeground = true;
        // The in-app call screen takes over ringing once the app is visible.
        NotificationHelper.cancelIncomingCall(this);
        dispatchWebEvent("nexa:app-resume");
    }

    @Override
    public void onPause() {
        NexaChatApp.isForeground = false;
        NexaChatApp.activeChatUserId = "";
        // Send before the WebView pauses, so the server marks the user offline
        // right away instead of waiting for the socket to time out.
        dispatchWebEvent("nexa:app-pause");
        super.onPause();
    }

    /**
     * Keep the page at phone size. The system font size and pinch gestures
     * must not zoom the app UI.
     */
    private void lockWebViewZoom() {
        try {
            if (getBridge() == null) return;
            WebView webView = getBridge().getWebView();
            if (webView == null) return;
            WebSettings settings = webView.getSettings();
            settings.setTextZoom(100);
            settings.setSupportZoom(false);
            settings.setBuiltInZoomControls(false);
            settings.setDisplayZoomControls(false);
        } catch (Exception e) {
            // ignore
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        lockWebViewZoom();

        // Hardware/gesture back goes to the web app first, so it can close an
        // open chat or modal or go back a page instead of closing the app.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                try {
                    if (getBridge() != null && getBridge().getWebView() != null) {
                        getBridge().getWebView().evaluateJavascript(
                            "window.dispatchEvent(new Event('nexa:back'))",
                            null
                        );
                        return;
                    }
                } catch (Exception e) {
                    // fall back to minimizing below
                }
                moveTaskToBack(true);
            }
        });

        handleOpenIntent(getIntent());
        refreshFcmToken();

        // Let the web app read the latest FCM token, open notification settings
        // and open the chat when the user taps a notification.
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
                public void setActiveChat(String userId) {
                    NexaChatApp.activeChatUserId = userId != null ? userId : "";
                }
                @JavascriptInterface
                public void refreshFcmToken() {
                    MainActivity.this.refreshFcmToken();
                }
                @JavascriptInterface
                public void minimizeApp() {
                    runOnUiThread(() -> moveTaskToBack(true));
                }
                @JavascriptInterface
                public void setSpeakerphoneOn(final boolean on) {
                    runOnUiThread(() -> {
                        try {
                            AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
                            if (am == null) return;
                            am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                                if (on) {
                                    for (AudioDeviceInfo device : am.getAvailableCommunicationDevices()) {
                                        if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                                            am.setCommunicationDevice(device);
                                            break;
                                        }
                                    }
                                } else {
                                    am.clearCommunicationDevice();
                                }
                            } else {
                                am.setSpeakerphoneOn(on);
                            }
                        } catch (Exception e) {
                            // ignore
                        }
                    });
                }
                @JavascriptInterface
                public void resetCallAudio() {
                    runOnUiThread(() -> {
                        try {
                            AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
                            if (am == null) return;
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                                am.clearCommunicationDevice();
                            } else {
                                am.setSpeakerphoneOn(false);
                            }
                            am.setMode(AudioManager.MODE_NORMAL);
                        } catch (Exception e) {
                            // ignore
                        }
                    });
                }
                @JavascriptInterface
                public void startCallService(final String peerName, final boolean video) {
                    runOnUiThread(() -> {
                        try {
                            Intent intent = new Intent(MainActivity.this, CallForegroundService.class);
                            intent.setAction(CallForegroundService.ACTION_START);
                            intent.putExtra(CallForegroundService.EXTRA_PEER, peerName != null ? peerName : "");
                            intent.putExtra(CallForegroundService.EXTRA_VIDEO, video);
                            ContextCompat.startForegroundService(MainActivity.this, intent);
                        } catch (Exception e) {
                            // ignore
                        }
                    });
                }
                @JavascriptInterface
                public void stopCallService() {
                    runOnUiThread(() -> {
                        try {
                            Intent intent = new Intent(MainActivity.this, CallForegroundService.class);
                            intent.setAction(CallForegroundService.ACTION_STOP);
                            MainActivity.this.startService(intent);
                        } catch (Exception e) {
                            // ignore
                        }
                    });
                }
                @JavascriptInterface
                public void cancelIncomingCall() {
                    runOnUiThread(() -> {
                        try {
                            NotificationHelper.cancelIncomingCall(MainActivity.this);
                        } catch (Exception e) {
                            // ignore
                        }
                    });
                }
                @JavascriptInterface
                public boolean consumePendingEndCall() {
                    SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
                    long when = prefs.getLong(KEY_PENDING_END_CALL, 0L);
                    if (when <= 0L) return false;
                    prefs.edit().remove(KEY_PENDING_END_CALL).apply();
                    // Ignore a stale request from an old notification.
                    return System.currentTimeMillis() - when < 15000L;
                }
                @JavascriptInterface
                public String consumePendingUrl() {
                    SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
                    String url = prefs.getString(KEY_PENDING_URL, "");
                    if (url != null && !url.isEmpty()) {
                        prefs.edit().remove(KEY_PENDING_URL).apply();
                    }
                    return url != null ? url : "";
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
