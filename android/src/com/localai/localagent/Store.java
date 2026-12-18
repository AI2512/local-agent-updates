package com.localai.localagent;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * The pairing, kept in private SharedPreferences (no backups, see the
 * manifest): the PC's public key, this phone's device id and secret, and the
 * last address that passed the hello check. Safe to read from any thread.
 */
final class Store {
    private static final String PC_KEY = "pcKey";
    private static final String DEVICE_ID = "deviceId";
    private static final String SECRET = "secret";
    private static final String LAST_URL = "lastUrl";

    private final SharedPreferences prefs;

    Store(Context context) {
        prefs = context.getSharedPreferences("pairing", Context.MODE_PRIVATE);
    }

    /** The PC's P-256 public point, base64url; null when not paired. */
    String pcKey() {
        return get(PC_KEY);
    }

    String deviceId() {
        return get(DEVICE_ID);
    }

    String secret() {
        return get(SECRET);
    }

    /** The last origin that proved to be the PC; null when there is none. */
    String lastUrl() {
        return get(LAST_URL);
    }

    boolean isPaired() {
        return pcKey() != null && deviceId() != null && secret() != null;
    }

    /** Replaces the whole pairing at once, written to disk before it returns. */
    void savePairing(String pcKey, String deviceId, String secret, String url) {
        prefs.edit()
                .putString(PC_KEY, pcKey)
                .putString(DEVICE_ID, deviceId)
                .putString(SECRET, secret)
                .putString(LAST_URL, url)
                .commit();
    }

    void setLastUrl(String url) {
        prefs.edit().putString(LAST_URL, url).apply();
    }

    void clear() {
        prefs.edit().clear().commit();
    }

    private String get(String key) {
        String value = prefs.getString(key, null);
        return value == null || value.isEmpty() ? null : value;
    }
}
