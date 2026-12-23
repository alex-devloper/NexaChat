package com.nexachat.app;

import android.app.Notification;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import androidx.annotation.Nullable;
import androidx.core.app.ServiceCompat;

/**
 * Keeps an active call running while the user minimizes the app.
 * Shows a silent ongoing notification with a way back and an "End call" action.
 */
public class CallForegroundService extends Service {

    public static final String ACTION_START = "com.nexachat.app.action.START_CALL";
    public static final String ACTION_STOP = "com.nexachat.app.action.STOP_CALL";
    public static final String EXTRA_PEER = "peerName";
    public static final String EXTRA_VIDEO = "video";

    private static final int NOTIFICATION_ID = 1003;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_NOT_STICKY;

        if (ACTION_STOP.equals(intent.getAction())) {
            try {
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
            } catch (Exception e) {
                stopForeground(true);
            }
            stopSelf();
            return START_NOT_STICKY;
        }

        String peer = intent.getStringExtra(EXTRA_PEER);
        boolean video = intent.getBooleanExtra(EXTRA_VIDEO, false);
        Notification notification = NotificationHelper.buildOngoingCall(this, peer);

        int type = 0;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            if (video) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
        }

        try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type);
        } catch (Exception e) {
            // Camera permission may be missing for an audio call or the camera
            // type may be refused; microphone foreground is enough to survive.
            try {
                int micOnly = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                    : 0;
                ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, micOnly);
            } catch (Exception ignored) {
                // ignore
            }
        }

        return START_NOT_STICKY;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
