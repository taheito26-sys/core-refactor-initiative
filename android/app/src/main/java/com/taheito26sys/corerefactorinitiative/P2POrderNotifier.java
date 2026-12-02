package com.taheito26sys.corerefactorinitiative;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import java.util.HashMap;
import java.util.Map;

/**
 * Builds the loud, full-screen P2P order alert.
 *
 * The FCM message for a P2P order is data-only, so Android does not draw its
 * own notification. This class owns the notification instead: maximum
 * importance channel, alarm-stream sound, a full-screen intent, and an
 * Acknowledge action that works without opening the app.
 */
public final class P2POrderNotifier {
    public static final String CHANNEL_ID = "p2p_alerts_v2";
    private static final int NOTIFICATION_BASE_ID = 72000;

    public static final String EXTRA_TITLE = "p2p_title";
    public static final String EXTRA_BODY = "p2p_body";
    public static final String EXTRA_ALERT_ID = "p2p_alert_id";
    public static final String EXTRA_ACK_TOKEN = "p2p_ack_token";
    public static final String EXTRA_FUNCTIONS_URL = "p2p_functions_url";
    public static final String EXTRA_ORDER_NUMBER = "p2p_order_number";
    public static final String EXTRA_SIDE = "p2p_side";
    public static final String EXTRA_AMOUNT = "p2p_amount";
    public static final String EXTRA_ASSET = "p2p_asset";
    public static final String EXTRA_FIAT = "p2p_fiat";
    public static final String EXTRA_TOTAL = "p2p_total";
    public static final String EXTRA_COUNTERPARTY = "p2p_counterparty";
    public static final String EXTRA_NOTIFICATION_ID = "p2p_notification_id";

    private P2POrderNotifier() {}

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(CHANNEL_ID) != null) return;

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.p2p_alert_channel_name),
            NotificationManager.IMPORTANCE_MAX
        );
        channel.setDescription(context.getString(R.string.p2p_alert_channel_description));
        AudioAttributes audio = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        channel.setSound(
            Uri.parse("android.resource://" + context.getPackageName() + "/raw/p2p_alarm"),
            audio
        );
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 600, 250, 600, 250, 1000 });
        channel.enableLights(true);
        channel.setLightColor(Color.RED);
        channel.setShowBadge(true);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
    }

    public static void show(Context context, Map<String, String> data) {
        ensureChannel(context);
        String alertId = safe(data.get("p2p_alert_id"));
        String ackToken = safe(data.get("p2p_ack_token"));
        String title = firstNonEmpty(
            data.get("title"),
            context.getString(R.string.p2p_alert_default_title)
        );
        String body = firstNonEmpty(
            data.get("body"),
            context.getString(R.string.p2p_alert_default_body)
        );
        int notificationId = notificationId(alertId);

        Intent fullScreen = new Intent(context, P2POrderAlertActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_TITLE, title)
            .putExtra(EXTRA_BODY, body)
            .putExtra(EXTRA_ALERT_ID, alertId)
            .putExtra(EXTRA_ACK_TOKEN, ackToken)
            .putExtra(EXTRA_FUNCTIONS_URL, safe(data.get("functions_url")))
            .putExtra(EXTRA_ORDER_NUMBER, safe(data.get("order_number")))
            .putExtra(EXTRA_SIDE, safe(data.get("side")))
            .putExtra(EXTRA_AMOUNT, safe(data.get("amount")))
            .putExtra(EXTRA_ASSET, safe(data.get("asset")))
            .putExtra(EXTRA_FIAT, safe(data.get("fiat")))
            .putExtra(EXTRA_TOTAL, safe(data.get("total")))
            .putExtra(EXTRA_COUNTERPARTY, safe(data.get("counterparty")))
            .putExtra(EXTRA_NOTIFICATION_ID, notificationId);

        PendingIntent fullScreenIntent = PendingIntent.getActivity(
            context,
            notificationId,
            fullScreen,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_p2p)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setTicker(title)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setFullScreenIntent(fullScreenIntent, true)
            .setContentIntent(fullScreenIntent)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(false)
            .setWhen(System.currentTimeMillis())
            .setShowWhen(true)
            .setColor(Color.parseColor("#F59E0B"))
            .setGroup("p2p_orders")
            .setGroupSummary(false);

        if (!alertId.isEmpty() && !ackToken.isEmpty()) {
            Intent ack = new Intent(context, P2POrderAckReceiver.class)
                .setAction(P2POrderAckReceiver.ACTION_ACK)
                .putExtra(EXTRA_ALERT_ID, alertId)
                .putExtra(EXTRA_ACK_TOKEN, ackToken)
                .putExtra(EXTRA_FUNCTIONS_URL, safe(data.get("functions_url")))
                .putExtra(EXTRA_NOTIFICATION_ID, notificationId);
            PendingIntent ackIntent = PendingIntent.getBroadcast(
                context,
                notificationId + 1,
                ack,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            builder.addAction(
                R.drawable.ic_check_p2p,
                context.getString(R.string.p2p_alert_ack),
                ackIntent
            );
        }

        try {
            NotificationManagerCompat manager = NotificationManagerCompat.from(context);
            // Cancel first so a reminder re-alerts instead of silently updating.
            manager.cancel(notificationId);
            manager.notify(notificationId, builder.build());
        } catch (SecurityException ignored) {
            // POST_NOTIFICATIONS was denied. The in-app overlay still works.
            return;
        }

        // On Android 10+ a background app cannot normally start an activity.
        // With the "display over other apps" grant it can, which makes the
        // acknowledgment screen appear even while the phone is unlocked.
        if (Settings.canDrawOverlays(context)) {
            try {
                context.startActivity(fullScreen);
            } catch (Exception ignored) {
                // The full-screen intent above is the fallback.
            }
        }
    }

    public static void showTest(Context context) {
        Map<String, String> data = new HashMap<>();
        data.put("title", context.getString(R.string.p2p_alert_test_title));
        data.put("body", context.getString(R.string.p2p_alert_test_body));
        data.put("category", "p2p_order_alert");
        show(context, data);
    }

    public static int notificationId(String alertId) {
        if (alertId == null || alertId.isEmpty()) return NOTIFICATION_BASE_ID;
        return NOTIFICATION_BASE_ID + ((alertId.hashCode() & 0x7fffffff) % 1000);
    }

    public static void cancel(Context context, int notificationId) {
        NotificationManagerCompat.from(context).cancel(notificationId);
    }

    private static String safe(String value) {
        return value == null ? "" : value;
    }

    private static String firstNonEmpty(String value, String fallback) {
        return value == null || value.trim().isEmpty() ? fallback : value;
    }
}
