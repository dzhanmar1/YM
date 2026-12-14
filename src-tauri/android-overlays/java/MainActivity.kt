package com.ym.desktop

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : TauriActivity() {

    private var ymWebView: WebView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        handleMediaActionIntent(intent)
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        ymWebView = webView

        // Ensure HTML5 <audio> playback can resume from background/Bluetooth triggers
        webView.settings.mediaPlaybackRequiresUserGesture = false

        val bridge = YmAndroidBridge(this, webView)
        webView.addJavascriptInterface(bridge, YmAndroidBridge.JS_INTERFACE_NAME)
        YmAndroidBridge.attach(this, webView)
        YmAndroidBridge.flushPendingActionDelayed()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleMediaActionIntent(intent)
    }

    override fun onPause() {
        super.onPause()
        // WryActivity.onPause() invokes mWebView.onPause(), which suspends WebView audio
        // rendering when locking the screen or switching apps. While YmMediaService holds
        // foreground mediaPlayback status, immediately resume the WebView so playback continues.
        if (YmMediaService.isCurrentlyPlaying) {
            try {
                ymWebView?.onResume()
            } catch (_: Throwable) {
                // Ignore if WebView is already tearing down
            }
        }
    }

    override fun onDestroy() {
        YmAndroidBridge.detach(ymWebView)
        ymWebView = null
        super.onDestroy()
    }

    fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    ActivityCompat.requestPermissions(
                        this,
                        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                        REQ_POST_NOTIFICATIONS,
                    )
                }
            }
        }
    }

    private fun handleMediaActionIntent(intent: Intent?) {
        val action = intent?.getStringExtra(EXTRA_MEDIA_ACTION)?.trim()
        if (!action.isNullOrEmpty()) {
            intent.removeExtra(EXTRA_MEDIA_ACTION)
            YmAndroidBridge.dispatchMediaAction(action)
        }
    }

    companion object {
        const val EXTRA_MEDIA_ACTION = "com.ym.desktop.EXTRA_MEDIA_ACTION"
        private const val REQ_POST_NOTIFICATIONS = 1042
    }
}
