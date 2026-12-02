package com.taheito26sys.corerefactorinitiative;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;

/** Acknowledge action on the notification itself, without opening the app. */
public class P2POrderAckReceiver extends BroadcastReceiver {
    public static final String ACTION_ACK =
        "com.taheito26sys.corerefactorinitiative.P2P_ACK";

    @Override
    public void onReceive(Context context, Intent intent) {
        String alertId = intent.getStringExtra(P2POrderNotifier.EXTRA_ALERT_ID);
        String token = intent.getStringExtra(P2POrderNotifier.EXTRA_ACK_TOKEN);
        String functionsUrl = intent.getStringExtra(P2POrderNotifier.EXTRA_FUNCTIONS_URL);
        int notificationId = intent.getIntExtra(
            P2POrderNotifier.EXTRA_NOTIFICATION_ID,
            P2POrderNotifier.notificationId(alertId)
        );
        if (alertId == null || alertId.isEmpty() || token == null || token.isEmpty()) return;

        PendingResult pending = goAsync();
        new Thread(() -> {
            boolean ok = P2PAckClient.acknowledge(functionsUrl, alertId, token);
            if (ok) {
                P2POrderNotifier.cancel(context, notificationId);
                Intent acked = new Intent(P2POrderAlertActivity.ACTION_ACKED);
                acked.setPackage(context.getPackageName());
                acked.putExtra(P2POrderNotifier.EXTRA_ALERT_ID, alertId);
                context.sendBroadcast(acked);
            } else {
                new Handler(Looper.getMainLooper()).post(() ->
                    Toast.makeText(
                        context,
                        context.getString(R.string.p2p_alert_error),
                        Toast.LENGTH_LONG
                    ).show()
                );
            }
            pending.finish();
        }).start();
    }
}
