package com.taheito26sys.corerefactorinitiative;

import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

/**
 * Full-screen acknowledgment for a new Binance P2P order. It turns the screen
 * on, shows over the lock screen, loops the bundled alarm, and stops only after
 * the order is acknowledged (or the merchant deliberately stops the sound).
 */
public class P2POrderAlertActivity extends AppCompatActivity {
    public static final String ACTION_ACKED =
        "com.taheito26sys.corerefactorinitiative.P2P_ALERT_ACKED";

    /** The Binance app's own order link, the same one the Orders history opens. */
    private static final String BINANCE_APP_ORDER_URL = "bnc://app.binance.com/c2c/orderDetail?orderNo=";
    /** Web page, used only when the Binance app is not installed. */
    private static final String BINANCE_WEB_ORDER_URL = "https://p2p.binance.com/en/fiatOrderDetail?orderNo=";

    private TextView titleView;
    private TextView bodyView;
    private TextView detailsView;
    private TextView instructionView;
    private TextView errorView;
    private Button ackButton;
    private Button openButton;
    private Button stopButton;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private MediaPlayer player;
    private Vibrator vibrator;
    private boolean receiverRegistered;
    private boolean ackInFlight;
    private boolean testAlert;

    private String alertId = "";
    private String ackToken = "";
    private String functionsUrl = "";
    private String orderNumber = "";
    private int notificationId;

    private final Runnable startAlarmRunnable = new Runnable() {
        @Override
        public void run() {
            startAlarmNow();
        }
    };

