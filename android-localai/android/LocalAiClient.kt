package com.theword.ai

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.RemoteException
import com.theword.ai.LocalAiService.Companion as S

/**
 * App-process side of the isolated local AI service. Safe to call from any thread;
 * callbacks arrive on the main thread. If the ":localai" process dies mid-request the
 * request completes with status "crashed"; after [maxCrashes] crashes local AI stays
 * disabled (persisted) until [reset] is called.
 */
class LocalAiClient(context: Context, private val maxCrashes: Int = 2) {
    fun interface Done { fun onDone(status: String, output: String?, reason: String?) }

    private class Pending(val id: Int, val input: String, val progress: (Int) -> Unit, val done: Done)

    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences("the_word_local_ai", Context.MODE_PRIVATE)
    private val main = Handler(Looper.getMainLooper())
    private var service: Messenger? = null
    private var bound = false
    private var pending: Pending? = null
    private var nextId = 0

    private val incoming = Messenger(object : Handler(Looper.getMainLooper()) {
        override fun handleMessage(msg: Message) {
            val p = pending ?: return
            if (msg.arg1 != p.id) return
            when (msg.what) {
                S.MSG_PROGRESS -> p.progress(msg.data.getInt(S.KEY_PROGRESS))
                S.MSG_RESULT -> {
                    pending = null
                    val d = msg.data
                    p.done.onDone(d.getString(S.KEY_STATUS) ?: S.STATUS_FAILURE, d.getString(S.KEY_OUTPUT), d.getString(S.KEY_REASON))
                }
            }
        }
    })

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
            service = Messenger(binder)
            pending?.let { send(it) }
        }

        override fun onServiceDisconnected(name: ComponentName?) = processDied()
    }

    fun crashCount(): Int = prefs.getInt(KEY_CRASHES, 0)
    fun isDisabled(): Boolean = crashCount() >= maxCrashes
    fun reset() { prefs.edit().putInt(KEY_CRASHES, 0).apply() }

    fun process(input: String, progress: (Int) -> Unit, done: Done) {
        main.post {
            when {
                isDisabled() -> done.onDone(S.STATUS_UNAVAILABLE, null, "Local AI is disabled after repeated crashes")
                pending != null -> done.onDone(S.STATUS_BUSY, null, "Local AI is already working")
                else -> {
                    val p = Pending(++nextId, input, progress, done)
                    pending = p
                    when {
                        service != null -> send(p)
                        !bound -> {
                            bound = app.bindService(Intent(app, LocalAiService::class.java), connection, Context.BIND_AUTO_CREATE)
                            if (!bound) {
                                pending = null
                                done.onDone(S.STATUS_UNAVAILABLE, null, "Local AI service could not start")
                            }
                        }
                        // bound but not yet connected: onServiceConnected sends it
                    }
                }
            }
        }
    }

    fun close() {
        main.post {
            if (bound) app.unbindService(connection)
            bound = false
            service = null
        }
    }

    private fun send(p: Pending) {
        val msg = Message.obtain(null, S.MSG_PROCESS, p.id, 0)
        msg.data = Bundle().apply { putString(S.KEY_INPUT, p.input) }
        msg.replyTo = incoming
        try { service?.send(msg) } catch (_: RemoteException) { processDied() }
    }

    private fun processDied() {
        service = null
        val p = pending ?: return
        pending = null
        prefs.edit().putInt(KEY_CRASHES, crashCount() + 1).apply()
        p.done.onDone(S.STATUS_CRASHED, null, "Local AI process stopped unexpectedly")
    }

    private companion object { const val KEY_CRASHES = "crashes" }
}
