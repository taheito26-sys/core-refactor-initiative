package com.taheito26sys.corerefactorinitiative;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before super.onCreate(): that call
        // builds the Capacitor bridge, and a plugin added afterwards is never
        // loaded (which left the in-app updater silently dead in 1.5 to 1.8).
        registerPlugin(PrivacyShieldPlugin.class);
        // Raseed Lite has no SMS permissions, so the SMS plugin is not offered there.
        if (AppVariant.canReadSms(this)) registerPlugin(SmsBalancePlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(P2PAlertPlugin.class);
        registerPlugin(VaultKeyPlugin.class);
        super.onCreate(savedInstanceState);
        // P2POrderNotifier owns the loud channel id and alarm attributes.
        // Create it before the first FCM token is registered.
        P2POrderNotifier.ensureChannel(this);
        // Screenshots are allowed across the app. FLAG_SECURE used to block
        // them (and screen recording) globally; chat rooms that opt into
        // screenshot protection still get the in-app detection overlay.
    }
}
