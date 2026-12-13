package com.tripmode.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.WindowManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Native Android security & device bridge:
 * - Android Keystore AES-256-GCM encrypted token storage (replaces plain localStorage)
 * - FLAG_KEEP_SCREEN_ON control during live convoy navigation
 * - Runtime CAMERA permission check before WebView QR scanner opens
 * - Foreground convoy location notification lifecycle
 */
@CapacitorPlugin(
        name = "TripModeNative",
        permissions = {
            @Permission(alias = "camera", strings = {Manifest.permission.CAMERA}),
            @Permission(
                    alias = "location",
                    strings = {
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                    })
        })
public class TripModeNativePlugin extends Plugin {

    private static final String PREFS_NAME = "tripmode_secure_prefs";
    private static final String KEY_ALIAS = "tripmode_token_aes_key";
    private static final String KEY_AUTH_TOKEN = "auth_token_enc";
    private static final int GCM_TAG_BITS = 128;

    @PluginMethod
    public void setSecureToken(PluginCall call) {
        String token = call.getString("token");
        SharedPreferences prefs =
                getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (token == null || token.trim().isEmpty()) {
            prefs.edit().remove(KEY_AUTH_TOKEN).apply();
            call.resolve();
            return;
        }
        try {
            String encrypted = encryptWithKeystore(token);
            prefs.edit().putString(KEY_AUTH_TOKEN, encrypted).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed to securely store token", e);
        }
    }

    @PluginMethod
    public void getSecureToken(PluginCall call) {
        SharedPreferences prefs =
                getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String encrypted = prefs.getString(KEY_AUTH_TOKEN, null);
        JSObject ret = new JSObject();
        if (encrypted == null) {
            ret.put("token", (String) null);
            call.resolve(ret);
            return;
        }
        try {
            ret.put("token", decryptWithKeystore(encrypted));
            call.resolve(ret);
        } catch (Exception e) {
            prefs.edit().remove(KEY_AUTH_TOKEN).apply();
            ret.put("token", (String) null);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void setKeepAwake(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getActivity()
                .runOnUiThread(
                        () -> {
                            if (enabled) {
                                getActivity()
                                        .getWindow()
                                        .addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                            } else {
                                getActivity()
                                        .getWindow()
                                        .clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                            }
                            call.resolve();
                        });
    }

    @PluginMethod
    public void ensureCameraPermission(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("camera", call, "cameraPermissionCallback");
    }

    @PermissionCallback
    private void cameraPermissionCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("camera") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void startConvoyService(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            call.resolve();
            return;
        }
        String tripName = call.getString("tripName", "");
        Intent intent = new Intent(getContext(), ConvoyLocationService.class);
        intent.setAction(ConvoyLocationService.ACTION_START);
        intent.putExtra(ConvoyLocationService.EXTRA_TRIP_NAME, tripName);
        ContextCompat.startForegroundService(getContext(), intent);
        call.resolve();
    }

    @PluginMethod
    public void stopConvoyService(PluginCall call) {
        Intent intent = new Intent(getContext(), ConvoyLocationService.class);
        intent.setAction(ConvoyLocationService.ACTION_STOP);
        getContext().stopService(intent);
        call.resolve();
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        }
        KeyGenerator keyGen =
                KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec =
                new KeyGenParameterSpec.Builder(
                                KEY_ALIAS,
                                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256)
                        .build();
        keyGen.init(spec);
        return keyGen.generateKey();
    }

    private String encryptWithKeystore(String plain) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        byte[] iv = cipher.getIV();
        byte[] ciphertext = cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(iv, Base64.NO_WRAP)
                + ":"
                + Base64.encodeToString(ciphertext, Base64.NO_WRAP);
    }

    private String decryptWithKeystore(String payload) throws Exception {
        String[] parts = payload.split(":", 2);
        if (parts.length != 2) throw new IllegalArgumentException("Invalid cipher payload");
        byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
        byte[] ciphertext = Base64.decode(parts[1], Base64.NO_WRAP);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
        byte[] plain = cipher.doFinal(ciphertext);
        return new String(plain, StandardCharsets.UTF_8);
    }
}
