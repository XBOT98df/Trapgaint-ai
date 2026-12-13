package ai.trapgaint.mobile.runtime;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/** Stages a verified GitHub release for Android's interactive package installer. */
@CapacitorPlugin(name = "AppUpdates")
public class AppUpdatesPlugin extends Plugin {
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private AppUpdate ready;

    @PluginMethod
    public void check(PluginCall call) {
        io.execute(() -> {
            try {
                JSONObject release = new JSONObject(AppUpdate.latest());
                JSONArray assets = release.getJSONArray("assets");
                JSONArray apks = new JSONArray();
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject asset = assets.getJSONObject(i);
                    if (AppUpdate.ASSET.equals(asset.optString("name"))) {
                        apks.put(new JSONObject(asset, new String[]{"name", "state", "size", "digest", "browser_download_url"}));
                    }
                }
                JSONObject result = new JSONObject(release, new String[]{"tag_name", "draft", "prerelease"});
                call.resolve(new JSObject().put("release", result.put("assets", apks)));
            } catch (Exception e) {
                call.reject("CHECK_FAILED", "CHECK_FAILED");
            }
        });
    }

    @PluginMethod
    public void download(PluginCall call) {
        io.execute(() -> {
            ready = null;
            File pending = null;
            try {
                AppUpdate update = new AppUpdate(call.getString("version"), call.getString("sha256"), call.getInt("size", 0));
                File apk = archive(update);
                File dir = apk.getParentFile();
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
                File[] stale = dir.listFiles();
                if (stale != null) for (File file : stale) if (!file.equals(apk)) file.delete();
                // Returning from Android settings may recreate the app. Reuse the cache only for this exact digest.
                if (apk.isFile()) {
                    try {
                        update.verify(apk);
                    } catch (IOException | SecurityException invalid) {
                        if (!apk.delete()) throw new IOException();
                    }
                }
                if (!apk.isFile()) {
                    pending = File.createTempFile("update-", ".apk", dir);
                    update.download(pending, this::progress);
                    if (!pending.renameTo(apk)) throw new IOException();
                }
                if (!compatible(apk, update)) {
                    apk.delete();
                    throw new SecurityException();
                }
                ready = update;
                progress(100);
                call.resolve();
            } catch (SecurityException | IllegalArgumentException e) {
                call.reject("VERIFY_FAILED", "VERIFY_FAILED");
            } catch (Exception e) {
                call.reject("DOWNLOAD_FAILED", "DOWNLOAD_FAILED");
            } finally {
                if (pending != null) pending.delete();
            }
        });
    }

    private File archive(AppUpdate update) {
        return new File(getContext().getCacheDir(), "app-updates/" + update.sha256 + ".apk");
    }

    private void progress(int percent) {
        notifyListeners("progress", new JSObject().put("percent", percent));
    }

    @SuppressWarnings("deprecation")
    private boolean compatible(File file, AppUpdate update) throws PackageManager.NameNotFoundException {
        PackageManager pm = getContext().getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo installed = pm.getPackageInfo(getAppId(), flags);
        PackageInfo apk = pm.getPackageArchiveInfo(file.getPath(), flags);
        if (apk == null || !installed.packageName.equals(apk.packageName) || !update.version.equals(apk.versionName)
                || !update.newerThan(installed.versionName)
                || PackageInfoCompat.getLongVersionCode(apk) <= PackageInfoCompat.getLongVersionCode(installed)) return false;

        Signature[] current = signers(installed);
        return current != null && current.length > 0 && Arrays.equals(current, signers(apk));
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT < 28) return info.signatures;
        return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
    }

    @PluginMethod
    public void install(PluginCall call) {
        io.execute(() -> {
            try {
                if (ready == null || !ready.version.equals(call.getString("version"))) throw new SecurityException();
                File apk = archive(ready);
                ready.verify(apk);
                if (!compatible(apk, ready)) throw new SecurityException();
                getActivity().runOnUiThread(() -> openInstaller(call, apk));
            } catch (Exception e) {
                ready = null;
                call.reject("VERIFY_FAILED", "VERIFY_FAILED");
            }
        });
    }

    private void openInstaller(PluginCall call, File apk) {
        try {
            if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getAppId()));
                startActivityForResult(call, settings, "installPermission");
                return;
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getAppId() + ".fileprovider", apk);
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
            call.resolve(new JSObject().put("status", "opened"));
        } catch (RuntimeException e) {
            call.reject("INSTALL_FAILED", "INSTALL_FAILED");
        }
    }

    @ActivityCallback
    private void installPermission(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            call.resolve(new JSObject().put("status", "permission"));
            return;
        }
        // Settings has no reliable result code. Check the grant and reverify the file after returning.
        install(call);
    }

    @Override
    protected void handleOnDestroy() {
        io.shutdownNow();
    }
}
