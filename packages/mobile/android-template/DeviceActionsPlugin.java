package ai.trapgaint.mobile.runtime;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.pdf.PdfDocument;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.AlarmClock;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.StaticLayout;
import android.text.TextPaint;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Foreground actions requested from the chat UI. Android owns all export destinations. */
@CapacitorPlugin(name = "DeviceActions")
public class DeviceActionsPlugin extends Plugin {
    private static final int WIDTH = 595, HEIGHT = 842, MARGIN = 48;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private StaticLayout layout;
    private List<Integer> pages;
    private ParcelFileDescriptor download;

    @PluginMethod
    public void openAlarm(PluginCall call) {
        Integer hour = call.getInt("hour");
        Integer minute = call.getInt("minute");
        String label = call.getString("label");
        if (!DeviceActions.validAlarm(hour, minute, label)) {
            call.reject("INVALID_ALARM", "INVALID_ALARM");
            return;
        }
        Intent alarm = new Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, hour.intValue())
            .putExtra(AlarmClock.EXTRA_MINUTES, minute.intValue())
            .putExtra(AlarmClock.EXTRA_SKIP_UI, false);
        if (label != null && !label.trim().isEmpty()) alarm.putExtra(AlarmClock.EXTRA_MESSAGE, label.trim());
        getActivity().runOnUiThread(() -> {
            if (!bridge.getApp().isActive()) {
                call.reject("APP_INACTIVE", "APP_INACTIVE");
                return;
            }
            try {
                getActivity().startActivity(alarm);
                // Clock owns the result. A successful launch cannot confirm the alarm was saved.
                call.resolve();
            } catch (RuntimeException unavailable) {
                call.reject("ALARM_UNAVAILABLE", "ALARM_UNAVAILABLE");
            }
        });
    }

    @PluginMethod
    public void saveDownload(PluginCall call) {
        io.execute(() -> {
            if (layout != null || download != null) {
                call.reject("DOWNLOAD_BUSY", "DOWNLOAD_BUSY");
                return;
            }
            try {
                File source = DeviceActions.download(getContext().getFilesDir(), call.getString("filepath"), call.getInt("bytes"));
                // Keep the approved file open while the picker is visible. Never reopen a replaced path.
                download = ParcelFileDescriptor.open(source, ParcelFileDescriptor.MODE_READ_ONLY);
                checkDownload(call);
                Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(DeviceActions.downloadMime(call.getString("mime")))
                    .putExtra(Intent.EXTRA_TITLE, source.getName());
                getActivity().runOnUiThread(() -> {
                    try {
                        if (!bridge.getApp().isActive()) throw new IllegalStateException();
                        startActivityForResult(call, picker, "downloadDestination");
                    } catch (RuntimeException unavailable) {
                        io.execute(this::clearDownload);
                        call.reject("DOWNLOAD_UNAVAILABLE", "DOWNLOAD_UNAVAILABLE");
                    }
                });
            } catch (IOException | ErrnoException | RuntimeException error) {
                clearDownload();
                call.reject("INVALID_DOWNLOAD", "INVALID_DOWNLOAD");
            }
        });
    }

    private void checkDownload(PluginCall call) throws IOException, ErrnoException {
        if (download == null) throw new IOException();
        StructStat file = Os.fstat(download.getFileDescriptor());
        if (!OsConstants.S_ISREG(file.st_mode) || file.st_nlink != 1 || file.st_size != call.getInt("bytes")
                || !Os.readlink("/proc/self/fd/" + download.getFd()).equals(call.getString("filepath"))) throw new IOException();
    }

    @ActivityCallback
    private void downloadDestination(PluginCall call, ActivityResult result) {
        io.execute(() -> {
            try {
                if (call == null) return;
                if (result.getResultCode() == Activity.RESULT_CANCELED) {
                    call.resolve(new JSObject().put("saved", false));
                    return;
                }
                Uri uri = result.getData() == null ? null : result.getData().getData();
                if (result.getResultCode() != Activity.RESULT_OK || uri == null
                        || !"content".equals(uri.getScheme())) throw new IOException();
                checkDownload(call);
                try (InputStream input = new ParcelFileDescriptor.AutoCloseInputStream(download);
                     OutputStream output = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                    if (output == null) throw new IOException();
                    DeviceActions.copyDownload(input, output, call.getInt("bytes"));
                }
                call.resolve(new JSObject().put("saved", true));
            } catch (IOException | ErrnoException | RuntimeException error) {
                if (call != null) call.reject("DOWNLOAD_FAILED", "DOWNLOAD_FAILED");
            } finally {
                clearDownload();
            }
        });
    }

    private void clearDownload() {
        if (download == null) return;
        try {
            download.close();
        } catch (IOException ignored) {
        } finally {
            download = null;
        }
    }

    @PluginMethod
    public void savePdf(PluginCall call) {
        io.execute(() -> {
            if (layout != null || download != null) {
                call.reject("PDF_BUSY", "PDF_BUSY");
                return;
            }
            // Measure before launching the picker to avoid creating an empty file for an oversized document.
            if (!preparePdf(call)) return;
            Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/pdf")
                .putExtra(Intent.EXTRA_TITLE, DeviceActions.filename(call.getString("title")));
            getActivity().runOnUiThread(() -> {
                try {
                    if (!bridge.getApp().isActive()) throw new IllegalStateException();
                    startActivityForResult(call, picker, "destination");
                } catch (RuntimeException unavailable) {
                    io.execute(this::clear);
                    call.reject("PDF_UNAVAILABLE", "PDF_UNAVAILABLE");
                }
            });
        });
    }

    private boolean preparePdf(PluginCall call) {
        String title = call.getString("title");
        String content = call.getString("content");
        if (!DeviceActions.validPdf(title, content)) {
            call.reject("INVALID_PDF", "INVALID_PDF");
            return false;
        }
        try {
            StaticLayout text = layout(title.trim(), content);
            pages = DeviceActions.pageEnds(text.getLineCount(), text::getLineTop, HEIGHT - MARGIN * 2);
            layout = text;
            return true;
        } catch (IllegalArgumentException tooLong) {
            call.reject("PDF_TOO_LONG", "PDF_TOO_LONG");
        } catch (RuntimeException error) {
            call.reject("PDF_FAILED", "PDF_FAILED");
        }
        return false;
    }

    private static StaticLayout layout(String title, String content) {
        SpannableString text = new SpannableString(title + "\n\n" + content.replace("\r\n", "\n").replace('\r', '\n'));
        text.setSpan(new StyleSpan(Typeface.BOLD), 0, title.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        text.setSpan(new RelativeSizeSpan(1.6f), 0, title.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        TextPaint paint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        paint.setTextSize(12);
        StaticLayout.Builder builder = StaticLayout.Builder.obtain(text, 0, text.length(), paint, WIDTH - MARGIN * 2)
            .setLineSpacing(2, 1.15f);
        if (Build.VERSION.SDK_INT >= 28) builder.setUseLineSpacingFromFallbacks(true);
        return builder.build();
    }

    @ActivityCallback
    private void destination(PluginCall call, ActivityResult result) {
        io.execute(() -> {
            try {
                if (call == null) return;
                if (result.getResultCode() == Activity.RESULT_CANCELED) {
                    call.resolve(new JSObject().put("saved", false));
                    return;
                }
                Uri uri = result.getData() == null ? null : result.getData().getData();
                if (result.getResultCode() != Activity.RESULT_OK || uri == null
                        || !"content".equals(uri.getScheme())) throw new IOException();
                // After activity recreation Capacitor restores the call arguments, but the measured layout is gone.
                if (layout == null && !preparePdf(call)) return;
                PdfDocument document = new PdfDocument();
                try {
                    render(document);
                    try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                        if (out == null) throw new IOException();
                        document.writeTo(out);
                    }
                } finally {
                    document.close();
                }
                call.resolve(new JSObject().put("saved", true));
            } catch (IOException | RuntimeException error) {
                if (call != null) call.reject("PDF_FAILED", "PDF_FAILED");
            } finally {
                clear();
            }
        });
    }

    private void render(PdfDocument document) {
        Paint footer = new Paint(Paint.ANTI_ALIAS_FLAG);
        footer.setColor(0xff666666);
        footer.setTextSize(9);
        footer.setTextAlign(Paint.Align.CENTER);
        int top = 0;
        for (int index = 0; index < pages.size(); index++) {
            int bottom = layout.getLineTop(pages.get(index));
            PdfDocument.Page page = document.startPage(new PdfDocument.PageInfo.Builder(WIDTH, HEIGHT, index + 1).create());
            try {
                Canvas canvas = page.getCanvas();
                canvas.save();
                canvas.translate(MARGIN, MARGIN - top);
                canvas.clipRect(0, top, WIDTH - MARGIN * 2, bottom);
                layout.draw(canvas);
                canvas.restore();
                canvas.drawText((index + 1) + " / " + pages.size(), WIDTH / 2f, HEIGHT - 24, footer);
            } finally {
                document.finishPage(page);
            }
            top = bottom;
        }
    }

    private void clear() {
        layout = null;
        pages = null;
    }

    @Override
    protected void handleOnDestroy() {
        io.execute(this::clear);
        io.execute(this::clearDownload);
        io.shutdown();
    }
}
