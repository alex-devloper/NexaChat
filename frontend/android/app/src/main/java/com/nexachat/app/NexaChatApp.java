package com.nexachat.app;

import android.app.Application;

public class NexaChatApp extends Application {

    /** True while the chat app is open on the screen. */
    public static volatile boolean isForeground = false;

    /** User id of the chat that is open on screen right now, or empty. */
    public static volatile String activeChatUserId = "";

    @Override
    public void onCreate() {
        super.onCreate();
        // Create the high-importance channels as soon as the process starts,
        // so background/closed-app notifications always find them.
        NotificationHelper.ensureChannel(this);
        NotificationHelper.ensureCallChannel(this);
        NotificationHelper.ensureOngoingChannel(this);
    }
}
