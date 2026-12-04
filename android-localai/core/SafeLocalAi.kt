// THE WORD — Assignment 011: safe fallback wrapper for local AI processing.
//
// Pure Kotlin/JVM (no Android or coroutine imports) so it drops into any module
// and was compiled + unit-tested off-device. Package name is a placeholder:
// change it to match the app's existing package. It does NOT touch applicationId.
//
// Integration (Android side):
//   val ai = SafeLocalAi(
//       nativeLoader = { System.loadLibrary("YOUR_LIB_NAME") },  // name without "lib" prefix / ".so"
//       engine = { input, progress -> realNativeProcess(input, progress) },
//       fallback = { input, reason -> cloudOrRuleBasedAnswer(input, reason) },
//   )
//   // Call from a background thread (Dispatchers.IO / WorkManager), never the main thread:
//   when (val r = ai.process(text) { pct -> postProgress(pct) }) {
//       is AiResult.Success  -> show(r.output)
//       is AiResult.Fallback -> { show(r.output); log(r.reason) }
//       is AiResult.Failure  -> showError(r.reason)
//   }
package com.theword.ai

import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean

sealed class AiResult {
    data class Success(val output: String) : AiResult()
    data class Fallback(val output: String, val reason: String) : AiResult()
    data class Failure(val reason: String) : AiResult()
}

class SafeLocalAi(
    private val nativeLoader: () -> Unit,
    private val engine: (input: String, progress: (Int) -> Unit) -> String?,
    private val fallback: ((input: String, reason: String) -> String?)? = null,
    private val timeoutMs: Long = 120_000,
    private val executor: ExecutorService = Executors.newSingleThreadExecutor { r ->
        Thread(r, "local-ai").apply { isDaemon = true }
    },
) {
    @Volatile private var loadError: String? = null
    private val loadAttempted = AtomicBoolean(false)
    /** Set once a native failure happens, so later calls skip straight to fallback. */
    @Volatile var localDisabled: Boolean = false
        private set

    /** Loads the native library at most once. Returns null on success, else the reason. */
    fun ensureLoaded(): String? {
        if (loadAttempted.compareAndSet(false, true)) {
            loadError = try {
                nativeLoader(); null
            } catch (e: UnsatisfiedLinkError) {
                "native library failed to load: ${e.message}"
            } catch (e: SecurityException) {
                "native library load blocked: ${e.message}"
            } catch (t: Throwable) {
                "native load error: ${t::class.java.simpleName}: ${t.message}"
            }
            if (loadError != null) localDisabled = true
        }
        return loadError
    }

    fun process(input: String, onProgress: (Int) -> Unit = {}): AiResult {
        val loadProblem = ensureLoaded()
        if (loadProblem != null || localDisabled) {
            return useFallback(input, loadProblem ?: "local AI disabled after an earlier failure")
        }
        val future = executor.submit(Callable {
            engine(input) { p -> safely { onProgress(p.coerceIn(0, 100)) } }
        })
        return try {
            val out = future.get(timeoutMs, TimeUnit.MILLISECONDS)
            // A null/blank result at the very end is treated as a failure, not a success.
            if (out.isNullOrBlank()) useFallback(input, "local AI returned an empty result")
            else AiResult.Success(out)
        } catch (e: TimeoutException) {
            future.cancel(true)
            useFallback(input, "local AI timed out after ${timeoutMs} ms")
        } catch (e: ExecutionException) {
            val cause = e.cause ?: e
            if (cause is OutOfMemoryError || cause is UnsatisfiedLinkError) localDisabled = true
            useFallback(input, "local AI crashed: ${cause::class.java.simpleName}: ${cause.message}")
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
            AiResult.Failure("interrupted")
        }
    }

    private fun useFallback(input: String, reason: String): AiResult {
        val fb = fallback ?: return AiResult.Failure(reason)
        return try {
            val out = fb(input, reason)
            if (out.isNullOrBlank()) AiResult.Failure("$reason; fallback returned nothing")
            else AiResult.Fallback(out, reason)
        } catch (t: Throwable) {
            AiResult.Failure("$reason; fallback also failed: ${t.message}")
        }
    }

    private inline fun safely(block: () -> Unit) {
        try { block() } catch (_: Throwable) { /* never let a UI callback kill processing */ }
    }

    fun shutdown() = executor.shutdownNow()
}
