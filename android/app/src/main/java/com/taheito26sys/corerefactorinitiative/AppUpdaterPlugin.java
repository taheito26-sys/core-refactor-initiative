package com.taheito26sys.corerefactorinitiative;

import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * Downloads a newer APK in the background and hands it to Android's package
 * installer. Android does not allow a normal sideloaded app to install an
 * update silently: the final "Install" confirmation is always shown by the
 * system. Everything before that point is automatic.
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String PREFS = "raseed_app_updater";
    private static final String KEY_DOWNLOAD_ID = "download_id";
    private static final String KEY_VERSION_CODE = "version_code";
    private static final String KEY_VERSION_NAME = "version_name";
    private static final String KEY_FILE_NAME = "file_name";
    private static final String KEY_SHA256 = "sha256";
    private static final long PROGRESS_INTERVAL_MS = 500L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;
    private long downloadId = -1L;
    private Runnable progressRunnable;
    private BroadcastReceiver downloadReceiver;
    private boolean receiverRegistered = false;

    @Override
    public void load() {
        super.load();
        prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        downloadId = prefs.getLong(KEY_DOWNLOAD_ID, -1L);
        downloadReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                long completedId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
                if (completedId == downloadId) checkDownload(true);
            }
        };
        ContextCompat.registerReceiver(
            getContext(),
            downloadReceiver,
            new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
            ContextCompat.RECEIVER_EXPORTED
        );
        receiverRegistered = true;
        if (downloadId != -1L) checkDownload(false);
    }

    @Override
    protected void handleOnDestroy() {
        if (progressRunnable != null) handler.removeCallbacks(progressRunnable);
        if (receiverRegistered && downloadReceiver != null) {
            try {
                getContext().unregisterReceiver(downloadReceiver);
            } catch (IllegalArgumentException ignored) {
                // The process is already going away.
            }
            receiverRegistered = false;
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
            JSObject result = new JSObject();
            result.put("versionCode", code);
            result.put("versionName", info.versionName == null ? "" : info.versionName);
            result.put("packageName", getContext().getPackageName());
            result.put("variant", AppVariant.name(getContext()));
            call.resolve(result);
        } catch (PackageManager.NameNotFoundException e) {
            call.reject("Could not read the installed app version", e);
        }
    }

    /** Lets the web layer show an "Update ready" action after the app was restarted. */
    @PluginMethod
    public void getPendingUpdate(PluginCall call) {
        JSObject result = new JSObject();
        File file = downloadedFile();
        int status = downloadId == -1L ? DownloadManager.STATUS_FAILED : downloadStatus(downloadId);
        long pendingCode = prefs.getLong(KEY_VERSION_CODE, 0L) & VERSION_CODE_MASK;
        if (file != null && file.exists() && file.length() > 0
            && pendingCode > installedVersionCode() && status == DownloadManager.STATUS_SUCCESSFUL) {
            result.put("status", "ready");
            result.put("versionName", prefs.getString(KEY_VERSION_NAME, ""));
        } else if (status == DownloadManager.STATUS_RUNNING || status == DownloadManager.STATUS_PENDING) {
            result.put("status", "downloading");
            result.put("versionName", prefs.getString(KEY_VERSION_NAME, ""));
        } else {
            result.put("status", "none");
        }
        call.resolve(result);
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String url = call.getString("url");
        long versionCode = readVersionCode(call);
        String versionName = call.getString("versionName", "");
        String sha256 = call.getString("sha256", "");

        String suffix = AppVariant.canReadSms(getContext()) ? "debug" : "lite";
        String expectedUrl = "https://raw.githubusercontent.com/taheito26-sys/core-refactor-initiative/main/downloads/"
            + "raseed-v" + versionName + "-" + suffix + ".apk";
        if (versionCode <= 0L || versionCode > 2100000000L || versionName == null
            || !versionName.matches("[0-9]+(?:[.][0-9]+){1,3}") || !expectedUrl.equals(url)
            || sha256 == null || !sha256.matches("[0-9a-fA-F]{64}")) {
            call.reject("Invalid Android release metadata");
            return;
        }
        if (versionCode <= installedVersionCode()) {
            JSObject result = new JSObject();
            result.put("status", "up_to_date");
            call.resolve(result);
            return;
        }
        if (!canInstallPackages()) {
            openUnknownSourcesSettings();
            JSObject result = new JSObject();
            result.put("status", "permission_required");
            call.resolve(result);
            return;
        }

        // Reuse a finished download instead of downloading the same APK twice.
        File existing = downloadedFile();
        long storedCode = prefs.getLong(KEY_VERSION_CODE, 0L) & VERSION_CODE_MASK;
        boolean sameRelease = storedCode == versionCode
            && versionName.equals(prefs.getString(KEY_VERSION_NAME, ""))
            && sha256.equalsIgnoreCase(prefs.getString(KEY_SHA256, ""));
        if (sameRelease && existing != null && existing.exists() && existing.length() > 0
            && downloadStatus(downloadId) == DownloadManager.STATUS_SUCCESSFUL) {
            startInstaller();
            JSObject result = new JSObject();
            result.put("status", "installing");
            call.resolve(result);
            return;
        }
        if (downloadId != -1L) {
            int status = downloadStatus(downloadId);
            if (sameRelease && (status == DownloadManager.STATUS_RUNNING || status == DownloadManager.STATUS_PENDING)) {
                startProgress();
                JSObject result = new JSObject();
                result.put("status", "downloading");
                call.resolve(result);
                return;
            }
            DownloadManager oldManager = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
            if (oldManager != null) oldManager.remove(downloadId);
            if (existing != null) existing.delete();
            downloadId = -1L;
            prefs.edit().clear().apply();
        }

        String fileName = "raseed-update-" + versionCode + ".apk";
        try {
            DownloadManager manager = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
            if (manager == null) {
                call.reject("The system download service is unavailable");
                return;
            }
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            request.setTitle("Raseed " + versionName);
            request.setDescription("Downloading the app update");
            request.setMimeType("application/vnd.android.package-archive");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setAllowedOverMetered(true);
            request.setAllowedOverRoaming(false);
            request.setDestinationInExternalFilesDir(getContext(), Environment.DIRECTORY_DOWNLOADS, fileName);
            downloadId = manager.enqueue(request);
            prefs.edit()
                .putLong(KEY_DOWNLOAD_ID, downloadId)
                .putLong(KEY_VERSION_CODE, versionCode)
                .putString(KEY_VERSION_NAME, versionName)
                .putString(KEY_FILE_NAME, fileName)
                .putString(KEY_SHA256, sha256 == null ? "" : sha256)
                .apply();
            startProgress();
            JSObject result = new JSObject();
            result.put("status", "downloading");
            call.resolve(result);
        } catch (RuntimeException e) {
            call.reject("Could not start the update download", e);
        }
    }

    /** Retries the install prompt for a download that already finished. */
    @PluginMethod
    public void install(PluginCall call) {
        if (!canInstallPackages()) {
            openUnknownSourcesSettings();
            JSObject result = new JSObject();
            result.put("status", "permission_required");
            call.resolve(result);
            return;
        }
        File file = downloadedFile();
        if (file == null || !file.exists() || file.length() == 0) {
            call.reject("The update file is not ready");
            return;
        }
        startInstaller();
        JSObject result = new JSObject();
        result.put("status", "installing");
        call.resolve(result);
    }

    /**
     * Android version codes fit in 32 bits. The web layer adds 2^32 so that
     * Raseed 1.9, which used PluginCall.getLong (it only accepts values that
     * arrive as Java longs), could read it; keep the low 32 bits here, which is
     * the real version code whether or not the offset was added.
     */
    private static final long VERSION_CODE_MASK = 0xFFFFFFFFL;

    private long readVersionCode(PluginCall call) {
        Object value = call.getData().opt("versionCode");
        if (!(value instanceof Number)) return 0L;
        return ((Number) value).longValue() & VERSION_CODE_MASK;
    }

    private long installedVersionCode() {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
        } catch (PackageManager.NameNotFoundException e) {
            return 0L;
        }
    }

    private boolean canInstallPackages() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O
            || getContext().getPackageManager().canRequestPackageInstalls();
    }

    private void openUnknownSourcesSettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        } catch (RuntimeException e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_SECURITY_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
            } catch (RuntimeException ignored) {
                // The web layer explains that the setting must be enabled manually.
            }
        }
    }

    private File downloadedFile() {
        String fileName = prefs.getString(KEY_FILE_NAME, "");
        if (fileName.isEmpty()) return null;
        File dir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        return dir == null ? null : new File(dir, fileName);
    }

    private int downloadStatus(long id) {
        if (id == -1L) return DownloadManager.STATUS_FAILED;
        DownloadManager manager = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null) return DownloadManager.STATUS_FAILED;
        try (Cursor cursor = manager.query(new DownloadManager.Query().setFilterById(id))) {
            if (cursor != null && cursor.moveToFirst()) {
                return cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            }
        } catch (RuntimeException ignored) {
            // Fall through to failed so the web layer can retry.
        }
        return DownloadManager.STATUS_FAILED;
    }

    private void startProgress() {
        if (progressRunnable != null) handler.removeCallbacks(progressRunnable);
        progressRunnable = new Runnable() {
            @Override
            public void run() {
                if (downloadId == -1L) return;
                checkDownload(true);
            }
        };
        handler.post(progressRunnable);
    }

    private void checkDownload(boolean installWhenReady) {
        DownloadManager manager = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null || downloadId == -1L) return;
        try (Cursor cursor = manager.query(new DownloadManager.Query().setFilterById(downloadId))) {
            if (cursor == null || !cursor.moveToFirst()) return;
            long done = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
            long total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
            int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            JSObject progress = new JSObject();
            progress.put("bytesDownloaded", done);
            progress.put("totalBytes", total);
            progress.put("progress", total > 0 ? Math.min(100, Math.round(done * 100.0 / total)) : 0);
            progress.put("status", status);
            notifyListeners("downloadProgress", progress, true);

            if (status == DownloadManager.STATUS_SUCCESSFUL) {
                if (progressRunnable != null) handler.removeCallbacks(progressRunnable);
                if (installWhenReady) {
                    JSObject complete = new JSObject();
                    complete.put("versionName", prefs.getString(KEY_VERSION_NAME, ""));
                    notifyListeners("downloadComplete", complete, true);
                    startInstaller();
                }
                return;
            }
            if (status == DownloadManager.STATUS_FAILED) {
                if (progressRunnable != null) handler.removeCallbacks(progressRunnable);
                JSObject failed = new JSObject();
                failed.put("reason", "download_failed");
                notifyListeners("downloadFailed", failed, true);
                prefs.edit().clear().apply();
                downloadId = -1L;
                return;
            }
        } catch (RuntimeException e) {
            if (progressRunnable != null) handler.removeCallbacks(progressRunnable);
            return;
        }
        if (progressRunnable != null) handler.postDelayed(progressRunnable, PROGRESS_INTERVAL_MS);
    }

    private void startInstaller() {
        File file = downloadedFile();
        if (file == null || !file.exists() || file.length() == 0) {
            JSObject failed = new JSObject();
            failed.put("reason", "file_missing");
            notifyListeners("downloadFailed", failed, true);
            return;
        }
        if (!verifyChecksum(file) || !matchesInstalledApp(file)) {
            file.delete();
            prefs.edit().clear().apply();
            downloadId = -1L;
            JSObject failed = new JSObject();
            failed.put("reason", "checksum_mismatch");
            notifyListeners("downloadFailed", failed, true);
            return;
        }
        try {
            Uri apkUri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                file
            );
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            intent.setClipData(ClipData.newRawUri("", apkUri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject started = new JSObject();
            started.put("status", "installing");
            notifyListeners("installStarted", started, true);
        } catch (RuntimeException e) {
            JSObject failed = new JSObject();
            failed.put("reason", "installer_unavailable");
            notifyListeners("downloadFailed", failed, true);
        }
    }

    private boolean matchesInstalledApp(File file) {
        PackageManager pm = getContext().getPackageManager();
        PackageInfo apk = pm.getPackageArchiveInfo(file.getAbsolutePath(), PackageManager.GET_PERMISSIONS);
        if (apk == null || !getContext().getPackageName().equals(apk.packageName)) return false;
        long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? apk.getLongVersionCode() : apk.versionCode;
        if (code <= installedVersionCode() || code != (prefs.getLong(KEY_VERSION_CODE, 0L) & VERSION_CODE_MASK)
            || !prefs.getString(KEY_VERSION_NAME, "").equals(apk.versionName)) return false;
        // Android's package installer also enforces the existing signing certificate.
        boolean sms = false;
        if (apk.requestedPermissions != null) {
            for (String permission : apk.requestedPermissions) {
                if (android.Manifest.permission.READ_SMS.equals(permission)) sms = true;
                if (android.Manifest.permission.RECEIVE_SMS.equals(permission)
                    && !AppVariant.canReadSms(getContext())) return false;
            }
        }
        return sms == AppVariant.canReadSms(getContext());
    }

    private boolean verifyChecksum(File file) {
        String expected = prefs.getString(KEY_SHA256, "");
        if (expected == null || !expected.matches("[0-9a-fA-F]{64}")) return false;
        try (InputStream input = new FileInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) digest.update(buffer, 0, read);
            StringBuilder actual = new StringBuilder();
            for (byte b : digest.digest()) actual.append(String.format(Locale.US, "%02x", b));
            return actual.toString().equalsIgnoreCase(expected.trim());
        } catch (Exception e) {
            return false;
        }
    }
}
