package com.taheito26sys.corerefactorinitiative;

import androidx.annotation.NonNull;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/**
 * P2P alerts arrive as high-priority data-only FCM messages. Handling them here
 * lets us attach a full-screen intent, an alarm-stream channel, and a working
 * Acknowledge action even when the app is closed.
 */
public class RaseedMessagingService extends MessagingService {
    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        if ("p2p_order_alert".equals(data.get("category"))) {
            P2POrderNotifier.show(this, data);
            return;
        }
        // Non-P2P messages keep the Capacitor plugin's normal foreground and
        // token behavior.
        super.onMessageReceived(message);
    }
}
