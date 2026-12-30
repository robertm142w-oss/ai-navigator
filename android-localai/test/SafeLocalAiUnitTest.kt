package com.theword.ai

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** JUnit 4 form of the 13 checks in SafeLocalAiTest.kt (run by Gradle testDebugUnitTest). */
class SafeLocalAiUnitTest {
    private val fb: (String, String) -> String? = { input, _ -> "fallback:$input" }

    @Test fun loadFailureFallsBackWithoutRunningEngineAndDisablesLocal() {
        var engineRan = false
        val ai = SafeLocalAi({ throw UnsatisfiedLinkError("dlopen failed: libai.so not found") }, { _, _ -> engineRan = true; "x" }, fb)
        val r = ai.process("q")
        assertTrue(r is AiResult.Fallback && r.output == "fallback:q")   // 1
        assertFalse(engineRan)                                          // 2
        assertTrue(ai.localDisabled)                                    // 3
    }

    @Test fun successPathReportsProgressTo100() {
        val seen = mutableListOf<Int>()
        val ai = SafeLocalAi({}, { _, p -> for (i in 0..100 step 25) p(i); "answer" }, fb)
        assertEquals(AiResult.Success("answer"), ai.process("q") { synchronized(seen) { seen.add(it) } }) // 4
        assertTrue(seen.contains(100))                                  // 5
    }

    @Test fun crashAt100FallsBack() {
        val ai = SafeLocalAi({}, { _, p -> p(99); p(100); throw IllegalStateException("finalize failed") }, fb)
        val r = ai.process("q")
        assertTrue(r is AiResult.Fallback && r.reason.contains("finalize failed")) // 6
    }

    @Test fun outOfMemoryFallsBackAndDisablesLocal() {
        val ai = SafeLocalAi({}, { _, p -> p(100); throw OutOfMemoryError("alloc") }, fb)
        assertTrue(ai.process("q") is AiResult.Fallback)                // 7
        assertTrue(ai.localDisabled)                                    // 8
    }

    @Test fun emptyResultFallsBack() {
        assertTrue(SafeLocalAi({}, { _, _ -> "" }, fb).process("q") is AiResult.Fallback) // 9
    }

    @Test fun timeoutFallsBack() {
        val r = SafeLocalAi({}, { _, _ -> Thread.sleep(5_000); "late" }, fb, timeoutMs = 200).process("q")
        assertTrue(r is AiResult.Fallback && r.reason.contains("timed out")) // 10
    }

    @Test fun throwingProgressCallbackTolerated() {
        val ai = SafeLocalAi({}, { _, p -> p(50); "ok" }, fb)
        assertEquals(AiResult.Success("ok"), ai.process("q") { throw RuntimeException("UI gone") }) // 11
    }

    @Test fun noFallbackGivesFailure() {
        assertTrue(SafeLocalAi({ throw UnsatisfiedLinkError("x") }, { _, _ -> "x" }, null).process("q") is AiResult.Failure) // 12
    }

    @Test fun throwingFallbackGivesFailure() {
        val ai = SafeLocalAi({ throw UnsatisfiedLinkError("x") }, { _, _ -> "x" }, { _, _ -> error("net down") })
        assertTrue(ai.process("q") is AiResult.Failure)                 // 13
    }
}
