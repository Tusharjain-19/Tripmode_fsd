# Preserve line numbers and filenames for obfuscated crash stack traces
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Keep Trip Mode Capacitor native bridge plugin & foreground service
-keep class com.tripmode.app.TripModeNativePlugin { *; }
-keep class com.tripmode.app.ConvoyLocationService { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public *;
    @com.getcapacitor.annotation.PermissionCallback *;
}
