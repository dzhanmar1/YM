package com.ym.desktop

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.lang.ref.WeakReference

data class YmPlaybackState(
    val title: String = "YM",
    val artist: String = "",
    val album: String = "",
    val coverUrl: String = "",
    val isPlaying: Boolean = false,
    val isLiked: Boolean = false,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
)

/**
 * WebView <-> Native Kotlin JavaScript bridge injected as `window.__YM_ANDROID__`.
 *
 * JS -> Native:
 *   - updatePlaybackState(json)
 *   - stopService()
 *   - requestNotificationPermission()
 *
 * Native -> JS:
 *   - window.dispatchEvent(new CustomEvent('ym-android-media-action', { detail: { action } }))
 */
class YmAndroidBridge(
    activity: MainActivity,
    webView: WebView,
) {
    private val appContext: Context = activity.applicationContext

    init {
        attach(activity, webView)
    }

    @JavascriptInterface
    fun updatePlaybackState(json: String?) {
        if (json.isNullOrBlank()) return
        try {
            val obj = JSONObject(json)
            val state = YmPlaybackState(
                title = obj.optStringClean("title", "YM").ifBlank { "YM" },
                artist = obj.optStringClean("artist", ""),
                album = obj.optStringClean("album", ""),
                coverUrl = obj.optStringClean("coverUrl", ""),
                isPlaying = obj.optBoolean("isPlaying", false),
                isLiked = obj.optBoolean("isLiked", false),
                positionMs = obj.optLong("positionMs", 0L).coerceAtLeast(0L),
                durationMs = obj.optLong("durationMs", 0L).coerceAtLeast(0L),
            )
            YmMediaService.syncPlaybackState(appContext, state)
        } catch (err: Throwable) {
            Log.w(TAG, "Failed to parse playback state JSON", err)
        }
    }

    @JavascriptInterface
    fun stopService() {
        try {
            YmMediaService.stopFromBridge(appContext)
        } catch (err: Throwable) {
            Log.w(TAG, "Failed to stop YmMediaService", err)
        }
    }

    @JavascriptInterface
    fun requestNotificationPermission() {
        try {
            activityRef?.get()?.requestNotificationPermissionIfNeeded()
        } catch (err: Throwable) {
            Log.w(TAG, "Failed to request notification permission", err)
        }
    }

    private fun JSONObject.optStringClean(key: String, fallback: String): String {
        if (isNull(key)) return fallback
        return optString(key, fallback)
    }

    companion object {
        const val JS_INTERFACE_NAME = "__YM_ANDROID__"
        private const val TAG = "YmAndroidBridge"
        private val VALID_ACTIONS = setOf("play", "pause", "toggle", "next", "prev", "like")
        private val mainHandler = Handler(Looper.getMainLooper())

        @Volatile
        private var activityRef: WeakReference<MainActivity>? = null

        @Volatile
        private var webViewRef: WeakReference<WebView>? = null

        @Volatile
        private var pendingAction: String? = null

        fun attach(activity: MainActivity, webView: WebView) {
            activityRef = WeakReference(activity)
            webViewRef = WeakReference(webView)
        }

        fun detach(webView: WebView?) {
            if (webView == null || webViewRef?.get() === webView) {
                webViewRef = null
                activityRef = null
            }
        }

        fun isWebViewAttached(): Boolean = webViewRef?.get() != null

        fun flushPendingActionDelayed() {
            val queued = pendingAction ?: return
            mainHandler.postDelayed(
                {
                    if (pendingAction == queued && webViewRef?.get() != null) {
                        pendingAction = null
                        dispatchMediaAction(queued)
                    }
                },
                1000L,
            )
        }

        fun dispatchMediaAction(action: String): Boolean {
            val normalized = action.trim().lowercase()
            if (normalized !in VALID_ACTIONS) return false

            val currentWebView = webViewRef?.get()
            if (currentWebView == null) {
                pendingAction = normalized
                return false
            }

            mainHandler.post {
                val wv = webViewRef?.get()
                if (wv == null) {
                    pendingAction = normalized
                    return@post
                }
                try {
                    // Wake a backgrounded WebView before dispatching play/toggle/skip actions
                    // so Bluetooth headset and Home Screen Widget controls work with screen off.
                    if (normalized != "pause") {
                        wv.onResume()
                    }
                    val js =
                        "window.dispatchEvent(new CustomEvent('ym-android-media-action',{detail:{action:'$normalized'}}));"
                    wv.evaluateJavascript(js, null)
                } catch (err: Throwable) {
                    Log.w(TAG, "Failed to dispatch media action '$normalized' to WebView", err)
                }
            }
            return true
        }
    }
}
