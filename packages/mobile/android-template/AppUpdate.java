package ai.trapgaint.mobile.runtime;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.function.IntConsumer;
import javax.net.ssl.HttpsURLConnection;

/** Public production feed only. The WebView never supplies a URL or a destination path. */
final class AppUpdate {
    static final String ASSET = "trapgaint-android-arm64.apk";
    private static final String REPO = "XBOT98df/Trapgaint-updates";
    private static final String VERSION = "(?:0|[1-9][0-9]{0,8})(?:\\.(?:0|[1-9][0-9]{0,8})){2}";
    private static final int MAX_METADATA = 1024 * 1024;
    final String version;
    final String sha256;
    final int size;

    AppUpdate(String version, String sha256, int size) {
        if (version == null || !version.matches(VERSION) || sha256 == null || !sha256.matches("[0-9a-f]{64}")
                || size <= 0 || size > 512 * 1024 * 1024) throw new IllegalArgumentException();
        this.version = version;
        this.sha256 = sha256;
        this.size = size;
    }

    boolean newerThan(String installed) {
        if (installed == null || !installed.matches(VERSION)) return false;
        String[] next = version.split("\\.");
        String[] current = installed.split("\\.");
        for (int i = 0; i < next.length; i++) {
            int delta = Integer.parseInt(next[i]) - Integer.parseInt(current[i]);
            if (delta != 0) return delta > 0;
        }
        return false;
    }

    static String latest() throws IOException {
        URL url = new URL("https://api.github.com/repos/" + REPO + "/releases/latest");
        HttpsURLConnection response = open(url, false);
        try (InputStream in = response.getInputStream()) {
            ByteArrayOutputStream json = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int count;
            while ((count = in.read(buffer)) != -1) {
                if (json.size() + count > MAX_METADATA) throw new IOException();
                json.write(buffer, 0, count);
            }
            return json.toString(StandardCharsets.UTF_8.name());
        } finally {
            response.disconnect();
        }
    }

    void download(File target, IntConsumer progress) throws IOException, NoSuchAlgorithmException {
        URL url = new URL("https://github.com/" + REPO + "/releases/download/v" + version + "/" + ASSET);
        HttpsURLConnection response = open(url, true);
        try (InputStream in = response.getInputStream(); FileOutputStream out = new FileOutputStream(target)) {
            long length = response.getContentLengthLong();
            if (length != -1 && length != size) throw new SecurityException();
            verify(in, out, progress);
        } finally {
            response.disconnect();
        }
    }

    void verify(File file) throws IOException, NoSuchAlgorithmException {
        try (InputStream in = new FileInputStream(file)) {
            verify(in, null, null);
        }
    }

    // Check the bytes as they arrive and check the cache again before granting an install URI.
    void verify(InputStream in, OutputStream out, IntConsumer progress) throws IOException, NoSuchAlgorithmException {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[65536];
        int received = 0;
        int previous = 0;
        int count;
        while ((count = in.read(buffer)) != -1) {
            if (Thread.currentThread().isInterrupted()) throw new IOException();
            received += count;
            if (received > size) throw new SecurityException();
            digest.update(buffer, 0, count);
            if (out != null) out.write(buffer, 0, count);
            int percent = (int) (100L * received / size);
            if (progress != null && percent > previous && percent < 100) {
                progress.accept(percent);
                previous = percent;
            }
        }
        String actual = String.format(Locale.ROOT, "%064x", new BigInteger(1, digest.digest()));
        if (received != size || !sha256.equals(actual)) throw new SecurityException();
    }

    private static HttpsURLConnection open(URL url, boolean asset) throws IOException {
        for (int redirects = 0; redirects <= 3; redirects++) {
            HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(asset ? 30000 : 15000);
            connection.setRequestProperty("User-Agent", "TrapGaint-Android");
            connection.setRequestProperty("Accept", asset ? "application/octet-stream" : "application/vnd.github+json");
            connection.setRequestProperty("Accept-Encoding", "identity");
            int status = -1;
            try {
                status = connection.getResponseCode();
                if (status == 200) return connection;
                if (!asset || (status != 301 && status != 302 && status != 303 && status != 307 && status != 308)) {
                    throw new IOException();
                }
                url = assetRedirect(connection.getHeaderField("Location"));
            } finally {
                if (status != 200) connection.disconnect();
            }
        }
        throw new IOException();
    }

    static URL assetRedirect(String location) throws IOException {
        if (location == null) throw new IOException();
        URL url = new URL(location);
        if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null || url.getPort() != -1
                || !("release-assets.githubusercontent.com".equals(url.getHost())
                    || "objects.githubusercontent.com".equals(url.getHost())
                    || "github-releases.githubusercontent.com".equals(url.getHost()))) throw new IOException();
        return url;
    }
}
