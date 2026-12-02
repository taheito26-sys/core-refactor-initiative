package com.taheito26sys.corerefactorinitiative;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Lets the merchant grant the permissions required for a true full-screen alert. */
@CapacitorPlugin(name = "P2PAlert")
public class P2PAlertPlugin extends Plugin {
    @PluginMethod
    public void getPermissions(PluginCall call) {
        Context context = getContext();
        JSObject result = new JSObject();
        result.put("notifications", NotificationManagerCompat.from(context).areNotificationsEnabled());
        result.put("overlay", Settings.canDrawOverlays(context));

        boolean fullScreen = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            fullScreen = manager != null && manager.canUseFullScreenIntent();
        }
        result.put("fullScreenIntent", fullScreen);
        call.resolve(result);
    }

    @PluginMethod
    public void requestOverlay(PluginCall call) {
        Intent intent = new Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:" + getContext().getPackageName())
        );
        openSettings(intent);
        call.resolve();
    }

    @PluginMethod
    public void requestFullScreenIntent(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                Uri.parse("package:" + getContext().getPackageName())
            );
            openSettings(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void testAlert(PluginCall call) {
        P2POrderNotifier.showTest(getContext());
        call.resolve();
    }

    private void openSettings(Intent intent) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
        } catch (Exception ignored) {
            Intent fallback = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            try {
                getContext().startActivity(fallback);
            } catch (Exception ignoredAgain) {
                // No settings screen available on this device.
            }
        }
    }
}
