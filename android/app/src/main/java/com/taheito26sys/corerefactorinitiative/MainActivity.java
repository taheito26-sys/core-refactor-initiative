package com.taheito26sys.corerefactorinitiative;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before super.onCreate(): that call
        // builds the Capacitor bridge, and a plugin added afterwards is never
        // loaded (which left the in-app updater silently dead in 1.5 to 1.8).
        registerPlugin(PrivacyShieldPlugin.class);
        registerPlugin(SmsBalancePlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        createP2PAlarmChannel();
        // Screenshots are allowed across the app. FLAG_SECURE used to block
        // them (and screen recording) globally; chat rooms that opt into
        // screenshot protection still get the in-app detection overlay.
    }

    /**
     * Android 8+ takes the sound from the channel, not from the FCM payload.
     * Create the channel before the first token is registered so a killed app
     * still gets the loud bundled alarm. Keep the id and sound in sync with
     * ensureNativeP2PAlarmChannel() and supabase/functions/push-send.
     */
    private void createP2PAlarmChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;

        NotificationChannel channel = new NotificationChannel(
            "p2p_alerts_v1",
            "P2P order alerts",
            NotificationManager.IMPORTANCE_MAX
        );
        channel.setDescription("Loud alarm for open Binance P2P orders");
        AudioAttributes audio = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        channel.setSound(
            Uri.parse("android.resource://" + getPackageName() + "/raw/p2p_alarm"),
            audio
        );
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 500, 200, 500, 200, 500, 200, 1000 });
        channel.enableLights(true);
        channel.setShowBadge(true);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
    }
}
