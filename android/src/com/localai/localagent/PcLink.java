package com.localai.localagent;

import android.content.Context;
import android.net.Uri;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Locale;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Talking to the PC: addresses, the PC's key, pairing and the hello check.
 *
 * pair() and hello() block on the network (15 second timeouts); call them off
 * the UI thread. They throw Failure with a message for the start screen.
 */
final class PcLink {
    private static final int TIMEOUT_MS = 15000;
    private static final int MAX_ANSWER_BYTES = 64 * 1024;
    private static final String HELLO_PREFIX = "localagent-hello|";
    /** DER of a SubjectPublicKeyInfo for P-256, up to the 65-byte point. */
    private static final byte[] P256_SPKI_HEADER =
            hex("3059301306072a8648ce3d020106082a8648ce3d030107034200");
    /** Plain host names and bracketed IPv6 only, as the WebView spells them. */
    private static final Pattern HOST = Pattern.compile("[a-z0-9.-]+|\\[[0-9a-f:.]+\\]");
    private static final SecureRandom RANDOM = new SecureRandom();

    private PcLink() {}

    /** A failed step, with the start screen message as a string resource. */
    static final class Failure extends Exception {
        private final int text;
        private final int detail; // a string resource that is the only argument, or 0
        private final Object[] args;

        Failure(int text, Object... args) {
            this(text, 0, args);
        }

        private Failure(int text, int detail, Object[] args) {
            super("Nekuro failure " + text);
            this.text = text;
            this.detail = detail;
            this.args = args;
        }

        static Failure withDetail(int text, int detail) {
            return new Failure(text, detail, new Object[0]);
        }

        String describe(Context context) {
            if (detail != 0) return context.getString(text, context.getString(detail));
            return context.getString(text, args);
        }
    }

    /** What /api/pair gives a newly paired phone. */
    static final class Pairing {
        final String deviceId;
        final String secret;

        Pairing(String deviceId, String secret) {
            this.deviceId = deviceId;
            this.secret = secret;
        }
    }

    private static final class Answer {
        final int status;
        final JSONObject json; // null when the body is not a JSON object

        Answer(int status, JSONObject json) {
            this.status = status;
            this.json = json;
        }
    }

    // ------------------------------------------------------------ addresses

    /**
     * The origin of an http(s) address: scheme://host[:port], lower case, no
     * path, no trailing slash, no default port. Null for anything else,
     * including user info and odd encodings the WebView might read another way.
     */
    static String originOf(String url) {
        if (url == null) return null;
        Uri uri = Uri.parse(url.trim());
        String scheme = uri.getScheme();
        if (scheme == null || !uri.isHierarchical()) return null;
        scheme = scheme.toLowerCase(Locale.ROOT);
        if (!scheme.equals("https") && !scheme.equals("http")) return null;
        String authority = uri.getEncodedAuthority();
        String host = uri.getHost();
        if (authority == null || host == null) return null;
        int port = uri.getPort();
        if (!authority.equals(port == -1 ? host : host + ":" + port)) return null;
        host = host.toLowerCase(Locale.ROOT);
        if (!HOST.matcher(host).matches()) return null;
        boolean defaultPort = port == -1
                || (port == 443 && scheme.equals("https"))
                || (port == 80 && scheme.equals("http"));
        return scheme + "://" + host + (defaultPort ? "" : ":" + port);
    }

    // ------------------------------------------------------------ the PC's key

