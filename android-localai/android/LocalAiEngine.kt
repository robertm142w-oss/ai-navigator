package com.theword.ai

import android.content.Context

/**
 * A native/on-device AI engine hosted inside the isolated ":localai" process.
 *
 * Implementations need a public no-argument constructor. Select one by adding to the
 * LocalAiService manifest entry:
 *   <meta-data android:name="com.theword.ai.ENGINE" android:value="your.package.YourEngine"/>
 * With no engine configured, every request returns status "unavailable" and the app
 * keeps using its existing (WebView) path.
 */
interface LocalAiEngine {
    /** Load native libraries and the model. Throw (e.g. UnsatisfiedLinkError) on failure. */
    fun load(context: Context)

    /** Run one request. Report progress 0-100. Return null or blank on failure. */
    fun run(input: String, progress: (Int) -> Unit): String?
}
