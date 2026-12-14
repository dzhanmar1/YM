# YM_ANDROID_OVERLAY_PROGUARD_START
# Preserve WebView @JavascriptInterface methods and native Android media components under R8/ProGuard
-keep class com.ym.desktop.YmAndroidBridge { *; }
-keepclassmembers class com.ym.desktop.YmAndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.ym.desktop.YmMediaService { *; }
-keep class com.ym.desktop.YmPlayerWidgetProvider { *; }
# YM_ANDROID_OVERLAY_PROGUARD_END
