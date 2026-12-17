package ai.trapgaint.mobile.runtime;

import android.content.res.AssetManager;
import android.os.Build;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The native half of src/embedded-server.ts. It runs the same backend bundle the desktop sidecar
 * runs — assets/nodejs/main.js, which imports assets/nodejs/node.js — inside this app's own
 * process tree, and reports back where it listens.
 *
 * <p>The runtime is whatever Node build for Android is shipped as jniLibs/&lt;abi&gt;/libnode.so.
 * That is deliberately the whole coupling: nativeLibraryDir is the one directory an app may
 * execute a packaged binary from, so hosting the runtime as a child process needs no JNI
 * bindings and does not tie this project to one Node-for-Android distribution.
 *
 * <p>The bundle is copied out of the APK first, because a runtime cannot execute code from inside
 * a compressed archive. It is re-copied whenever the installed APK changes, so a rebuild is never
 * served a stale backend.
 *
 * <p>Nothing the runtime prints reaches the returned promise. Its output goes to logcat only; a
 * failure carries an exit code, or the backend's own error message, and never a stack — that
 * string is put on screen by the UI, and a stack would be the app's own source.
 */
@CapacitorPlugin(name = "EmbeddedServer")
public class EmbeddedServerPlugin extends Plugin {

    private static final String TAG = "TrapGaintServer";
    private static final String RUNTIME = "libnode.so";
    private static final String ASSETS = "nodejs";
    private static final String ENTRY = "main.js";
    private static final String STAMP = ".apk-stamp";
    private static final String PID = "runtime.pid";
    private static final String READY = "trapgaint-server-ready.json";

    /** A cold start unpacks 33MB and then boots the backend, so the budget is generous; the UI
     *  retries on its own and says so long before this runs out. */
    private static final long READY_TIMEOUT_MS = 180_000L;
    private static final long POLL_MS = 100L;
    private static final long LISTEN_TIMEOUT_MS = 10_000L;

    /** How long a SIGTERM gets to close the database before the process is killed outright. */
    private static final long STOP_TIMEOUT_MS = 3_000L;

    /** Where the platform keeps its trust store, newest layout first: OpenSSL reads a directory of
     *  hash-named certificates, which is exactly the format both of these are in. */
    private static final String[] CA_DIRECTORIES = {
        "/apex/com.android.conscrypt/cacerts",
        "/system/etc/security/cacerts",
    };

    /** One runtime per app process, held statically: the Activity can be rebuilt, and a second
     *  runtime would mean a second copy of the database. The single worker also serialises start
     *  against stop, so none of this state needs a lock. */
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor();
    private static Process runtime;
    private static JSObject server;
    private static int runtimePid;
    private static File pidFile;

    @PluginMethod
    public void start(PluginCall call) {
        // Plugin calls arrive on the bridge's single "CapacitorPlugins" thread, which every other
        // plugin call also queues behind, so waiting for a cold start there would stall the UI's
        // own storage and status-bar calls.
        WORKER.execute(() -> startOnWorker(call));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        WORKER.execute(() -> {
            stopOnWorker();
            call.resolve();
        });
    }

    private File personalInstructions() {
        // Global.personalInstructions resolves this path under the embedded runtime's XDG_CONFIG_HOME.
        return new File(getContext().getFilesDir(), ".config/trapgaint/desktop/personalization.json");
    }

    @PluginMethod
    public void readPersonalInstructions(PluginCall call) {
        WORKER.execute(() -> {
            try {
                String raw = readOptionalText(personalInstructions());
                JSObject result = new JSObject();
                result.put("raw", raw == null ? JSONObject.NULL : raw);
                call.resolve(result);
            } catch (IOException error) {
                call.reject(detail(error));
            }
        });
    }

    @PluginMethod
    public void writePersonalInstructions(PluginCall call) {
        WORKER.execute(() -> {
            try {
                String previous = profileValue(call, "previous");
                String next = profileValue(call, "next");
                JSObject result = new JSObject();
                result.put("saved", savePersonalInstructions(personalInstructions(), previous, next));
                call.resolve(result);
            } catch (IOException | JSONException error) {
                call.reject(detail(error));
            }
        });
    }

    private static String profileValue(PluginCall call, String field) throws JSONException {
        Object value = call.getData().get(field);
        if (value == JSONObject.NULL) return null;
        if (value instanceof String) return (String) value;
        throw new JSONException("Invalid personalization revision");
    }

