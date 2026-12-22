package com.taheito26sys.corerefactorinitiative;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Keeps the secret vault's data key behind the fingerprint. The key is encrypted
 * with an Android Keystore key that only works inside a successful biometric
 * prompt, and that stops working if a new fingerprint is enrolled on the phone.
 */
@CapacitorPlugin(name = "VaultKey")
public class VaultKeyPlugin extends Plugin {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String TRANSFORM = "AES/GCM/NoPadding";
    private static final String PREFS = "vault_key";
    private static final int STRONG = BiometricManager.Authenticators.BIOMETRIC_STRONG;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String alias(String userId) {
        return "vault-key-" + userId;
    }

    @PluginMethod
    public void status(PluginCall call) {
        String userId = call.getString("userId", "");
        JSObject result = new JSObject();
        result.put("available", BiometricManager.from(getContext()).canAuthenticate(STRONG) == BiometricManager.BIOMETRIC_SUCCESS);
        result.put("enrolled", prefs().contains(userId));
        call.resolve(result);
    }

    @PluginMethod
    public void store(PluginCall call) {
        String userId = call.getString("userId");
        String secret = call.getString("key");
        if (userId == null || secret == null) {
            call.reject("userId and key are required");
            return;
        }
        try {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
            generator.init(new KeyGenParameterSpec.Builder(alias(userId),
                    KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .setUserAuthenticationRequired(true)
                    .setInvalidatedByBiometricEnrollment(true)
                    .build());
            SecretKey key = generator.generateKey();
            Cipher cipher = Cipher.getInstance(TRANSFORM);
            cipher.init(Cipher.ENCRYPT_MODE, key);
            prompt(call, cipher, ready -> {
                byte[] data = ready.doFinal(secret.getBytes(StandardCharsets.UTF_8));
                String value = Base64.encodeToString(ready.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(data, Base64.NO_WRAP);
                prefs().edit().putString(userId, value).apply();
                call.resolve();
            });
        } catch (Exception error) {
            call.reject("Could not protect the key", error);
        }
    }

    @PluginMethod
    public void retrieve(PluginCall call) {
        String userId = call.getString("userId", "");
        String value = prefs().getString(userId, null);
        if (value == null) {
            call.reject("Not set up", "NOT_SET_UP");
            return;
        }
        try {
            String[] parts = value.split(":");
            KeyStore store = KeyStore.getInstance(KEYSTORE);
            store.load(null);
            SecretKey key = (SecretKey) store.getKey(alias(userId), null);
            Cipher cipher = Cipher.getInstance(TRANSFORM);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            prompt(call, cipher, ready -> {
                JSObject result = new JSObject();
                result.put("key", new String(ready.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
                call.resolve(result);
            });
        } catch (Exception error) {
            // The fingerprints changed or the phone was restored: the passphrase sets it up again.
            forget(userId);
            call.reject("Set the fingerprint up again", "NOT_SET_UP", error);
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        forget(call.getString("userId", ""));
        call.resolve();
    }

    private void forget(String userId) {
        prefs().edit().remove(userId).apply();
        try {
            KeyStore store = KeyStore.getInstance(KEYSTORE);
            store.load(null);
            store.deleteEntry(alias(userId));
        } catch (Exception ignored) {
            // Nothing left to delete.
        }
    }

    private interface CipherUse {
        void run(Cipher cipher) throws Exception;
    }

    private void prompt(PluginCall call, Cipher cipher, CipherUse use) {
        getActivity().runOnUiThread(() -> {
            BiometricPrompt biometric = new BiometricPrompt(getActivity(), ContextCompat.getMainExecutor(getContext()),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            try {
                                use.run(result.getCryptoObject().getCipher());
                            } catch (Exception error) {
                                call.reject("Could not use the key", error);
                            }
                        }

                        @Override
                        public void onAuthenticationError(int code, @NonNull CharSequence message) {
                            call.reject(message.toString(), "CANCELLED");
                        }
                    });
            biometric.authenticate(new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(call.getString("title", "Secret vault"))
                    .setNegativeButtonText(call.getString("cancel", "Cancel"))
                    .setAllowedAuthenticators(STRONG)
                    .build(), new BiometricPrompt.CryptoObject(cipher));
        });
    }
}
