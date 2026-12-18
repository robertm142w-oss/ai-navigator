package com.theword.ai

import android.app.Service
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Message
import android.os.Messenger
import android.os.RemoteException

/**
 * Runs local AI in its own process (android:process=":localai"). A fatal native crash
 * (SIGSEGV/SIGABRT) or out-of-memory kill here ends only this process; the app sees the
 * service disconnect and falls back (see LocalAiClient). Requests run one at a time.
 */
class LocalAiService : Service() {
    private lateinit var thread: HandlerThread
    private lateinit var messenger: Messenger
    private var ai: SafeLocalAi? = null

    override fun onCreate() {
        super.onCreate()
        thread = HandlerThread("local-ai-ipc").apply { start() }
        messenger = Messenger(object : Handler(thread.looper) {
            override fun handleMessage(msg: Message) = handle(msg)
        })
    }

    override fun onBind(intent: Intent?): IBinder? = messenger.binder

    override fun onDestroy() {
        ai?.shutdown()
        thread.quitSafely()
        super.onDestroy()
    }

    private fun handle(msg: Message) {
        if (msg.what != MSG_PROCESS) return
        val replyTo = msg.replyTo ?: return
        val id = msg.arg1
        val input = msg.data.getString(KEY_INPUT).orEmpty()
        val result = safeAi().process(input) { pct ->
            send(replyTo, MSG_PROGRESS, id, Bundle().apply { putInt(KEY_PROGRESS, pct) })
        }
        val out = Bundle()
        when (result) {
            is AiResult.Success -> { out.putString(KEY_STATUS, STATUS_SUCCESS); out.putString(KEY_OUTPUT, result.output) }
            is AiResult.Fallback -> { out.putString(KEY_STATUS, STATUS_FAILURE); out.putString(KEY_REASON, result.reason) }
            is AiResult.Failure -> {
                val noEngine = result.reason.contains(NO_ENGINE)
                out.putString(KEY_STATUS, if (noEngine) STATUS_UNAVAILABLE else STATUS_FAILURE)
                out.putString(KEY_REASON, result.reason)
            }
        }
        send(replyTo, MSG_RESULT, id, out)
    }

    private fun safeAi(): SafeLocalAi = ai ?: run {
        var engine: LocalAiEngine? = null
        SafeLocalAi(
            nativeLoader = {
                engine = createEngine() ?: throw UnsatisfiedLinkError(NO_ENGINE)
                engine!!.load(applicationContext)
            },
            engine = { input, progress -> engine!!.run(input, progress) },
            fallback = null, // the app process owns fallback behaviour
        )
    }.also { ai = it }

    private fun createEngine(): LocalAiEngine? {
        val info = try {
            packageManager.getServiceInfo(ComponentName(this, LocalAiService::class.java), PackageManager.GET_META_DATA)
        } catch (e: PackageManager.NameNotFoundException) {
            return null
        }
        val name = info.metaData?.getString(META_ENGINE) ?: return null
        return Class.forName(name).getDeclaredConstructor().newInstance() as LocalAiEngine
    }

    private fun send(to: Messenger, what: Int, id: Int, data: Bundle) {
        val msg = Message.obtain(null, what, id, 0)
        msg.data = data
        try { to.send(msg) } catch (_: RemoteException) { /* app side is gone */ }
    }

    companion object {
        const val MSG_PROCESS = 1
        const val MSG_PROGRESS = 2
        const val MSG_RESULT = 3
        const val KEY_INPUT = "input"
        const val KEY_PROGRESS = "progress"
        const val KEY_STATUS = "status"
        const val KEY_OUTPUT = "output"
        const val KEY_REASON = "reason"
        const val STATUS_SUCCESS = "success"
        const val STATUS_FAILURE = "failure"
        const val STATUS_UNAVAILABLE = "unavailable"
        const val STATUS_CRASHED = "crashed"
        const val STATUS_BUSY = "busy"
        const val META_ENGINE = "com.theword.ai.ENGINE"
        const val NO_ENGINE = "No native AI engine is bundled in this build"
    }
}
