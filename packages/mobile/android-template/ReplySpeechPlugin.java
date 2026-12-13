package ai.trapgaint.mobile.runtime;

import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

@CapacitorPlugin(name = "ReplySpeech")
public class ReplySpeechPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private Playback active;
    private boolean paused;

    @PluginMethod
    public void available(PluginCall call) {
        Intent service = new Intent(TextToSpeech.Engine.INTENT_ACTION_TTS_SERVICE);
        boolean installed = !getContext().getPackageManager().queryIntentServices(service, 0).isEmpty();
        call.resolve(new JSObject().put("available", installed));
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.trim().isEmpty()) {
            call.reject("A reply is required for read aloud");
            return;
        }
        main.post(() -> {
            if (paused) {
                call.resolve();
                return;
            }
            finish(null);
            Playback playback = new Playback(call, text);
            active = playback;
            try {
                // Some engines report initialization failure inside their constructor.
                playback.engine = new TextToSpeech(getContext().getApplicationContext(),
                    status -> main.post(() -> playback.initialized(status)));
            } catch (RuntimeException error) {
                finish("System text-to-speech could not start");
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        main.post(() -> {
            finish(null);
            call.resolve();
        });
    }

    @Override
    protected void handleOnResume() {
        paused = false;
    }

    @Override
    protected void handleOnPause() {
        paused = true;
        finish(null);
    }

    @Override
    protected void handleOnDestroy() {
        paused = true;
        finish(null);
    }

    private void finish(String error) {
        Playback playback = active;
        if (playback == null) return;
        active = null;
        if (playback.engine != null) playback.engine.shutdown();
        if (error != null) {
            playback.call.reject(error);
            return;
        }
        playback.call.resolve();
    }

    private final class Playback extends UtteranceProgressListener {
        final PluginCall call;
        final String text;
        TextToSpeech engine;
        int offset;

        Playback(PluginCall call, String text) {
            this.call = call;
            this.text = text;
        }

        void initialized(int status) {
            if (active != this) return;
            if (status != TextToSpeech.SUCCESS) {
                finish("System text-to-speech is unavailable");
                return;
            }
            String lang = call.getString("lang");
            if (lang != null && !lang.isEmpty()
                && engine.setLanguage(Locale.forLanguageTag(lang)) < TextToSpeech.LANG_AVAILABLE) {
                finish("No system voice is available for this language");
                return;
            }
            engine.setOnUtteranceProgressListener(this);
            next();
        }

        void next() {
            if (offset == text.length()) {
                finish(null);
                return;
            }
            int end = chunkEnd(text, offset);
            String chunk = text.substring(offset, end);
            offset = end;
            if (engine.speak(chunk, TextToSpeech.QUEUE_ADD, null, Integer.toString(end)) != TextToSpeech.SUCCESS) {
                finish("System text-to-speech could not read this reply");
            }
        }

        // Binder callbacks can arrive after a stop, replacement or the next chunk.
        boolean current(String id) {
            return active == this && Integer.toString(offset).equals(id);
        }

        @Override
        public void onStart(String id) {}

        @Override
        public void onDone(String id) {
            main.post(() -> {
                if (current(id)) next();
            });
        }

        @Override
        public void onError(String id) {
            main.post(() -> {
                if (current(id)) finish("System text-to-speech could not read this reply");
            });
        }

        @Override
        public void onStop(String id, boolean interrupted) {
            main.post(() -> {
                if (current(id)) finish(null);
            });
        }
    }

    private static int chunkEnd(String text, int start) {
        int end = start + Math.min(TextToSpeech.getMaxSpeechInputLength(), text.length() - start);
        if (end == text.length()) return end;
        for (int i = end; i > start; i--) {
            if (Character.isWhitespace(text.charAt(i - 1))) return i;
        }
        if (Character.isSurrogatePair(text.charAt(end - 1), text.charAt(end))) return end - 1;
        return end;
    }
}
