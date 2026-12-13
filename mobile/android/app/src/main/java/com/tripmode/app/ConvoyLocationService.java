package com.tripmode.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Foreground service keeping live convoy location sharing active while screen is locked
 * or driver switches momentarily to another navigation/call app.
 */
public class ConvoyLocationService extends Service {

    public static final String CHANNEL_ID = "tripmode_convoy_live";
    public static final int NOTIFICATION_ID = 1001;
    public static final String ACTION_START = "com.tripmode.app.action.START_CONVOY";
    public static final String ACTION_STOP = "com.tripmode.app.action.STOP_CONVOY";
    public static final String EXTRA_TRIP_NAME = "tripName";

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        boolean hasFine =
                ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                        == PackageManager.PERMISSION_GRANTED;
        boolean hasCoarse =
                ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
                        == PackageManager.PERMISSION_GRANTED;

        if (!hasFine && !hasCoarse) {
            stopSelf();
            return START_NOT_STICKY;
        }

        String tripName = intent != null ? intent.getStringExtra(EXTRA_TRIP_NAME) : null;
        String title =
                tripName != null && !tripName.trim().isEmpty()
                        ? "Convoy Live · " + tripName.trim()
                        : "Trip Mode · Convoy Active";

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPending =
                PendingIntent.getActivity(
                        this,
                        0,
                        openIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent stopIntent = new Intent(this, ConvoyLocationService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending =
                PendingIntent.getService(
                        this,
                        1,
                        stopIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification notification =
                new NotificationCompat.Builder(this, CHANNEL_ID)
                        .setContentTitle(title)
                        .setContentText("Sharing live GPS with your convoy only while active")
                        .setSmallIcon(R.drawable.ic_tripmode_foreground)
                        .setOngoing(true)
                        .setOnlyAlertOnce(true)
                        .setPriority(NotificationCompat.PRIORITY_LOW)
                        .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
                        .setContentIntent(openPending)
                        .addAction(0, "Pause", stopPending)
                        .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }

        return START_STICKY;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureChannel() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel =
                new NotificationChannel(
                        CHANNEL_ID,
                        "Live Convoy Tracking",
                        NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Shown while Trip Mode shares your live convoy location");
        nm.createNotificationChannel(channel);
    }
}
