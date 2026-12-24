package com.example.ainavigator.voice;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.robertm142w.theword.VoiceEngine;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.Locale;
import java.util.Set;

@CapacitorPlugin(
    name = "WordVoice",
    permissions = @Permission(alias = "microphone", strings = {Manifest.permission.RECORD_AUDIO})
)
public class WordVoicePlugin extends Plugin {
    private static final int LISTEN_TIMEOUT_MS = 25_000;
    private final Handler main = new Handler(Looper.getMainLooper());
    private PluginCall listeningCall;
    private RecognitionSession recognition;
    private SpeechRecognizer recognizer;
    private PluginCall speakingCall;
    private VoiceEngine engine;

    @PluginMethod
    public void listen(PluginCall call) {
        main.post(() -> {
            if (listeningCall != null) {
                call.reject("The microphone is already active.", "BUSY");
                return;
            }
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
                !SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext())) {
                call.reject("On-device dictation is unavailable. Type your command.", "OFFLINE_UNAVAILABLE");
                return;
            }
            finishSpeech("Speech interrupted by the microphone.", "CANCELLED");
            listeningCall = call;
            if (getPermissionState("microphone") == PermissionState.GRANTED) {
                startRecognition(call);
            } else {
                requestPermissionForAlias("microphone", call, "microphonePermission");
            }
        });
    }

    @PermissionCallback
    private void microphonePermission(PluginCall call) {
        main.post(() -> {
            if (listeningCall != call) return;
            if (getPermissionState("microphone") != PermissionState.GRANTED) {
                finishRecognition(null, "Microphone permission was declined. Type your command.", "PERMISSION_DENIED");
                return;
            }
            startRecognition(call);
        });
    }

    private void startRecognition(PluginCall call) {
        try {
            recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(getContext());
            recognition = new RecognitionSession();
            recognizer.setRecognitionListener(recognition);
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, requestedLocale(call).toLanguageTag());
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            recognizer.startListening(intent);
            main.postDelayed(recognition.timeout, LISTEN_TIMEOUT_MS);
        } catch (RuntimeException error) {
            finishRecognition(null, "On-device dictation could not start. Type your command.", "OFFLINE_UNAVAILABLE");
        }
    }

    private final class RecognitionSession implements RecognitionListener {
        private final Runnable timeout = () -> {
            if (recognition == this) finishRecognition(null, "No command received. Try again or type it.", "TIMEOUT");
        };

        @Override
        public void onResults(Bundle results) {
            if (recognition != this) return;
            ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            String text = matches == null || matches.isEmpty() ? "" : matches.get(0).trim();
            if (text.isEmpty()) {
                finishRecognition(null, "No command was understood. Try again or type it.", "NO_MATCH");
            } else {
                finishRecognition(text, null, null);
            }
        }

        @Override
        public void onError(int error) {
            if (recognition != this) return;
            switch (error) {
                case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED:
                case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE:
                    finishRecognition(null, "This speech language is unavailable offline. Type your command.", "LANGUAGE_UNAVAILABLE");
                    break;
                case SpeechRecognizer.ERROR_NO_MATCH:
                case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                    finishRecognition(null, "No command was understood. Try again or type it.", "NO_MATCH");
                    break;
                default:
                    finishRecognition(null, "On-device dictation stopped. Try again or type your command.", "RECOGNITION_FAILED");
            }
        }

        @Override public void onReadyForSpeech(Bundle parameters) {
            if (recognition == this) emitVoiceEvent("ready");
        }

        @Override public void onBeginningOfSpeech() {
            if (recognition == this) emitVoiceEvent("speech-start");
        }

        // Real microphone level reported by the Android recognizer (dB, roughly -2..10).
        @Override public void onRmsChanged(float rms) {
            if (recognition != this) return;
            JSObject level = new JSObject();
            level.put("rms", rms);
            notifyListeners("voiceLevel", level);
        }

        @Override public void onBufferReceived(byte[] buffer) {}

        @Override public void onEndOfSpeech() {
            if (recognition == this) emitVoiceEvent("processing");
        }

        // Genuine partial transcript from the recognizer; the final one arrives in onResults.
        @Override public void onPartialResults(Bundle results) {
            if (recognition != this) return;
            ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            if (matches == null || matches.isEmpty()) return;
            JSObject partial = new JSObject();
            partial.put("text", matches.get(0));
            notifyListeners("voicePartial", partial);
        }
        @Override public void onEvent(int type, Bundle parameters) {}
    }

    private void emitVoiceEvent(String state) {
        JSObject event = new JSObject();
        event.put("state", state);
        notifyListeners("voiceState", event);
    }

    private void finishRecognition(String text, String message, String code) {
        if (recognition != null) main.removeCallbacks(recognition.timeout);
        recognition = null;
        if (recognizer != null) {
            recognizer.destroy();
            recognizer = null;
        }
        PluginCall call = listeningCall;
        listeningCall = null;
        if (call == null) return;
        if (text == null) {
            call.reject(message, code);
            return;
        }
        JSObject response = new JSObject();
        response.put("text", text);
        call.resolve(response);
    }

    @PluginMethod
    public void speak(PluginCall call) {
        main.post(() -> {
            String text = call.getString("text", "").trim();
            if (text.isEmpty()) {
                call.reject("There is no text to read.", "EMPTY_TEXT");
                return;
            }
            if (listeningCall != null) {
                call.reject("Wait for the microphone to finish.", "BUSY");
                return;
            }
            finishSpeech("This reply was replaced.", "CANCELLED");
            speakingCall = call;
            engine = ((com.robertm142w.theword.MainActivity)getActivity()).wordVoice;
            engine.setListener(new VoiceEngine.Listener() {
                public void onReady() {}
                public void onStart() { emitVoiceEvent("speaking"); }
                public void onDone() { if (speakingCall == call) finishSpeech(null,null); }
                public void onError(String msg) { if (speakingCall == call) finishSpeech(msg,"SPEECH_FAILED"); }
                public void onRange(int start,int end) {
                    JSObject word=new JSObject();
                    word.put("start",start);
                    word.put("end",end);
                    notifyListeners("speechWord",word);
                }
            });
            engine.setLanguage(requestedLocale(call));
            engine.setSpeed((float)call.getData().optDouble("speed",0.93));
            engine.setPitch((float)call.getData().optDouble("pitch",1.0));
            engine.speak(text);
        });
    }

    private Locale requestedLocale(PluginCall call) {
        String language = call.getString("language", "");
        Locale locale = Locale.forLanguageTag(language);
        return locale.getLanguage().isEmpty() ? Locale.getDefault() : locale;
    }

    private void finishSpeech(String message, String code) {
        PluginCall call=speakingCall;
        speakingCall=null;
        if(engine!=null) {
            engine.setListener(null);
            if(message!=null) engine.stop();
        }
        if(call==null) return;
        if(message==null) call.resolve(); else call.reject(message,code);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        main.post(() -> {
            cancelVoice();
            call.resolve();
        });
    }

    private void cancelVoice() {
        finishRecognition(null, "Listening stopped.", "CANCELLED");
        finishSpeech("Speech stopped.", "CANCELLED");
        engine=null;
    }

    @Override
    protected void handleOnStop() {
        cancelVoice();
    }

    @Override
    protected void handleOnDestroy() {
        cancelVoice();
    }
}
