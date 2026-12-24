package com.nexachat.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;

public final class NotificationHelper {

    /** Fresh ID so an old muted/blocked channel can never hide message cards. */
    public static final String CHANNEL_ID = "nexachat_messages_v3";
    public static final String CHANNEL_NAME = "Messages";
    private static final String OLD_CHANNEL_ID = "nexachat_messages_high_v2";
    private static final int NOTIFICATION_ID = 1001;

    /** Loud, ringing channel for incoming calls when the app is closed. */
    public static final String CALL_CHANNEL_ID = "nexachat_calls_v1";
    public static final String CALL_CHANNEL_NAME = "Incoming calls";
    private static final String CALL_NOTIFICATION_TAG = "nexachat_call";
    private static final int INCOMING_CALL_ID = 1002;

    /** Silent channel for the ongoing-call foreground service notification. */
    public static final String ONGOING_CHANNEL_ID = "nexachat_ongoing_call_v1";
    public static final String ONGOING_CHANNEL_NAME = "Ongoing call";

    private NotificationHelper() {}

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;

        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;

        // Remove the old channel so the phone's settings page shows one
        // message channel, and old muted settings cannot hide new messages.
        if (manager.getNotificationChannel(OLD_CHANNEL_ID) != null) {
            manager.deleteNotificationChannel(OLD_CHANNEL_ID);
        }

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("New message alerts and replies");
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 250, 250, 250 });
        channel.enableLights(true);
        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        channel.setSound(Settings.System.DEFAULT_NOTIFICATION_URI, audioAttributes);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setShowBadge(true);

        manager.createNotificationChannel(channel);
    }

    /** Ringing channel: full-screen incoming call, like a normal phone call. */
    public static void ensureCallChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;

        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;

        NotificationChannel channel = new NotificationChannel(
            CALL_CHANNEL_ID,
            CALL_CHANNEL_NAME,
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Incoming voice and video calls");
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 1000, 1000, 1000, 1000, 1000 });
        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        channel.setSound(Settings.System.DEFAULT_RINGTONE_URI, audioAttributes);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setShowBadge(true);

        manager.createNotificationChannel(channel);
    }

    /** Silent channel for the ongoing-call notification (no sound, no vibration). */
    public static void ensureOngoingChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;

        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;

        NotificationChannel channel = new NotificationChannel(
            ONGOING_CHANNEL_ID,
            ONGOING_CHANNEL_NAME,
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Shown while a call is running in the background");
        channel.enableVibration(false);
        channel.setSound(null, null);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setShowBadge(false);

        manager.createNotificationChannel(channel);
    }

    public static void showNotification(
        Context context,
        String title,
        String body,
        String tag,
        String url,
        String messageId,
        String senderId,
        boolean silent
    ) {
        ensureChannel(context);

        String notifyTag = (tag != null && !tag.isEmpty()) ? tag : "nexachat";

        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        intent.putExtra("url", url != null && !url.isEmpty() ? url : "/");
        if (tag != null) intent.putExtra("tag", tag);
        if (messageId != null) intent.putExtra("google.message_id", messageId);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(
            context,
            notifyTag.hashCode(),
            intent,
            flags
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setTicker(body)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setWhen(System.currentTimeMillis())
            .setShowWhen(true)
            .setDefaults(NotificationCompat.DEFAULT_ALL);

        // App open on another screen: show the card in the shade without a
        // second tone, because the in-app banner already plays its beep.
        if (silent) builder.setSilent(true);

        // Direct reply from the notification card, even with the app closed.
        if (senderId != null && !senderId.isEmpty()) {
            builder.addAction(buildReplyAction(context, title, notifyTag, senderId));
        }

        try {
            NotificationManagerCompat.from(context).notify(
                notifyTag,
                NOTIFICATION_ID,
                builder.build()
            );
        } catch (SecurityException e) {
            // Notification permission missing: nothing to show.
        }
    }

    /** "Reply" action with a text field inside the notification. */
    private static NotificationCompat.Action buildReplyAction(
        Context context,
        String title,
        String notifyTag,
        String senderId
    ) {
        Intent replyIntent = new Intent(context, MessageReplyReceiver.class);
        replyIntent.setAction(MessageReplyReceiver.ACTION_REPLY);
        replyIntent.putExtra("senderId", senderId);
        replyIntent.putExtra("tag", notifyTag);

        int replyFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            // RemoteInput needs a mutable PendingIntent to attach the typed text.
            replyFlags |= PendingIntent.FLAG_MUTABLE;
        }
        PendingIntent replyPendingIntent = PendingIntent.getBroadcast(
            context,
            ("reply-" + notifyTag).hashCode(),
            replyIntent,
            replyFlags
        );

        String label =
            title != null && !title.isEmpty() ? "Reply to " + title : "Reply";
        RemoteInput remoteInput = new RemoteInput.Builder(
            MessageReplyReceiver.KEY_REPLY_TEXT
        )
            .setLabel(label)
            .build();

        return new NotificationCompat.Action.Builder(
            R.drawable.ic_stat_notify,
            "Reply",
            replyPendingIntent
        )
            .addRemoteInput(remoteInput)
            .setAllowGeneratedReplies(true)
            .build();
    }

    /** Removes a message notification once its quick reply was sent. */
    public static void cancelMessage(Context context, String tag) {
        try {
            String notifyTag = (tag != null && !tag.isEmpty()) ? tag : "nexachat";
            NotificationManagerCompat.from(context).cancel(notifyTag, NOTIFICATION_ID);
        } catch (Exception e) {
            // ignore
        }
    }

    /**
     * Incoming call while the app is closed or in the background: the phone
     * rings, shows over the lock screen and offers Decline.
     */
    public static void showIncomingCall(
        Context context,
        String callerName,
        String callType,
        String url,
        String callId
    ) {
        ensureCallChannel(context);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }

        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        intent.putExtra("url", url != null && !url.isEmpty() ? url : "/chat");
        intent.putExtra("incomingCall", true);
        if (callId != null) intent.putExtra("callId", callId);

        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            (int) (System.currentTimeMillis() & 0x7fffffff),
            intent,
            flags
        );
        PendingIntent fullScreenIntent = PendingIntent.getActivity(
            context,
            (int) (System.currentTimeMillis() & 0x7fffffff) + 1,
            intent,
            flags
        );

        Intent declineIntent = new Intent(context, CallActionReceiver.class);
        declineIntent.setAction(CallActionReceiver.ACTION_DECLINE);
        if (callId != null) declineIntent.putExtra("callId", callId);
        PendingIntent declinePendingIntent = PendingIntent.getBroadcast(
            context,
            (int) (System.currentTimeMillis() & 0x7fffffff) + 2,
            declineIntent,
            flags
        );

        String safeType = "video".equals(callType) ? "video" : "audio";
        String name = callerName != null && !callerName.isEmpty() ? callerName : "Someone";
        String title = name + " is calling";
        String body = "Incoming " + safeType + " call";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(
            context,
            CALL_CHANNEL_ID
        )
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setAutoCancel(true)
            .setTimeoutAfter(45000)
            .setContentIntent(contentIntent)
            .setFullScreenIntent(fullScreenIntent, true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setWhen(System.currentTimeMillis())
            .setShowWhen(true)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .addAction(0, "Decline", declinePendingIntent);

        try {
            NotificationManagerCompat.from(context).notify(
                CALL_NOTIFICATION_TAG,
                INCOMING_CALL_ID,
                builder.build()
            );
        } catch (SecurityException e) {
            // Notification permission missing: fall back to the in-app ring.
        }
    }

    public static void cancelIncomingCall(Context context) {
        try {
            NotificationManagerCompat.from(context).cancel(
                CALL_NOTIFICATION_TAG,
                INCOMING_CALL_ID
            );
        } catch (Exception e) {
            // ignore
        }
    }

    /** Silent ongoing-call notification that keeps the call alive in background. */
    public static Notification buildOngoingCall(Context context, String peerName) {
        ensureOngoingChannel(context);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        PendingIntent openPendingIntent = PendingIntent.getActivity(
            context,
            6001,
            openIntent,
            flags
        );

        Intent endIntent = new Intent(context, MainActivity.class);
        endIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        endIntent.putExtra("endCall", true);
        PendingIntent endPendingIntent = PendingIntent.getActivity(
            context,
            6002,
            endIntent,
            flags
        );

        String name = peerName != null ? peerName.trim() : "";
        String title = name.isEmpty() ? "Ongoing call" : "Call with " + name;

        return new NotificationCompat.Builder(context, ONGOING_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setContentTitle(title)
            .setContentText("Tap to return to the call")
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openPendingIntent)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(0, "End call", endPendingIntent)
            .build();
    }
}
