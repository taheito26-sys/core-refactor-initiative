package com.taheito26sys.corerefactorinitiative;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Calls p2p-order-watch with the per-alert acknowledge token. The token is
 * delivered in the push payload, so no app session is needed here.
 */
final class P2PAckClient {
    private P2PAckClient() {}

    static boolean acknowledge(String baseUrl, String alertId, String token) {
        if (baseUrl == null || baseUrl.isEmpty()
            || alertId == null || alertId.isEmpty()
            || token == null || token.length() < 32) {
            return false;
        }
        HttpURLConnection connection = null;
        try {
            URL url = new URL(baseUrl.replaceAll("/+$", "") + "/p2p-order-watch");
            if (!"https".equalsIgnoreCase(url.getProtocol())) return false;
            if (!url.getHost().endsWith(".supabase.co")) return false;

            JSONObject payload = new JSONObject();
            payload.put("action", "ack");
            payload.put("alert_id", alertId);
            payload.put("token", token);
            byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);

            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(10_000);
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(bytes.length);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            try (OutputStream out = connection.getOutputStream()) {
                out.write(bytes);
            }
            int status = connection.getResponseCode();
            return status >= 200 && status < 300;
        } catch (Exception ignored) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}
