package com.ym.desktop

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.util.Log
import android.util.LruCache
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.media.app.NotificationCompat as MediaNotificationCompat
import androidx.media.session.MediaButtonReceiver
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Production-grade Foreground Media Playback Service for YM Desktop on Android:
 * - Holds an active MediaSessionCompat so Bluetooth/headset media buttons always route to YM.
 * - Acquires OS AudioFocus (AUDIOFOCUS_GAIN) with clean transient loss & resume handling.
 * - Holds a PARTIAL_WAKE_LOCK while playing so Android Doze never halts background audio.
 * - Publishes a NotificationCompat.MediaStyle notification with cached cover art and controls.
 * - Keeps Home Screen Widgets (YmPlayerWidgetProvider) continuously synchronized.
 */
class YmMediaService : Service() {

    private lateinit var mediaSession: MediaSessionCompat
    private lateinit var audioManager: AudioManager
    private lateinit var notificationManager: NotificationManager

    private var wakeLock: PowerManager.WakeLock? = null
    private var audioFocusRequest: AudioFocusRequest? = null
    private var hasAudioFocus = false
    private var resumeOnFocusGain = false
    private var isForeground = false
    private var noisyReceiverRegistered = false

    private val mainHandler = Handler(Looper.getMainLooper())

    private val becomingNoisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY && currentState.isPlaying) {
                resumeOnFocusGain = false
                YmAndroidBridge.dispatchMediaAction("pause")
            }
        }
    }

    private val audioFocusChangeListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
        when (focusChange) {
            AudioManager.AUDIOFOCUS_LOSS -> {
                hasAudioFocus = false
                resumeOnFocusGain = false
                if (currentState.isPlaying) {
                    YmAndroidBridge.dispatchMediaAction("pause")
                }
                releaseWakeLock()
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                hasAudioFocus = false
                resumeOnFocusGain = currentState.isPlaying
                if (currentState.isPlaying) {
                    YmAndroidBridge.dispatchMediaAction("pause")
                }
                releaseWakeLock()
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                // Keep playing while Android applies gentle system ducking
            }
            AudioManager.AUDIOFOCUS_GAIN -> {
                hasAudioFocus = true
                if (resumeOnFocusGain) {
                    resumeOnFocusGain = false
                    YmAndroidBridge.dispatchMediaAction("play")
                }
            }
        }
    }

    private val mediaSessionCallback = object : MediaSessionCompat.Callback() {
        override fun onPlay() {
            requestAudioFocus()
            YmAndroidBridge.dispatchMediaAction("play")
        }

        override fun onPause() {
            resumeOnFocusGain = false
            YmAndroidBridge.dispatchMediaAction("pause")
        }

        override fun onSkipToNext() {
            YmAndroidBridge.dispatchMediaAction("next")
        }

        override fun onSkipToPrevious() {
            YmAndroidBridge.dispatchMediaAction("prev")
        }

        override fun onStop() {
            resumeOnFocusGain = false
            YmAndroidBridge.dispatchMediaAction("pause")
            stopPlaybackService()
        }

        override fun onCustomAction(action: String?, extras: Bundle?) {
            if (action == CUSTOM_ACTION_LIKE) {
                YmAndroidBridge.dispatchMediaAction("like")
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        isServiceRunning = true

        audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = powerManager.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "YMDesktop:MediaPlaybackWakeLock",
        ).apply {
            setReferenceCounted(false)
        }

        ensureNotificationChannel()

        mediaSession = MediaSessionCompat(this, "YmMediaSession").apply {
            @Suppress("DEPRECATION")
            setFlags(
                MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS or
                    MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS,
            )
            setSessionActivity(buildOpenAppPendingIntent(this@YmMediaService))
            setCallback(mediaSessionCallback)
            isActive = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Always let MediaButtonReceiver forward hardware Bluetooth/headset MEDIA_BUTTON keys.
        // On API 26+, MediaButtonReceiver launches this service via startForegroundService(),
        // so satisfy the foreground notification contract immediately before dispatching.
        if (intent != null && Intent.ACTION_MEDIA_BUTTON == intent.action) {
            if (!isForeground) {
                try {
                    startForegroundCompat(buildNotification(currentState, currentCoverBitmap))
                    isForeground = true
                } catch (_: Throwable) {
                    // Ignore if foreground start is not allowed in current process state
                }
            }
            MediaButtonReceiver.handleIntent(mediaSession, intent)
            return START_NOT_STICKY
        }

        when (intent?.action) {
            ACTION_SYNC_STATE -> {
                applyState(currentState)
            }
            ACTION_PLAY -> {
                requestAudioFocus()
                YmAndroidBridge.dispatchMediaAction("play")
                if (currentState.isPlaying || isForeground) {
                    postNotification(currentState, promoteForeground = true)
                }
            }
            ACTION_PAUSE -> {
                resumeOnFocusGain = false
                YmAndroidBridge.dispatchMediaAction("pause")
            }
            ACTION_TOGGLE -> {
                if (currentState.isPlaying) {
                    resumeOnFocusGain = false
                    YmAndroidBridge.dispatchMediaAction("pause")
                } else {
                    requestAudioFocus()
                    YmAndroidBridge.dispatchMediaAction("play")
                }
            }
            ACTION_NEXT -> {
                YmAndroidBridge.dispatchMediaAction("next")
            }
            ACTION_PREV -> {
                YmAndroidBridge.dispatchMediaAction("prev")
            }
            ACTION_LIKE -> {
                YmAndroidBridge.dispatchMediaAction("like")
            }
            ACTION_STOP -> {
                stopPlaybackService()
                return START_NOT_STICKY
            }
            else -> {
                if (currentState.isPlaying) {
                    applyState(currentState)
                }
            }
        }

        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTaskRemoved(rootIntent: Intent?) {
        // When the user swipes YM away from Android Recents, the WebView tears down.
        // Stop cleanly so no orphan notification remains stuck.
        stopPlaybackService()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        isServiceRunning = false
        isCurrentlyPlaying = false
        isForeground = false

        releaseWakeLock()
        abandonAudioFocus()
        unregisterNoisyReceiver()

        try {
            mediaSession.isActive = false
            mediaSession.release()
        } catch (_: Throwable) {
            // Ignore teardown errors
        }

        try {
            notificationManager.cancel(NOTIFICATION_ID)
        } catch (_: Throwable) {
            // Ignore
        }

        YmPlayerWidgetProvider.updateAllWidgets(applicationContext)
        super.onDestroy()
    }

    private fun applyState(state: YmPlaybackState) {
        isCurrentlyPlaying = state.isPlaying

        if (state.isPlaying) {
            mediaSession.isActive = true
            requestAudioFocus()
            acquireWakeLock()
            registerNoisyReceiver()
        } else {
            releaseWakeLock()
            unregisterNoisyReceiver()
            // Keep mediaSession.isActive = true while paused so pressing Bluetooth Play
            // resumes YM instead of allowing official Yandex Music to hijack the headset.
        }

        val normalizedCover = normalizeCoverUrl(state.coverUrl)
        if (normalizedCover.isEmpty()) {
            currentCoverUrl = ""
            currentCoverBitmap = null
        } else if (normalizedCover != currentCoverUrl) {
            val cached = coverCache.get(normalizedCover)
            if (cached != null && !cached.isRecycled) {
                currentCoverUrl = normalizedCover
                currentCoverBitmap = cached
            } else {
                currentCoverUrl = normalizedCover
                loadCoverAsync(normalizedCover)
            }
        }

        updateMediaSessionState(state, currentCoverBitmap)
        postNotification(state, promoteForeground = state.isPlaying)
        YmPlayerWidgetProvider.updateAllWidgets(applicationContext)
    }

    private fun updateMediaSessionState(state: YmPlaybackState, artwork: Bitmap?) {
        val metadataBuilder = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, state.title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, state.artist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, state.album)

        if (state.durationMs > 0L) {
            metadataBuilder.putLong(MediaMetadataCompat.METADATA_KEY_DURATION, state.durationMs)
        }
        if (artwork != null && !artwork.isRecycled) {
            metadataBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, artwork)
            metadataBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON, artwork)
        }
        mediaSession.setMetadata(metadataBuilder.build())

        val playbackActions =
            PlaybackStateCompat.ACTION_PLAY or
                PlaybackStateCompat.ACTION_PAUSE or
                PlaybackStateCompat.ACTION_PLAY_PAUSE or
                PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
                PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
                PlaybackStateCompat.ACTION_STOP

        val pbState = if (state.isPlaying) {
            PlaybackStateCompat.STATE_PLAYING
        } else {
            PlaybackStateCompat.STATE_PAUSED
        }

        val likeAction = PlaybackStateCompat.CustomAction.Builder(
            CUSTOM_ACTION_LIKE,
            getString(R.string.ym_action_like),
            if (state.isLiked) R.drawable.ic_ym_heart_filled else R.drawable.ic_ym_heart_outline,
        ).build()

        val stateBuilder = PlaybackStateCompat.Builder()
            .setActions(playbackActions)
            .addCustomAction(likeAction)
            .setState(
                pbState,
                state.positionMs,
                if (state.isPlaying) 1.0f else 0.0f,
            )

        mediaSession.setPlaybackState(stateBuilder.build())
    }

    private fun postNotification(state: YmPlaybackState, promoteForeground: Boolean) {
        val notification = buildNotification(state, currentCoverBitmap)

        if (promoteForeground) {
            try {
                startForegroundCompat(notification)
                isForeground = true
            } catch (err: Throwable) {
                Log.w(TAG, "startForeground failed; posting regular notification", err)
                notifySafely(notification)
            }
        } else {
            if (isForeground) {
                stopForegroundCompat(removeNotification = false)
                isForeground = false
            }
            notifySafely(notification)
        }
    }

    private fun buildNotification(state: YmPlaybackState, artwork: Bitmap?): Notification {
        val prevIntent = buildServiceActionPendingIntent(this, ACTION_PREV, 101)
        val toggleIntent = buildServiceActionPendingIntent(this, ACTION_TOGGLE, 102)
        val nextIntent = buildServiceActionPendingIntent(this, ACTION_NEXT, 103)
        val likeIntent = buildServiceActionPendingIntent(this, ACTION_LIKE, 104)
        val stopIntent = buildServiceActionPendingIntent(this, ACTION_STOP, 105)

        val playPauseIcon = if (state.isPlaying) R.drawable.ic_ym_pause else R.drawable.ic_ym_play
        val playPauseLabel = getString(
            if (state.isPlaying) R.string.ym_action_pause else R.string.ym_action_play,
        )
        val likeIcon = if (state.isLiked) R.drawable.ic_ym_heart_filled else R.drawable.ic_ym_heart_outline

        val mediaStyle = MediaNotificationCompat.MediaStyle()
            .setMediaSession(mediaSession.sessionToken)
            .setShowActionsInCompactView(0, 1, 2)
            .setShowCancelButton(true)
            .setCancelButtonIntent(stopIntent)

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_ym_notification)
            .setContentTitle(state.title.ifBlank { "YM" })
            .setContentText(state.artist)
            .setSubText(state.album.ifBlank { null })
            .setContentIntent(buildOpenAppPendingIntent(this))
            .setDeleteIntent(stopIntent)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(state.isPlaying)
            .setStyle(mediaStyle)
            .addAction(
                NotificationCompat.Action(
                    R.drawable.ic_ym_prev,
                    getString(R.string.ym_action_prev),
                    prevIntent,
                ),
            )
            .addAction(
                NotificationCompat.Action(
                    playPauseIcon,
                    playPauseLabel,
                    toggleIntent,
                ),
            )
            .addAction(
                NotificationCompat.Action(
                    R.drawable.ic_ym_next,
                    getString(R.string.ym_action_next),
                    nextIntent,
                ),
            )
            .addAction(
                NotificationCompat.Action(
                    likeIcon,
                    getString(R.string.ym_action_like),
                    likeIntent,
                ),
            )

        if (artwork != null && !artwork.isRecycled) {
            builder.setLargeIcon(artwork)
        }

        return builder.build()
    }

    private fun startForegroundCompat(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun stopForegroundCompat(removeNotification: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(
                if (removeNotification) STOP_FOREGROUND_REMOVE else STOP_FOREGROUND_DETACH,
            )
        } else {
            @Suppress("DEPRECATION")
            stopForeground(removeNotification)
        }
    }

    private fun notifySafely(notification: Notification) {
        try {
            notificationManager.notify(NOTIFICATION_ID, notification)
        } catch (err: Throwable) {
            Log.w(TAG, "Unable to post media notification", err)
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val existing = notificationManager.getNotificationChannel(CHANNEL_ID)
        if (existing != null) return

        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.ym_media_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = getString(R.string.ym_media_channel_desc)
            setShowBadge(false)
            setSound(null, null)
            enableVibration(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        notificationManager.createNotificationChannel(channel)
    }

    private fun requestAudioFocus(): Boolean {
        if (hasAudioFocus) return true

        val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val attrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build()
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attrs)
                .setAcceptsDelayedFocusGain(true)
                .setWillPauseWhenDucked(false)
                .setOnAudioFocusChangeListener(audioFocusChangeListener, mainHandler)
                .build()
            audioFocusRequest = req
            audioManager.requestAudioFocus(req)
        } else {
            @Suppress("DEPRECATION")
            audioManager.requestAudioFocus(
                audioFocusChangeListener,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN,
            )
        }

        hasAudioFocus = (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
        return hasAudioFocus
    }

    private fun abandonAudioFocus() {
        if (!hasAudioFocus && audioFocusRequest == null) return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                audioFocusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
                audioFocusRequest = null
            } else {
                @Suppress("DEPRECATION")
                audioManager.abandonAudioFocus(audioFocusChangeListener)
            }
        } catch (_: Throwable) {
            // Ignore
        }
        hasAudioFocus = false
    }

    private fun acquireWakeLock() {
        try {
            val lock = wakeLock ?: return
            lock.acquire(WAKE_LOCK_TIMEOUT_MS)
        } catch (err: Throwable) {
            Log.w(TAG, "Failed to acquire PARTIAL_WAKE_LOCK", err)
        }
    }

    private fun releaseWakeLock() {
        try {
            val lock = wakeLock ?: return
            if (lock.isHeld) {
                lock.release()
            }
        } catch (_: Throwable) {
            // Ignore
        }
    }

    private fun registerNoisyReceiver() {
        if (noisyReceiverRegistered) return
        val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(becomingNoisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("UnspecifiedRegisterReceiverFlag")
                registerReceiver(becomingNoisyReceiver, filter)
            }
            noisyReceiverRegistered = true
        } catch (_: Throwable) {
            // Ignore
        }
    }

    private fun unregisterNoisyReceiver() {
        if (!noisyReceiverRegistered) return
        try {
            unregisterReceiver(becomingNoisyReceiver)
        } catch (_: Throwable) {
            // Ignore
        }
        noisyReceiverRegistered = false
    }

    private fun stopPlaybackService() {
        isCurrentlyPlaying = false
        currentState = currentState.copy(isPlaying = false)
        releaseWakeLock()
        abandonAudioFocus()
        unregisterNoisyReceiver()
        if (isForeground) {
            stopForegroundCompat(removeNotification = true)
            isForeground = false
        } else {
            try {
                notificationManager.cancel(NOTIFICATION_ID)
            } catch (_: Throwable) {
                // Ignore
            }
        }
        YmPlayerWidgetProvider.updateAllWidgets(applicationContext)
        stopSelf()
    }

    private fun loadCoverAsync(url: String) {
        coverExecutor.execute {
            val bmp = fetchCoverBitmap(url, MAX_NOTIFICATION_COVER_PX) ?: return@execute
            coverCache.put(url, bmp)
            mainHandler.post {
                if (currentCoverUrl == url && isServiceRunning) {
                    currentCoverBitmap = bmp
                    updateMediaSessionState(currentState, bmp)
                    postNotification(currentState, promoteForeground = currentState.isPlaying)
                    YmPlayerWidgetProvider.updateAllWidgets(applicationContext)
                }
            }
        }
    }

    companion object {
        private const val TAG = "YmMediaService"
        private const val CHANNEL_ID = "ym_media_playback"
        private const val NOTIFICATION_ID = 4401
        private const val MAX_NOTIFICATION_COVER_PX = 512
        private const val WAKE_LOCK_TIMEOUT_MS = 6L * 60L * 60L * 1000L

        const val ACTION_SYNC_STATE = "com.ym.desktop.action.SYNC_STATE"
        const val ACTION_PLAY = "com.ym.desktop.action.PLAY"
        const val ACTION_PAUSE = "com.ym.desktop.action.PAUSE"
        const val ACTION_TOGGLE = "com.ym.desktop.action.TOGGLE"
        const val ACTION_NEXT = "com.ym.desktop.action.NEXT"
        const val ACTION_PREV = "com.ym.desktop.action.PREV"
        const val ACTION_LIKE = "com.ym.desktop.action.LIKE"
        const val ACTION_STOP = "com.ym.desktop.action.STOP"
        private const val CUSTOM_ACTION_LIKE = "com.ym.desktop.custom.LIKE"

        private const val PREFS_NAME = "ym_widget_state"
        private const val KEY_TITLE = "title"
        private const val KEY_ARTIST = "artist"
        private const val KEY_ALBUM = "album"
        private const val KEY_COVER_URL = "coverUrl"
        private const val KEY_IS_LIKED = "isLiked"

        @Volatile
        var isCurrentlyPlaying: Boolean = false
            private set

        @Volatile
        var isServiceRunning: Boolean = false
            private set

        @Volatile
        var currentState: YmPlaybackState = YmPlaybackState()
            private set

        @Volatile
        var currentCoverBitmap: Bitmap? = null
            private set

        @Volatile
        var currentCoverUrl: String = ""
            private set

        private val coverCache = object : LruCache<String, Bitmap>(12) {}
        private val coverExecutor: ExecutorService = Executors.newSingleThreadExecutor()
        private val companionHandler = Handler(Looper.getMainLooper())

        fun syncPlaybackState(context: Context, state: YmPlaybackState) {
            val appCtx = context.applicationContext
            currentState = state
            isCurrentlyPlaying = state.isPlaying
            persistWidgetSnapshot(appCtx, state)

            if (state.isPlaying) {
                val intent = Intent(appCtx, YmMediaService::class.java).apply {
                    action = ACTION_SYNC_STATE
                }
                try {
                    ContextCompat.startForegroundService(appCtx, intent)
                } catch (err: Throwable) {
                    Log.w(TAG, "Failed to start foreground YmMediaService", err)
                    YmPlayerWidgetProvider.updateAllWidgets(appCtx)
                }
            } else if (isServiceRunning) {
                val intent = Intent(appCtx, YmMediaService::class.java).apply {
                    action = ACTION_SYNC_STATE
                }
                try {
                    appCtx.startService(intent)
                } catch (err: Throwable) {
                    Log.w(TAG, "Failed to update running YmMediaService", err)
                    YmPlayerWidgetProvider.updateAllWidgets(appCtx)
                }
            } else {
                // Service not running and playback is paused: load artwork & refresh widgets directly
                val normalized = normalizeCoverUrl(state.coverUrl)
                if (normalized.isNotEmpty() && normalized != currentCoverUrl) {
                    val cached = coverCache.get(normalized)
                    if (cached != null && !cached.isRecycled) {
                        currentCoverUrl = normalized
                        currentCoverBitmap = cached
                    } else {
                        currentCoverUrl = normalized
                        coverExecutor.execute {
                            val bmp = fetchCoverBitmap(normalized, MAX_NOTIFICATION_COVER_PX) ?: return@execute
                            coverCache.put(normalized, bmp)
                            companionHandler.post {
                                if (currentCoverUrl == normalized) {
                                    currentCoverBitmap = bmp
                                    YmPlayerWidgetProvider.updateAllWidgets(appCtx)
                                }
                            }
                        }
                    }
                }
                YmPlayerWidgetProvider.updateAllWidgets(appCtx)
            }
        }

        fun stopFromBridge(context: Context) {
            val appCtx = context.applicationContext
            isCurrentlyPlaying = false
            currentState = currentState.copy(isPlaying = false)

            if (isServiceRunning) {
                val intent = Intent(appCtx, YmMediaService::class.java).apply {
                    action = ACTION_STOP
                }
                try {
                    appCtx.startService(intent)
                } catch (_: Throwable) {
                    try {
                        appCtx.stopService(Intent(appCtx, YmMediaService::class.java))
                    } catch (_: Throwable) {
                        // Ignore
                    }
                }
            }
            YmPlayerWidgetProvider.updateAllWidgets(appCtx)
        }

        fun dispatchActionFromWidget(context: Context, action: String) {
            val appCtx = context.applicationContext
            if (YmAndroidBridge.isWebViewAttached()) {
                if (isServiceRunning) {
                    val serviceAction = when (action) {
                        "play" -> ACTION_PLAY
                        "pause" -> ACTION_PAUSE
                        "toggle" -> ACTION_TOGGLE
                        "next" -> ACTION_NEXT
                        "prev" -> ACTION_PREV
                        "like" -> ACTION_LIKE
                        else -> null
                    }
                    if (serviceAction != null) {
                        try {
                            appCtx.startService(
                                Intent(appCtx, YmMediaService::class.java).apply {
                                    this.action = serviceAction
                                },
                            )
                            return
                        } catch (_: Throwable) {
                            // Fall through to direct bridge dispatch
                        }
                    }
                }
                YmAndroidBridge.dispatchMediaAction(action)
            } else {
                // Cold-launch MainActivity and replay the requested widget action once WebView mounts
                val launchIntent = Intent(appCtx, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP
                    putExtra(MainActivity.EXTRA_MEDIA_ACTION, action)
                }
                try {
                    appCtx.startActivity(launchIntent)
                } catch (err: Throwable) {
                    Log.w(TAG, "Failed to launch MainActivity from widget", err)
                }
            }
        }

        fun getWidgetDisplayState(context: Context): YmPlaybackState {
            val live = currentState
            if (live.artist.isNotEmpty() || live.title != "YM" || live.isPlaying) {
                return live
            }
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val savedTitle = prefs.getString(KEY_TITLE, null)
            if (savedTitle.isNullOrBlank()) return live
            return YmPlaybackState(
                title = savedTitle,
                artist = prefs.getString(KEY_ARTIST, "") ?: "",
                album = prefs.getString(KEY_ALBUM, "") ?: "",
                coverUrl = prefs.getString(KEY_COVER_URL, "") ?: "",
                isPlaying = false,
                isLiked = prefs.getBoolean(KEY_IS_LIKED, false),
            )
        }

        fun buildOpenAppPendingIntent(context: Context): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            return PendingIntent.getActivity(
                context,
                100,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        private fun buildServiceActionPendingIntent(
            context: Context,
            action: String,
            requestCode: Int,
        ): PendingIntent {
            val intent = Intent(context, YmMediaService::class.java).apply {
                this.action = action
            }
            return PendingIntent.getService(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        private fun persistWidgetSnapshot(context: Context, state: YmPlaybackState) {
            if (state.title.isBlank()) return
            try {
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_TITLE, state.title)
                    .putString(KEY_ARTIST, state.artist)
                    .putString(KEY_ALBUM, state.album)
                    .putString(KEY_COVER_URL, state.coverUrl)
                    .putBoolean(KEY_IS_LIKED, state.isLiked)
                    .apply()
            } catch (_: Throwable) {
                // Ignore preference write errors
            }
        }

        private fun normalizeCoverUrl(raw: String): String {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) return ""
            return when {
                trimmed.startsWith("https://", ignoreCase = true) ||
                    trimmed.startsWith("http://", ignoreCase = true) -> trimmed
                trimmed.startsWith("//") -> "https:$trimmed"
                else -> ""
            }
        }

        private fun fetchCoverBitmap(urlString: String, maxSizePx: Int): Bitmap? {
            var conn: HttpURLConnection? = null
            return try {
                val url = URL(urlString)
                conn = (url.openConnection() as? HttpURLConnection) ?: return null
                conn.connectTimeout = 6000
                conn.readTimeout = 6000
                conn.instanceFollowRedirects = true
                conn.setRequestProperty("User-Agent", "YM-Android/1.0")
                if (conn.responseCode !in 200..299) return null

                val bytes = conn.inputStream.use { input ->
                    val out = ByteArrayOutputStream()
                    val buf = ByteArray(8192)
                    var total = 0
                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        total += read
                        if (total > 4 * 1024 * 1024) return null // 4 MB safety cap
                        out.write(buf, 0, read)
                    }
                    out.toByteArray()
                }

                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null

                var sampleSize = 1
                while (
                    (bounds.outWidth / sampleSize) > maxSizePx * 2 ||
                    (bounds.outHeight / sampleSize) > maxSizePx * 2
                ) {
                    sampleSize *= 2
                }

                val decodeOpts = BitmapFactory.Options().apply {
                    inSampleSize = sampleSize
                    inPreferredConfig = Bitmap.Config.ARGB_8888
                }
                val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts)
                    ?: return null

                if (decoded.width > maxSizePx || decoded.height > maxSizePx) {
                    val scale = maxSizePx.toFloat() / maxOf(decoded.width, decoded.height).toFloat()
                    val targetW = (decoded.width * scale).toInt().coerceAtLeast(1)
                    val targetH = (decoded.height * scale).toInt().coerceAtLeast(1)
                    val scaled = Bitmap.createScaledBitmap(decoded, targetW, targetH, true)
                    if (scaled !== decoded) decoded.recycle()
                    scaled
                } else {
                    decoded
                }
            } catch (err: Throwable) {
                Log.w(TAG, "Cover download failed for $urlString", err)
                null
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                    // Ignore
                }
            }
        }
    }
}
