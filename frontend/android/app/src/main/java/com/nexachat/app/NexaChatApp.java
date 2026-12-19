package com.nexachat.app;

import android.app.Application;

public class NexaChatApp extends Application {

    @Override
    public void onCreate() {
        super.onCreate();
        // Create the high-importance channel as soon as the process starts,
        // so background/closed-app notifications always find it.
        NotificationHelper.ensureChannel(this);
    }
}