    private static boolean savePersonalInstructions(File file, String previous, String next) throws IOException {
        if (!Objects.equals(previous, readOptionalText(file))) return false;
        if (Objects.equals(previous, next)) return true;
        if (next == null) {
            if (!file.delete()) throw new IOException("Could not clear personal instructions");
            return true;
        }
        File parent = file.getParentFile();
        if (!parent.isDirectory() && !parent.mkdirs()) throw new IOException("Could not open personal instructions");
        File temporary = File.createTempFile("profile-", ".tmp", parent);
        try {
            writeText(temporary, next);
            if (!Objects.equals(previous, readOptionalText(file))) return false;
            // The agent can read the profile while Settings is saving it.
            if (!temporary.renameTo(file)) throw new IOException("Could not replace personal instructions");
            return true;
        } finally {
            temporary.delete();
        }
    }

    @Override
    protected void handleOnDestroy() {
        // Killing an Android process does not take its children with it, and a runtime that
        // outlives the app would hold the database against the next launch.
        WORKER.execute(EmbeddedServerPlugin::stopOnWorker);
    }

    /** Idempotent, as the contract in src/embedded-server.ts requires: called while the runtime is
     *  live it resolves with the same details instead of starting a second one. */
    private void startOnWorker(PluginCall call) {
        if (server != null && isAlive(runtime)) {
            call.resolve(server);
            return;
        }
        File binary = new File(getContext().getApplicationInfo().nativeLibraryDir, RUNTIME);
        if (!binary.canExecute()) {
            // unavailable() rejects with code UNAVAILABLE, which src/server-ready.ts classifies as
            // permanent: retrying cannot add a runtime to a build that shipped without one.
            call.unavailable("This build has no Node runtime. Add one at jniLibs/" + abi() + "/" + RUNTIME + ", then rebuild.");
            return;
        }
        try {
            File root = stageBundle();
            File readyFile = new File(getContext().getCacheDir(), READY);
            if (readyFile.exists() && !readyFile.delete()) throw new IOException("could not clear the ready file");
            killOrphanedRuntime();
            try {
                runtime = launch(binary, root, readyFile);
            } catch (IOException unusable) {
                // The likeliest mistake with this contract is a file that is a library rather than a
                // program — nodejs-mobile ships its libnode.so for JNI — or a build for another ABI.
                // Either way the exec fails the same way, and retrying a file that cannot run is an
                // endless splash, so it is reported as permanent.
                if (!String.valueOf(unusable.getMessage()).contains("Exec format error")) throw unusable;
                call.unavailable(
                    "jniLibs/" + abi() + "/" + RUNTIME + " cannot be executed on this device."
                        + " It has to be a Node program built for " + abi() + ", not a JNI shared library."
                );
                return;
            }
            server = awaitReady(readyFile);
            call.resolve(server);
        } catch (Exception error) {
            stopOnWorker();
            call.reject(detail(error));
        }
    }

    private static void stopOnWorker() {
        Process current = runtime;
        int pid = runtimePid;
        File recorded = pidFile;
        runtime = null;
        server = null;
        runtimePid = 0;
        pidFile = null;
        // Deleted on the way out as well as on the way in: a pid left behind by a runtime this app
        // already stopped is a pid the OS is free to hand to something else.
        if (recorded != null) recorded.delete();
        if (current == null) return;
        // main.js stops the listener on SIGTERM, which lets the database close; java.lang.Process
        // .destroy() is SIGKILL on Android, so ask by pid first and only force what is left.
        if (pid > 0) android.os.Process.sendSignal(pid, 15);
        for (long waited = 0; waited < STOP_TIMEOUT_MS && isAlive(current); waited += POLL_MS) pause(POLL_MS);
        current.destroy();
    }

