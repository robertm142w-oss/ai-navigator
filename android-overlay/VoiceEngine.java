package com.robertm142w.theword;
import java.util.Set;
import android.speech.tts.Voice;

import android.content.Context;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * VoiceEngine - drop-in text-to-speech for The Word.
 * Uses Android's built-in TextToSpeech: no libraries, no API keys, works offline.
 * All listener callbacks arrive on the main (UI) thread.
 *
 * Usage:
 *   VoiceEngine voice = new VoiceEngine(this);
 *   voice.speak("In the beginning...");
 *   voice.stop();
 *   // in onDestroy():  voice.shutdown();
 */
public class VoiceEngine {

    public interface Listener {
        void onReady();
        default void onRange(int start,int end) {}
        void onStart();
        void onDone();
        void onError(String message);
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private TextToSpeech tts;
    private boolean failed, available;
    private boolean ready = false;
    private boolean destroyed = false;
    private String pendingText = null;
    private Listener listener;
    private float rate = 1.0f;
    private float pitch = 1.0f;
    private Locale locale = Locale.getDefault();
    private int session = 0;
    private String lastUtteranceId = "";

    public VoiceEngine(Context context) {
        tts = new TextToSpeech(context.getApplicationContext(), new TextToSpeech.OnInitListener() {
            @Override
            public void onInit(int status) {
                main.post(() -> {
                if (destroyed) return;
                if (status != TextToSpeech.SUCCESS) {
                    failed = true; postError("Text-to-speech could not start on this device.");
                    return;
                }
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override
                    public void onStart(String utteranceId) {
                        if (utteranceId != null && utteranceId.endsWith("_0")) {
                            main.post(new Runnable() {
                                @Override public void run() { if (valid(utteranceId)) listener.onStart(); }
                            });
                        }
                    }

                    @Override
                    public void onDone(String utteranceId) {
                        if (utteranceId != null) {
                            main.post(new Runnable() {
                                @Override public void run() { if (valid(utteranceId) && utteranceId.equals(lastUtteranceId)) listener.onDone(); }
                            });
                        }
                    }

                    @Override
                    public void onError(String utteranceId) {
                        main.post(() -> { if(valid(utteranceId)) listener.onError("Speech failed."); });
                    }
                    @Override public void onRangeStart(String id,int start,int end,int frame) {
                        main.post(() -> { if(valid(id)) listener.onRange(start,end); });
                    }
                });
                ready = true;
                applySettings();
                main.post(new Runnable() {
                    @Override public void run() { if (listener != null) listener.onReady(); }
                });
                if (pendingText != null) {
                    String t = pendingText;
                    pendingText = null;
                    speak(t);
                }
                });
            }
        });
    }

    public void setListener(Listener l) { this.listener = l; }

    /** 0.5 = slow, 1.0 = normal, 2.0 = fast */
    public void setSpeed(float speed) {
        rate = Math.max(0.1f, Math.min(speed, 4.0f));
        applySettings();
    }

    /** 0.5 = low, 1.0 = normal, 2.0 = high */
    public void setPitch(float p) {
        pitch = Math.max(0.1f, Math.min(p, 4.0f));
        applySettings();
    }

    /** Example: setLanguage(Locale.US) or setLanguage(new Locale("es")) */
    public void setLanguage(Locale l) {
        if (l == null) return;
        locale = l;
        applySettings();
    }

    /** Speaks the text, replacing anything currently being spoken. Long text is handled automatically. */
    public void speak(String text) {
        if (destroyed || text == null || text.trim().isEmpty()) return;
        if (failed) { postError("Speech engine unavailable."); return; }
        if (!ready) {
            pendingText = text;
            return;
        }
        if (!available) { postError("Install an offline voice for this language."); return; }
        session++;
        List<String> chunks = split(text.trim(), maxChunk());
        for (int i = 0; i < chunks.size(); i++) {
            String id = "w" + session + "_" + i;
            lastUtteranceId = id;
            int mode = (i == 0) ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD;
            int result = tts.speak(chunks.get(i), mode, new Bundle(), id);
            if (result != TextToSpeech.SUCCESS) {
                postError("Speech failed.");
                return;
            }
        }
    }

    private boolean valid(String id) {
        return !destroyed && listener != null && id != null && id.startsWith("w"+session+"_");
    }
    public void stop() {
        session++;
        pendingText = null;
        if (ready && tts != null) tts.stop();
    }

    public boolean isSpeaking() {
        return ready && tts != null && tts.isSpeaking();
    }

    /** Call from Activity.onDestroy(). */
    public void shutdown() {
        listener=null; pendingText=null; destroyed = true;
        ready = false;
        if (tts != null) {
            tts.stop();
            tts.shutdown();
            tts = null;
        }
    }

    // ---------- internals ----------

    private void applySettings() {
        if (!ready || tts == null) return;
        Voice installed = embeddedVoice(locale,tts.getVoices());
        available = installed != null && tts.setVoice(installed)==TextToSpeech.SUCCESS;
        tts.setSpeechRate(rate);
        tts.setPitch(pitch);
    }

    private int maxChunk() {
        int max = TextToSpeech.getMaxSpeechInputLength();
        return Math.max(200, Math.min(max - 100, 3000));
    }

    private static List<String> split(String text, int max) {
        List<String> out = new ArrayList<String>();
        String rest = text;
        while (rest.length() > max) {
            int cut = -1;
            for (int i = max; i > max / 2; i--) {
                char c = rest.charAt(i - 1);
                if (c == '.' || c == '!' || c == '?' || c == '\n') { cut = i; break; }
            }
            if (cut == -1) cut = rest.lastIndexOf(' ', max);
            if (cut <= 0) cut = max;
            if (Character.isHighSurrogate(rest.charAt(cut-1))) cut--;
            out.add(rest.substring(0, cut).trim());
            rest = rest.substring(cut).trim();
        }
        if (!rest.isEmpty()) out.add(rest);
        return out;
    }

    private Voice embeddedVoice(Locale locale, Set<Voice> voices) {
        if (voices == null) return null;
        Voice bestVoice = null;
        int bestScore = Integer.MIN_VALUE;
        for (Voice voice : voices) {
            if (voice.isNetworkConnectionRequired() ||
                !voice.getLocale().getLanguage().equals(locale.getLanguage()) ||
                (voice.getFeatures() != null &&
                    voice.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED))) continue;
            int score = voice.getQuality() - voice.getLatency() / 2;
            if (locale.getCountry().equals(voice.getLocale().getCountry())) score += 1000;
            if (score > bestScore) {
                bestScore = score;
                bestVoice = voice;
            }
        }
        return bestVoice;
    }

    private void postError(String msg) {
        Listener target=listener;
        main.post(() -> { if(target!=null && listener==target && !destroyed) target.onError(msg); });
    }
}
