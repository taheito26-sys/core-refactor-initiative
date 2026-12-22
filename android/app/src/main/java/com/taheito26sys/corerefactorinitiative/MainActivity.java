package com.taheito26sys.corerefactorinitiative;

import android.os.Build;
import android.os.Bundle;
import android.view.View;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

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
        keepContentAboveKeyboard();
        // P2POrderNotifier owns the loud channel id and alarm attributes.
        // Create it before the first FCM token is registered.
        P2POrderNotifier.ensureChannel(this);
        // Screenshots are allowed across the app. FLAG_SECURE used to block
        // them (and screen recording) globally; chat rooms that opt into
        // screenshot protection still get the in-app detection overlay.
    }

    /**
     * Every screen, one rule: the web view ends where the keyboard starts.
     * From Android 15 the app is drawn edge to edge and the system no longer
     * resizes it for the keyboard; Capacitor makes room for the system bars
     * only, so the keyboard covered whatever field was being typed in. Older
     * versions still resize the window themselves.
     */
    private void keepContentAboveKeyboard() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return;
        View content = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            Insets keyboard = insets.getInsets(WindowInsetsCompat.Type.ime());
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            // The web view already keeps a margin for the navigation bar.
            view.setPadding(0, 0, 0, Math.max(0, keyboard.bottom - bars.bottom));
            return insets;
        });
    }
}