    private Process launch(File binary, File root, File readyFile) throws IOException {
        ProcessBuilder builder = new ProcessBuilder(binary.getAbsolutePath(), ENTRY);
        builder.directory(root);
        builder.redirectErrorStream(true);
        Map<String, String> env = builder.environment();
        // Everything the backend writes stays in private app storage: its database and the rest of
        // its state under TRAPGAINT_STATE_HOME, scratch files under TMPDIR, and anything that
        // resolves against a home directory under HOME.
        String files = getContext().getFilesDir().getAbsolutePath();
        env.put("TRAPGAINT_STATE_HOME", files);
        env.put("TRAPGAINT_READY_FILE", readyFile.getAbsolutePath());
        env.put("HOME", files);
        env.put("XDG_CONFIG_HOME", new File(files, ".config").getAbsolutePath());
        env.put("TMPDIR", getContext().getCacheDir().getAbsolutePath());
        // Shell.preferred and Shell.acceptable otherwise fall back to /bin/sh on this platform.
        env.put("SHELL", "/system/bin/sh");
        // Android hands a child process no PATH at all, and the backend shells out. jniLibs is on
        // it because that is also where any other binary this app ships — ripgrep, a pty helper —
        // has to live to be executable at all.
        String libs = getContext().getApplicationInfo().nativeLibraryDir;
        env.put("PATH", libs + ":/system/bin:/system/xbin");
        // A real Node build for Android links against libraries the platform does not have, and they
        // cannot ride in jniLibs: only files named lib*.so are extracted, and a distribution's are
        // versioned (libicuuc.so.76). They are staged as assets instead, so they land here with the
        // rest of the bundle and the linker finds them under the names DT_NEEDED asks for.
        File staged = new File(root, "lib/" + abi());
        env.put("LD_LIBRARY_PATH", staged.isDirectory() ? staged.getAbsolutePath() + ":" + libs : libs);
        // A runtime built against the system OpenSSL looks for its CA store where its own
        // distribution keeps it, which is a path that does not exist here; without this every HTTPS
        // request a provider makes fails to verify. Ignored by a build that carries its own store.
        for (String certificates : CA_DIRECTORIES) {
            if (!new File(certificates).isDirectory()) continue;
            env.put("SSL_CERT_DIR", certificates);
            break;
        }
        Process started = builder.start();
        pumpToLogcat(started);
        return started;
    }

