package com.ym.desktop

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews

/**
 * Native Android Home Screen Widget (4x1 compact, resizable to 4x2 expanded)
 * with YM's dark obsidian glassmorphic aesthetic, rounded album art, and live playback controls.
 */
class YmPlayerWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
    ) {
        for (appWidgetId in appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId)
        }
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle,
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
        updateSingleWidget(context, appWidgetManager, appWidgetId, newOptions)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        val action = when (intent.action) {
            ACTION_WIDGET_PREV -> "prev"
            ACTION_WIDGET_TOGGLE -> "toggle"
            ACTION_WIDGET_NEXT -> "next"
            ACTION_WIDGET_LIKE -> "like"
            else -> null
        }
        if (action != null) {
            YmMediaService.dispatchActionFromWidget(context, action)
        }
    }

    companion object {
        const val ACTION_WIDGET_PREV = "com.ym.desktop.widget.ACTION_PREV"
        const val ACTION_WIDGET_TOGGLE = "com.ym.desktop.widget.ACTION_TOGGLE"
        const val ACTION_WIDGET_NEXT = "com.ym.desktop.widget.ACTION_NEXT"
        const val ACTION_WIDGET_LIKE = "com.ym.desktop.widget.ACTION_LIKE"

        private const val TALL_LAYOUT_MIN_HEIGHT_DP = 110
        private const val WIDGET_ART_SIZE_PX = 220

        fun updateAllWidgets(context: Context) {
            try {
                val appCtx = context.applicationContext
                val manager = AppWidgetManager.getInstance(appCtx) ?: return
                val component = ComponentName(appCtx, YmPlayerWidgetProvider::class.java)
                val ids = manager.getAppWidgetIds(component)
                if (ids == null || ids.isEmpty()) return
                for (id in ids) {
                    updateSingleWidget(appCtx, manager, id)
                }
            } catch (_: Throwable) {
                // Ignore if widget host is unavailable
            }
        }

        private fun updateSingleWidget(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetId: Int,
            explicitOptions: Bundle? = null,
        ) {
            val options = explicitOptions ?: appWidgetManager.getAppWidgetOptions(appWidgetId)
            val minHeightDp = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) ?: 0
            val useTallLayout = minHeightDp >= TALL_LAYOUT_MIN_HEIGHT_DP

            val layoutId = if (useTallLayout) {
                R.layout.widget_ym_player_tall
            } else {
                R.layout.widget_ym_player
            }

            val views = RemoteViews(context.packageName, layoutId)
            val state = YmMediaService.getWidgetDisplayState(context)

            val displayTitle = state.title.ifBlank { context.getString(R.string.ym_widget_idle_title) }
            val displayArtist = state.artist.ifBlank { context.getString(R.string.ym_widget_idle_subtitle) }

            views.setTextViewText(R.id.widget_title, displayTitle)
            views.setTextViewText(R.id.widget_artist, displayArtist)

            if (useTallLayout) {
                val albumText = state.album.trim()
                if (albumText.isNotEmpty()) {
                    views.setTextViewText(R.id.widget_album, albumText)
                    views.setViewVisibility(R.id.widget_album, View.VISIBLE)
                } else {
                    views.setViewVisibility(R.id.widget_album, View.GONE)
                }
                views.setImageViewResource(
                    R.id.widget_btn_like,
                    if (state.isLiked) R.drawable.ic_ym_heart_filled else R.drawable.ic_ym_heart_outline,
                )
                views.setOnClickPendingIntent(
                    R.id.widget_btn_like,
                    buildBroadcastPendingIntent(context, ACTION_WIDGET_LIKE, 204),
                )
            }

            val coverBitmap = YmMediaService.currentCoverBitmap
            if (coverBitmap != null && !coverBitmap.isRecycled) {
                val rounded = createRoundedSquareBitmap(coverBitmap, WIDGET_ART_SIZE_PX, 28f)
                if (rounded != null) {
                    views.setImageViewBitmap(R.id.widget_cover, rounded)
                } else {
                    views.setImageViewResource(R.id.widget_cover, R.drawable.ic_ym_music_placeholder)
                }
            } else {
                views.setImageViewResource(R.id.widget_cover, R.drawable.ic_ym_music_placeholder)
            }

            views.setImageViewResource(
                R.id.widget_btn_play_pause,
                if (state.isPlaying) R.drawable.ic_ym_pause_dark else R.drawable.ic_ym_play_dark,
            )
            views.setContentDescription(
                R.id.widget_btn_play_pause,
                context.getString(
                    if (state.isPlaying) R.string.ym_action_pause else R.string.ym_action_play,
                ),
            )

            // Open YM when tapping widget background, cover, or track text
            val openAppIntent = YmMediaService.buildOpenAppPendingIntent(context)
            views.setOnClickPendingIntent(R.id.widget_root, openAppIntent)
            views.setOnClickPendingIntent(R.id.widget_cover, openAppIntent)
            views.setOnClickPendingIntent(R.id.widget_meta_container, openAppIntent)

            // Playback transport controls wired via explicit broadcasts
            views.setOnClickPendingIntent(
                R.id.widget_btn_prev,
                buildBroadcastPendingIntent(context, ACTION_WIDGET_PREV, 201),
            )
            views.setOnClickPendingIntent(
                R.id.widget_btn_play_pause,
                buildBroadcastPendingIntent(context, ACTION_WIDGET_TOGGLE, 202),
            )
            views.setOnClickPendingIntent(
                R.id.widget_btn_next,
                buildBroadcastPendingIntent(context, ACTION_WIDGET_NEXT, 203),
            )

            appWidgetManager.updateAppWidget(appWidgetId, views)
        }

        private fun buildBroadcastPendingIntent(
            context: Context,
            action: String,
            requestCode: Int,
        ): PendingIntent {
            val intent = Intent(context, YmPlayerWidgetProvider::class.java).apply {
                this.action = action
            }
            return PendingIntent.getBroadcast(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        private fun createRoundedSquareBitmap(
            source: Bitmap,
            sizePx: Int,
            cornerRadiusPx: Float,
        ): Bitmap? {
            return try {
                val output = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
                val canvas = Canvas(output)
                val paint = Paint(Paint.ANTI_ALIAS_FLAG)
                val destRect = RectF(0f, 0f, sizePx.toFloat(), sizePx.toFloat())

                canvas.drawRoundRect(destRect, cornerRadiusPx, cornerRadiusPx, paint)
                paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN)

                // Center-crop square from source bitmap
                val srcW = source.width
                val srcH = source.height
                val side = minOf(srcW, srcH)
                val left = (srcW - side) / 2
                val top = (srcH - side) / 2
                val srcRect = Rect(left, top, left + side, top + side)

                canvas.drawBitmap(source, srcRect, destRect, paint)
                output
            } catch (_: Throwable) {
                null
            }
        }
    }
}
