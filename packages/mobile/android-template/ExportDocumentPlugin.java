package ai.trapgaint.mobile.runtime;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Stage one document in private cache, then let the user select its destination. */
@CapacitorPlugin(name = "ExportDocument")
public class ExportDocumentPlugin extends Plugin {
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private File staged;

    @PluginMethod
    public void begin(PluginCall call) {
        io.execute(() -> {
            try {
                if (staged != null) throw new IOException("An export is already in progress");
                File dir = new File(getContext().getCacheDir(), "document-export");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Could not stage export");
                // A process killed before finish/discard leaves only its private staging file.
                File[] stale = dir.listFiles();
                if (stale != null) for (File file : stale) file.delete();
                staged = File.createTempFile("export-", ".json", dir);
                call.resolve(new JSObject().put("id", staged.getName()));
            } catch (IOException error) {
                call.reject(error.getMessage());
            }
        });
    }

    @PluginMethod
    public void append(PluginCall call) {
        io.execute(() -> {
            if (!active(call)) return;
            String chunk = call.getString("chunk");
            if (chunk == null || chunk.length() > 262144) {
                call.reject("Invalid export chunk");
                return;
            }
            try (FileOutputStream out = new FileOutputStream(staged, true)) {
                out.write(Base64.decode(chunk, Base64.DEFAULT));
                call.resolve();
            } catch (IOException | IllegalArgumentException error) {
                call.reject(error.getMessage());
            }
        });
    }

    @PluginMethod
    public void finish(PluginCall call) {
        io.execute(() -> {
            if (!active(call)) return;
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/json")
                .putExtra(Intent.EXTRA_TITLE, call.getString("filename"));
            getActivity().runOnUiThread(() -> {
                try {
                    startActivityForResult(call, intent, "destination");
                } catch (ActivityNotFoundException error) {
                    call.reject("No document picker is available");
                }
            });
        });
    }

    @ActivityCallback
    private void destination(PluginCall call, ActivityResult choice) {
        if (call == null) return;
        io.execute(() -> {
            if (!active(call)) return;
            try {
                if (choice.getResultCode() != Activity.RESULT_OK) {
                    call.resolve(new JSObject().put("saved", false));
                    return;
                }
                Uri uri = choice.getData() == null ? null : choice.getData().getData();
                if (uri == null) throw new IOException("No document was selected");
                try (FileInputStream in = new FileInputStream(staged);
                     OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                    if (out == null) throw new IOException("Could not open selected document");
                    byte[] block = new byte[65536];
                    int count;
                    while ((count = in.read(block)) != -1) out.write(block, 0, count);
                }
                call.resolve(new JSObject().put("saved", true));
            } catch (IOException | SecurityException error) {
                call.reject(error.getMessage());
            } finally {
                clear();
            }
        });
    }

    @PluginMethod
    public void discard(PluginCall call) {
        io.execute(() -> {
            if (staged != null && staged.getName().equals(call.getString("id"))) clear();
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        io.execute(this::clear);
        io.shutdown();
    }

    private boolean active(PluginCall call) {
        if (staged != null && staged.getName().equals(call.getString("id"))) return true;
        call.reject("Export is no longer active");
        return false;
    }

    private void clear() {
        if (staged != null) staged.delete();
        staged = null;
    }
}
