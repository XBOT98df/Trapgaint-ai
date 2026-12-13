package ai.trapgaint.mobile;

import ai.trapgaint.mobile.runtime.AppUpdatesPlugin;
import ai.trapgaint.mobile.runtime.DeviceActionsPlugin;
import ai.trapgaint.mobile.runtime.EmbeddedServerPlugin;
import ai.trapgaint.mobile.runtime.ExportDocumentPlugin;
import ai.trapgaint.mobile.runtime.ReplySpeechPlugin;
import ai.trapgaint.mobile.runtime.SystemDictationPlugin;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ShortcutManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;
import android.widget.RemoteViews;
import androidx.appcompat.content.res.AppCompatResources;
import androidx.core.graphics.ColorUtils;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Collections;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        if (getPackageName().equals("ai.trapgaint.mobile")) registerPlugin(AppUpdatesPlugin.class);
        registerPlugin(DeviceActionsPlugin.class);
        registerPlugin(EmbeddedServerPlugin.class);
        registerPlugin(ExportDocumentPlugin.class);
        registerPlugin(ReplySpeechPlugin.class);
        registerPlugin(SystemDictationPlugin.class);
        registerPlugin(SystemBars.class);
        super.onCreate(savedInstanceState);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        enterFullscreen();
        // Keep the launch mark visible until the WebView paints its own themed surface.
        if (bridge != null) {
            bridge.getWebView().setBackgroundColor(getColor(R.color.trapgaint_launch_canvas));
            bridge.getWebView().setForeground(AppCompatResources.getDrawable(this, R.drawable.trapgaint_startup));
        }
        // A swipe temporarily overlays the bars. Only permanent obstructions and the keyboard
        // should move the WebView, including its portalled menus and message field.
        View content = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            Insets safe = insets.getInsets(WindowInsetsCompat.Type.captionBar()
                | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(content);

        // Android keeps dynamic shortcuts when updating directly from 1.0.5.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1) {
            ShortcutManager shortcuts = getSystemService(ShortcutManager.class);
            if (shortcuts != null) {
                try {
                    shortcuts.disableShortcuts(Collections.singletonList("thinking"));
                } catch (IllegalStateException | SecurityException ignored) {
                    // The launcher can be unavailable while the profile is locked.
                }
            }
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) enterFullscreen();
    }

    private void enterFullscreen() {
        Window window = getWindow();
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsetsCompat.Type.systemBars());
    }

    // Some launchers put a solid plate under every application icon. A widget can keep the
    // original alpha channel while opening the same task as a normal tap on the app icon.
    public static class LauncherIcon extends AppWidgetProvider {
        @Override
        public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
            Intent launch = Intent.makeMainActivity(new ComponentName(context, MainActivity.class))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.trapgaint_launcher_widget);
            views.setOnClickPendingIntent(R.id.trapgaint_launch,
                PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE));
            manager.updateAppWidget(ids, views);
        }
    }

    @CapacitorPlugin(name = "WorkbenchSystemBars")
    public static class SystemBars extends Plugin {
        @PluginMethod
        public void setTheme(PluginCall call) {
            boolean dark = Boolean.TRUE.equals(call.getBoolean("dark"));
            boolean dimmed = Boolean.TRUE.equals(call.getBoolean("dimmed"));
            getActivity().runOnUiThread(() -> {
                Window window = getActivity().getWindow();
                int canvas = getActivity().getColor(dark ? R.color.trapgaint_canvas_dark : R.color.trapgaint_canvas_light);
                int color = dimmed ? ColorUtils.blendARGB(canvas, Color.BLACK, 0.4f) : canvas;
                WebView webView = getBridge().getWebView();
                if (webView.getForeground() != null) {
                    webView.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                        @Override public void onComplete(long requestId) {
                            webView.setForeground(null);
                        }
                    });
                }
                getActivity().findViewById(android.R.id.content).setBackgroundColor(color);
                window.setStatusBarColor(color);
                window.setNavigationBarColor(color);
                WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
                bars.setAppearanceLightStatusBars(!dark);
                bars.setAppearanceLightNavigationBars(!dark);
                call.resolve();
            });
        }
    }
}
