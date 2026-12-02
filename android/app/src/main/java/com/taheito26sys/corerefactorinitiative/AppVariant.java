package com.taheito26sys.corerefactorinitiative;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;

/** Which build is installed: the full app, or Raseed Lite (built without SMS permissions). */
final class AppVariant {
    private AppVariant() {}

    static boolean canReadSms(Context context) {
        try {
            PackageInfo info = context.getPackageManager()
                .getPackageInfo(context.getPackageName(), PackageManager.GET_PERMISSIONS);
            if (info.requestedPermissions == null) return false;
            for (String permission : info.requestedPermissions) {
                if (android.Manifest.permission.READ_SMS.equals(permission)) return true;
            }
        } catch (PackageManager.NameNotFoundException ignored) {
            // Treated as Lite: nothing reads SMS.
        }
        return false;
    }

    static String name(Context context) {
        return canReadSms(context) ? "full" : "lite";
    }
}