    private final BroadcastReceiver ackReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String ackedId = intent.getStringExtra(P2POrderNotifier.EXTRA_ALERT_ID);
            if (alertId.isEmpty() || alertId.equals(ackedId)) {
                stopAlarm();
                finish();
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        getWindow().addFlags(
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
        );
        setContentView(R.layout.activity_p2p_order_alert);
        bindViews();
        registerAckReceiver();
        render(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        render(intent);
    }

    private void bindViews() {
        titleView = findViewById(R.id.p2p_alert_title);
        bodyView = findViewById(R.id.p2p_alert_body);
        detailsView = findViewById(R.id.p2p_alert_details);
        instructionView = findViewById(R.id.p2p_alert_instruction);
        errorView = findViewById(R.id.p2p_alert_error);
        ackButton = findViewById(R.id.p2p_alert_ack);
        openButton = findViewById(R.id.p2p_alert_open);
        stopButton = findViewById(R.id.p2p_alert_stop);

        ackButton.setOnClickListener(v -> acknowledge());
        openButton.setOnClickListener(v -> openInBinance());
        stopButton.setOnClickListener(v -> stopAlarmOnly());
    }

    private void registerAckReceiver() {
        IntentFilter filter = new IntentFilter(ACTION_ACKED);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(ackReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(ackReceiver, filter);
        }
        receiverRegistered = true;
    }

    private void render(Intent intent) {
        alertId = safe(intent.getStringExtra(P2POrderNotifier.EXTRA_ALERT_ID));
        ackToken = safe(intent.getStringExtra(P2POrderNotifier.EXTRA_ACK_TOKEN));
        functionsUrl = safe(intent.getStringExtra(P2POrderNotifier.EXTRA_FUNCTIONS_URL));
        orderNumber = safe(intent.getStringExtra(P2POrderNotifier.EXTRA_ORDER_NUMBER));
        notificationId = intent.getIntExtra(
            P2POrderNotifier.EXTRA_NOTIFICATION_ID,
            P2POrderNotifier.notificationId(alertId)
        );
        testAlert = alertId.isEmpty() || ackToken.isEmpty();

        titleView.setText(firstNonEmpty(
            intent.getStringExtra(P2POrderNotifier.EXTRA_TITLE),
            getString(R.string.p2p_alert_default_title)
        ));
        bodyView.setText(firstNonEmpty(
            intent.getStringExtra(P2POrderNotifier.EXTRA_BODY),
            getString(R.string.p2p_alert_default_body)
        ));
        detailsView.setText(buildDetails(intent));
        detailsView.setVisibility(detailsView.getText().length() == 0 ? View.GONE : View.VISIBLE);

        ackButton.setText(testAlert ? R.string.p2p_alert_dismiss : R.string.p2p_alert_ack);
        ackButton.setEnabled(true);
        ackInFlight = false;
        errorView.setVisibility(View.GONE);
        stopButton.setVisibility(testAlert ? View.GONE : View.VISIBLE);
        openButton.setVisibility(orderNumber.isEmpty() ? View.GONE : View.VISIBLE);
        instructionView.setText(testAlert
            ? R.string.p2p_alert_test_instruction
            : R.string.p2p_alert_instruction);

        startAlarm();
    }

    private String buildDetails(Intent intent) {
        StringBuilder out = new StringBuilder();
        String side = safe(intent.getStringExtra(P2POrderNotifier.EXTRA_SIDE));
        String amount = safe(intent.getStringExtra(P2POrderNotifier.EXTRA_AMOUNT));
        String asset = safe(intent.getStringExtra(P2POrderNotifier.EXTRA_ASSET));
        String total = safe(intent.getStringExtra(P2POrderNotifier.EXTRA_TOTAL));
        String fiat = safe(intent.getStringExtra(P2POrderNotifier.EXTRA_FIAT));
        String counterparty = safe(intent.getStringExtra(P2POrderNotifier.EXTRA_COUNTERPARTY));

        if (!side.isEmpty()) {
            out.append("buy".equalsIgnoreCase(side)
                ? getString(R.string.p2p_alert_buy)
                : getString(R.string.p2p_alert_sell));
            if (!amount.isEmpty()) out.append("  ").append(amount).append(' ').append(asset);
            out.append('\n');
        }
        if (!total.isEmpty()) {
            out.append(getString(R.string.p2p_alert_total)).append(": ")
                .append(total);
            if (!fiat.isEmpty()) out.append(' ').append(fiat);
            out.append('\n');
        }
        if (!counterparty.isEmpty()) {
            out.append(getString(R.string.p2p_alert_counterparty)).append(": ")
                .append(counterparty).append('\n');
        }
        if (!orderNumber.isEmpty()) {
            out.append(getString(R.string.p2p_alert_order)).append(": #")
                .append(orderNumber);
        }
        return out.toString().trim();
    }

    private void startAlarm() {
        stopAlarm();
        // The notification channel plays the same 3-second alarm first. Let it
        // finish before the activity starts its looping copy, so the two never
        // overlap.
        handler.postDelayed(startAlarmRunnable, 2800);
    }

    private void startAlarmNow() {
        if (isFinishing() || isDestroyed()) return;
        try {
            player = MediaPlayer.create(this, R.raw.p2p_alarm);
            if (player != null) {
                player.setLooping(true);
                player.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
                player.start();
            }
        } catch (Exception ignored) {
            // The notification sound is still a fallback.
        }
        startVibration();
    }

    @SuppressWarnings("deprecation")
    private void startVibration() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager manager = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            vibrator = manager == null ? null : manager.getDefaultVibrator();
        } else {
            vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        }
        if (vibrator == null || !vibrator.hasVibrator()) return;
        long[] pattern = { 0, 600, 250, 600, 250, 1000 };
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
        } else {
            vibrator.vibrate(pattern, 0);
        }
    }

    private void stopAlarm() {
        handler.removeCallbacks(startAlarmRunnable);
        if (player != null) {
            try {
                if (player.isPlaying()) player.stop();
            } catch (Exception ignored) {
                // Already stopped.
            }
            player.release();
            player = null;
        }
        if (vibrator != null) {
            vibrator.cancel();
            vibrator = null;
        }
    }

    private void stopAlarmOnly() {
        stopAlarm();
        stopButton.setVisibility(View.GONE);
        instructionView.setText(R.string.p2p_alert_alarm_stopped);
    }

    private void acknowledge() {
        if (testAlert) {
            stopAlarm();
            finish();
            return;
        }
        if (ackInFlight) return;
        ackInFlight = true;
        ackButton.setEnabled(false);
        ackButton.setText(R.string.p2p_alert_acknowledging);
        errorView.setVisibility(View.GONE);

        new Thread(() -> {
            boolean ok = P2PAckClient.acknowledge(functionsUrl, alertId, ackToken);
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (ok) {
                    P2POrderNotifier.cancel(this, notificationId);
                    stopAlarm();
                    finish();
                    return;
                }
                ackInFlight = false;
                ackButton.setEnabled(true);
                ackButton.setText(R.string.p2p_alert_ack);
                errorView.setText(R.string.p2p_alert_error);
                errorView.setVisibility(View.VISIBLE);
            });
        }).start();
    }

    private void openInBinance() {
        if (orderNumber.isEmpty()) return;
        stopAlarm();
        boolean opened = startBinance(BINANCE_APP_ORDER_URL + Uri.encode(orderNumber))
            || startBinance(BINANCE_WEB_ORDER_URL + Uri.encode(orderNumber));
        if (!opened) {
            Toast.makeText(this, R.string.p2p_alert_open_failed, Toast.LENGTH_SHORT).show();
            return;
        }
        // Opening the order counts as acknowledging it, so the reminders stop.
        acknowledgeForOpen();
        finish();
    }

    private boolean startBinance(String url) {
        Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(url))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(view);
            return true;
        } catch (ActivityNotFoundException notInstalled) {
            return false;
        }
    }

    /** Best effort: the merchant is already on the way to Binance, so never block on it. */
    private void acknowledgeForOpen() {
        if (testAlert) return;
        P2POrderNotifier.cancel(this, notificationId);
        final String url = functionsUrl;
        final String id = alertId;
        final String token = ackToken;
        if (id.isEmpty() || token.isEmpty()) return;
        new Thread(() -> P2PAckClient.acknowledge(url, id, token)).start();
    }

    @Override
    public void onBackPressed() {
        if (testAlert) {
            super.onBackPressed();
            return;
        }
        Toast.makeText(this, R.string.p2p_alert_ack_first, Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onDestroy() {
        stopAlarm();
        if (receiverRegistered) {
            try {
                unregisterReceiver(ackReceiver);
            } catch (Exception ignored) {
                // Already unregistered.
            }
            receiverRegistered = false;
        }
        super.onDestroy();
    }

    private static String safe(String value) {
        return value == null ? "" : value;
    }

    private static String firstNonEmpty(String value, String fallback) {
        return value == null || value.trim().isEmpty() ? fallback : value;
    }
}