    /** The runtime's output is a diagnostic, not a value: it goes to logcat and nowhere else. The
     *  ready line main.js prints there already has the password removed. */
    private static void pumpToLogcat(Process process) {
        Thread pump = new Thread(
            () -> {
                InputStream out = process.getInputStream();
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(out, StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) Log.i(TAG, line);
                } catch (IOException closed) {
                    // The runtime exited. startOnWorker reports that from its exit code.
                }
            },
            "trapgaint-runtime-log"
        );
        pump.setDaemon(true);
        pump.start();
    }

    /** Waits for the handshake main.js writes, then for the port itself, so start() never resolves
     *  with a server the UI's first request would miss. */
    private JSObject awaitReady(File readyFile) throws IOException, JSONException {
        long deadline = System.currentTimeMillis() + READY_TIMEOUT_MS;
        while (!readyFile.exists()) {
            if (!isAlive(runtime)) throw new IOException("the runtime stopped with code " + runtime.exitValue());
            if (System.currentTimeMillis() > deadline) {
                throw new IOException("the server did not start within " + READY_TIMEOUT_MS / 1000 + "s");
            }
            pause(POLL_MS);
        }
        JSObject payload = new JSObject(readText(readyFile));
        if ("error".equals(payload.optString("type"))) {
            // main.js writes the backend's message and its stack. Only the message is read: the UI
            // puts this on screen, and a stack would be the app's own source.
            JSONObject error = payload.optJSONObject("error");
            String message = error == null ? "" : error.optString("message");
            throw new IOException(message.isEmpty() ? "the backend did not start" : message);
        }
        String url = payload.optString("url");
        String username = payload.optString("username");
        String password = payload.optString("password");
        if (url.isEmpty() || username.isEmpty() || password.isEmpty()) {
            throw new IOException("the runtime reported a server with no address or no credentials");
        }
        awaitListening(url);
        runtimePid = payload.optInt("pid");
        if (runtimePid > 0) {
            pidFile = new File(getContext().getFilesDir(), PID);
            writeText(pidFile, Integer.toString(runtimePid));
        }
        JSObject result = new JSObject();
        result.put("url", url);
        result.put("username", username);
        result.put("password", password);
        result.put("defaultDirectory", payload.getString("defaultDirectory"));
        return result;
    }

    private static void awaitListening(String url) throws IOException {
        URI parsed = URI.create(url);
        String host = parsed.getHost() == null ? "127.0.0.1" : parsed.getHost().replace("[", "").replace("]", "");
        int port = parsed.getPort();
        if (port <= 0) throw new IOException("the runtime reported a server with no port");
        long deadline = System.currentTimeMillis() + LISTEN_TIMEOUT_MS;
        while (true) {
            try (Socket socket = new Socket()) {
                socket.connect(new InetSocketAddress(host, port), 1000);
                return;
            } catch (IOException refused) {
                if (System.currentTimeMillis() > deadline) throw new IOException("port " + port + " is not accepting connections");
                pause(POLL_MS);
            }
        }
    }

    /** A runtime cannot execute code from inside the APK, so the bundle is copied out. The stamp is
     *  the installed APK's own timestamp: it changes on every install, including a debug rebuild
     *  that keeps the same versionCode, where a version stamp would leave the old backend behind. */
    private File stageBundle() throws IOException {
        File root = new File(getContext().getFilesDir(), ASSETS);
        File stamp = new File(root, STAMP);
        String installed = Long.toString(new File(getContext().getApplicationInfo().sourceDir).lastModified());
        if (installed.equals(readText(stamp)) && new File(root, ENTRY).isFile()
                && new File(root, "setup-node.js").isFile()
                && new File(root, "npm-shell.js").isFile()
                && new File(root, "node_modules/npm/bin/npm-cli.js").isFile()
                && new File(root, "node_modules/npm/bin/npx-cli.js").isFile()) return root;
        deleteTree(root);
        if (!root.mkdirs()) throw new IOException("could not create the runtime directory");
        copyAssets(getContext().getAssets(), ASSETS, root);
        writeText(stamp, installed);
        return root;
    }

    private static void copyAssets(AssetManager assets, String path, File target) throws IOException {
        String[] children = assets.list(path);
        if (children == null || children.length == 0) {
            try (InputStream in = assets.open(path); OutputStream out = new FileOutputStream(target)) {
                copy(in, out);
            }
            return;
        }
        if (!target.isDirectory() && !target.mkdirs()) throw new IOException("could not create " + target.getName());
        for (String child : children) copyAssets(assets, path + "/" + child, new File(target, child));
    }

    /** An app the OS kills without an onDestroy leaves its runtime running, and the next launch
     *  would then put two backends on one database. The pid is the one main.js reported, and the
     *  only processes this app can have started are its own. */
    private void killOrphanedRuntime() {
        File file = new File(getContext().getFilesDir(), PID);
        String recorded = readText(file);
        file.delete();
        if (recorded == null) return;
        try {
            int pid = Integer.parseInt(recorded.trim());
            if (pid > 1) android.os.Process.killProcess(pid);
        } catch (NumberFormatException unusable) {
            // Nothing identifiable to stop.
        }
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[1 << 16];
        int read;
        while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
    }

    private static void deleteTree(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) deleteTree(child);
        }
        file.delete();
    }

    /** Null rather than an exception for a file that is not there, which is the normal first-launch
     *  case for both the stamp and the pid. */
    private static String readText(File file) {
        try {
            return readOptionalText(file);
        } catch (IOException error) {
            return null;
        }
    }

    private static String readOptionalText(File file) throws IOException {
        try (InputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            copy(in, buffer);
            return new String(buffer.toByteArray(), StandardCharsets.UTF_8);
        } catch (FileNotFoundException absent) {
            if (file.exists()) throw absent;
            return null;
        }
    }

    private static void writeText(File file, String value) throws IOException {
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(value.getBytes(StandardCharsets.UTF_8));
        }
    }

    /** Process.isAlive() requires API 26. exitValue() also works on API 24 and 25. */
    private static boolean isAlive(Process process) {
        if (process == null) return false;
        try {
            process.exitValue();
            return false;
        } catch (IllegalThreadStateException running) {
            return true;
        }
    }

    private static void pause(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }

    private static String abi() {
        String[] supported = Build.SUPPORTED_ABIS;
        return supported == null || supported.length == 0 ? "arm64-v8a" : supported[0];
    }

    /** An exception's own message and never its stack: this is the string the UI puts on screen. */
    private static String detail(Exception error) {
        String message = error.getMessage();
        if (message == null || message.trim().isEmpty()) return error.getClass().getSimpleName();
        return message.trim();
    }
}