    /**
     * The PC's public key from the k of a pairing link: base64url of the
     * uncompressed P-256 point (65 bytes, 0x04 first). Null when it is not one.
     */
    static PublicKey parseKey(String k) {
        if (k == null || k.isEmpty()) return null;
        try {
            byte[] point = Base64.decode(k, Base64.URL_SAFE | Base64.NO_WRAP);
            if (point.length != 65 || point[0] != 0x04) return null;
            byte[] der = new byte[P256_SPKI_HEADER.length + point.length];
            System.arraycopy(P256_SPKI_HEADER, 0, der, 0, P256_SPKI_HEADER.length);
            System.arraycopy(point, 0, der, P256_SPKI_HEADER.length, point.length);
            return KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(der));
        } catch (IllegalArgumentException | GeneralSecurityException e) {
            return null;
        }
    }

    // ------------------------------------------------------------ calls

    /** POST /api/pair with the one-time code; the PC answers with this phone's id and secret. */
    static Pairing pair(String origin, String code, String name) throws Failure {
        Answer answer = post(origin + "/api/pair", json("code", code, "name", name));
        if (answer.json == null) throw unexpected(answer);
        if (answer.status != 200 || !answer.json.optBoolean("ok", false)) {
            throw new Failure(R.string.err_pair_failed, reason(answer));
        }
        String deviceId = answer.json.optString("deviceId", "");
        String secret = answer.json.optString("secret", "");
        if (deviceId.isEmpty() || secret.isEmpty()) throw unexpected(answer);
        return new Pairing(deviceId, secret);
    }

    /**
     * Proves that origin is the paired PC before anything secret goes there:
     * the PC signs a fresh random nonce together with the origin it was
     * reached at, and the signature must check out with the stored key.
     */
    static void hello(String origin, String pcKey) throws Failure {
        PublicKey key = parseKey(pcKey);
        if (key == null) throw new Failure(R.string.err_not_paired);
        byte[] raw = new byte[32];
        RANDOM.nextBytes(raw);
        String nonce = Base64.encodeToString(raw, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);

        Answer answer = post(origin + "/api/hello", json("nonce", nonce, "origin", origin));
        if (answer.json != null && !answer.json.optBoolean("ok", false)) {
            throw new Failure(R.string.err_refused, reason(answer));
        }
        if (answer.status != 200 || answer.json == null) throw unexpected(answer);
        String signature = answer.json.optString("signature", "");
        if (!verify(key, HELLO_PREFIX + nonce + "|" + origin, signature)) {
            throw new Failure(R.string.err_not_your_pc);
        }
    }

    private static boolean verify(PublicKey key, String message, String signatureBase64) {
        try {
            byte[] der = Base64.decode(signatureBase64, Base64.DEFAULT);
            if (der.length == 0) return false;
            Signature check = Signature.getInstance("SHA256withECDSA");
            check.initVerify(key);
            check.update(message.getBytes(StandardCharsets.UTF_8));
            return check.verify(der);
        } catch (IllegalArgumentException | GeneralSecurityException e) {
            return false;
        }
    }

    // ------------------------------------------------------------ HTTP

    private static Answer post(String url, JSONObject body) throws Failure {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setInstanceFollowRedirects(false); // a redirect is not the PC's answer
            connection.setUseCaches(false);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Accept", "application/json");
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(bytes);
            }
            int status = connection.getResponseCode();
            InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            return new Answer(status, parseObject(readAll(in)));
        } catch (SocketTimeoutException e) {
            throw Failure.withDetail(R.string.err_network, R.string.err_timeout);
        } catch (IOException e) {
            String message = e.getMessage();
            throw new Failure(R.string.err_network,
                    message == null || message.isEmpty() ? e.getClass().getSimpleName() : message);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String readAll(InputStream in) throws IOException {
        if (in == null) return "";
        try (InputStream stream = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while ((n = stream.read(buffer)) != -1) {
                out.write(buffer, 0, n);
                if (out.size() > MAX_ANSWER_BYTES) throw new IOException("the answer is too long");
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static JSONObject parseObject(String text) {
        try {
            return new JSONObject(text);
        } catch (JSONException e) {
            return null;
        }
    }

    private static JSONObject json(String... keysAndValues) {
        JSONObject object = new JSONObject();
        try {
            for (int i = 0; i + 1 < keysAndValues.length; i += 2) {
                object.put(keysAndValues[i], keysAndValues[i + 1]);
            }
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        return object;
    }

    private static String reason(Answer answer) {
        String reason = answer.json == null ? "" : answer.json.optString("reason", "").trim();
        return reason.isEmpty() ? "HTTP " + answer.status : reason;
    }

    private static Failure unexpected(Answer answer) {
        return new Failure(R.string.err_answer, answer.status);
    }

    private static byte[] hex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        }
        return out;
    }
}
