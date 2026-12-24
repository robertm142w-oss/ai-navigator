// JVM test harness for SafeLocalAi (no JUnit available offline; plain main with checks).
import com.theword.ai.AiResult
import com.theword.ai.SafeLocalAi

private var failures = 0
private fun check(name: String, cond: Boolean) {
    println((if (cond) "PASS " else "FAIL ") + name)
    if (!cond) failures++
}

fun main() {
    val fb: (String, String) -> String? = { input, _ -> "fallback:$input" }

    // 1. Native load failure -> fallback, engine never runs
    var engineRan = false
    val a = SafeLocalAi({ throw UnsatisfiedLinkError("dlopen failed: libai.so not found") },
        { _, _ -> engineRan = true; "x" }, fb)
    val r1 = a.process("q")
    check("load failure falls back", r1 is AiResult.Fallback && (r1 as AiResult.Fallback).output == "fallback:q")
    check("engine not run after load failure", !engineRan)
    check("local disabled after load failure", a.localDisabled)

    // 2. Success path with progress reaching 100
    val seen = mutableListOf<Int>()
    val b = SafeLocalAi({}, { _, p -> for (i in 0..100 step 25) p(i); "answer" }, fb)
    val r2 = b.process("q") { synchronized(seen) { seen.add(it) } }
    check("success path", r2 == AiResult.Success("answer"))
    check("progress reached 100", seen.contains(100))

    // 3. Crash at 99-100% (simulated native-side exception after final progress)
    val c = SafeLocalAi({}, { _, p -> p(99); p(100); throw IllegalStateException("finalize failed") }, fb)
    val r3 = c.process("q")
    check("crash at 100% falls back", r3 is AiResult.Fallback && (r3 as AiResult.Fallback).reason.contains("finalize failed"))

    // 4. OOM at end -> fallback and local disabled for later calls
    val d = SafeLocalAi({}, { _, p -> p(100); throw OutOfMemoryError("alloc") }, fb)
    check("OOM falls back", d.process("q") is AiResult.Fallback)
    check("OOM disables local", d.localDisabled)

    // 5. Empty result at end is not treated as success
    val e = SafeLocalAi({}, { _, _ -> "" }, fb)
    check("empty result falls back", e.process("q") is AiResult.Fallback)

    // 6. Timeout
    val f = SafeLocalAi({}, { _, _ -> Thread.sleep(5_000); "late" }, fb, timeoutMs = 200)
    val r6 = f.process("q")
    check("timeout falls back", r6 is AiResult.Fallback && (r6 as AiResult.Fallback).reason.contains("timed out"))

    // 7. Throwing progress callback does not kill processing
    val g = SafeLocalAi({}, { _, p -> p(50); "ok" }, fb)
    check("bad progress callback tolerated", g.process("q") { throw RuntimeException("UI gone") } == AiResult.Success("ok"))

    // 8. No fallback configured -> clean Failure, no exception
    val h = SafeLocalAi({ throw UnsatisfiedLinkError("x") }, { _, _ -> "x" }, null)
    check("no fallback -> Failure", h.process("q") is AiResult.Failure)

    // 9. Fallback itself throws -> Failure, no exception
    val i = SafeLocalAi({ throw UnsatisfiedLinkError("x") }, { _, _ -> "x" }, { _, _ -> error("net down") })
    check("fallback throws -> Failure", i.process("q") is AiResult.Failure)

    println(if (failures == 0) "ALL PASSED" else "$failures FAILED")
    if (failures != 0) kotlin.system.exitProcess(1)
}
