package org.anomychat.app;

import android.Manifest;
import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

/** Runs during a call: keeps the microphone working in the background and notices normal phone calls. */
public class CallService extends Service {
    private static final String END = "org.anomychat.app.END_CALL";
    private static final int ID = 7;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean phoneBusy = false;
    private boolean watching = false;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) { stopSelf(); return START_NOT_STICKY; }
        if (END.equals(intent.getAction())) {
            AlertsPlugin.callEvent("anomychat-end-call", "{}");
            return START_NOT_STICKY;
        }
        Alerts.createCallChannel(this);
        Notification notification = notification(intent);
        try { ServiceCompat.startForeground(this, ID, notification, types(intent.getBooleanExtra("video", false))); }
        catch (RuntimeException error) {
            // Android refuses new camera use from the background; the running call keeps what it has.
            if (watching) Alerts.manager(this).notify(ID, notification);
            else { stopSelf(); return START_NOT_STICKY; }
        }
        if (!watching) { watching = true; watchPhone(); }
        return START_NOT_STICKY;
    }

    private int types(boolean video) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return 0;
        boolean camera = video && ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        return ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE | (camera ? ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA : 0);
    }

    /** The audio mode shows a phone call without needing permission to read calls. */
    private void watchPhone() {
        boolean busy = getSystemService(AudioManager.class).getMode() == AudioManager.MODE_IN_CALL;
        if (busy != phoneBusy) {
            phoneBusy = busy;
            AlertsPlugin.callEvent("anomychat-phone", "{\"busy\":" + busy + "}");
        }
        handler.postDelayed(this::watchPhone, 1000);
    }

    private Notification notification(Intent intent) {
        boolean held = intent.getBooleanExtra("held", false);
        long since = intent.getLongExtra("since", 0);
        String name = intent.getStringExtra("name");
        PendingIntent open = PendingIntent.getActivity(this, ID, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent end = PendingIntent.getService(this, ID, new Intent(this, CallService.class).setAction(END), PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, "ongoing")
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setColor(ContextCompat.getColor(this, R.color.ic_launcher_background))
            .setContentTitle(name == null || name.isEmpty() ? getString(R.string.app_name) : name)
            .setContentText(held ? "Call on hold. Tap to return." : "Call in progress. Tap to return.")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true).setSilent(true)
            .setShowWhen(since > 0).setUsesChronometer(since > 0).setWhen(since > 0 ? since : System.currentTimeMillis())
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(open)
            .addAction(0, "End", end)
            .build();
    }

    @Override
    public void onTaskRemoved(Intent intent) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
