package com.theword.ai

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * JavaScript bridge: window.Capacitor.Plugins.WordLocalAi
 *   status()            -> {disabled, crashes}
 *   process({input})    -> {status, output, reason}   (never rejects for AI failures)
 *   reset()             -> clears the crash counter
 *   event "progress"    -> {progress: 0-100}
 * status is one of: success, failure, unavailable, crashed, busy. Anything other than
 * "success" means the web app should use its existing path or show the reason.
 */
@CapacitorPlugin(name = "WordLocalAi")
class WordLocalAiPlugin : Plugin() {
    private var client: LocalAiClient? = null

    override fun load() {
        client = LocalAiClient(context)
    }

    @PluginMethod
    fun status(call: PluginCall) {
        val c = client
        call.resolve(JSObject().put("disabled", c?.isDisabled() ?: true).put("crashes", c?.crashCount() ?: 0))
    }

    @PluginMethod
    fun process(call: PluginCall) {
        val input = call.getString("input")
        if (input.isNullOrBlank()) { call.reject("input is required"); return }
        val c = client ?: run { call.reject("Local AI bridge not loaded"); return }
        c.process(input, { pct -> notifyListeners("progress", JSObject().put("progress", pct)) }) { status, output, reason ->
            call.resolve(JSObject().put("status", status).put("output", output).put("reason", reason))
        }
    }

    /** Read-only device memory profile for adaptive model selection and diagnostics. */
    @PluginMethod
    fun deviceMemoryProfile(call: PluginCall) {
        val activityManager = context.getSystemService(android.content.Context.ACTIVITY_SERVICE) as android.app.ActivityManager
        val memory = android.app.ActivityManager.MemoryInfo()
        activityManager.getMemoryInfo(memory)
        call.resolve(JSObject()
            .put("lowRamDevice", activityManager.isLowRamDevice)
            .put("memoryClassMb", activityManager.memoryClass)
            .put("largeMemoryClassMb", activityManager.largeMemoryClass)
            .put("totalMemMb", memory.totalMem / (1024L * 1024L))
            .put("availableMemMb", memory.availMem / (1024L * 1024L))
            .put("lowMemory", memory.lowMemory))
    }

    @PluginMethod
    fun reset(call: PluginCall) {
        client?.reset()
        call.resolve()
    }

    override fun handleOnDestroy() {
        client?.close()
    }
}
