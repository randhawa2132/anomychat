package org.anomychat.app;

import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private Activity.ScreenCaptureCallback screenCaptureCallback;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Blocks screenshots, screen recording and the recent-apps preview.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        createChannels();
    }

    // The web app reads these channels to tell whether this build includes Firebase.
    private void createChannels() {
        boolean firebase = getResources().getIdentifier("google_app_id", "string", getPackageName()) != 0;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !firebase) return;
        NotificationChannel messages = new NotificationChannel("messages", "Messages", NotificationManager.IMPORTANCE_HIGH);
        messages.enableVibration(true);
        NotificationChannel calls = new NotificationChannel("calls", "Calls", NotificationManager.IMPORTANCE_HIGH);
        calls.setVibrationPattern(new long[] { 0, 800, 400, 800, 400, 800 });
        calls.enableVibration(true);
        calls.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build());
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(messages);
        manager.createNotificationChannel(calls);
    }

    @Override
    public void onStart() {
        super.onStart();
        if (Build.VERSION.SDK_INT >= 34) {
            screenCaptureCallback = () -> {
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().post(() -> bridge.getWebView().evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('anomychat-screenshot',{detail:'blocked'}))", null));
                }
            };
            registerScreenCaptureCallback(getMainExecutor(), screenCaptureCallback);
        }
    }

    @Override
    public void onStop() {
        if (Build.VERSION.SDK_INT >= 34 && screenCaptureCallback != null) {
            unregisterScreenCaptureCallback(screenCaptureCallback);
            screenCaptureCallback = null;
        }
        super.onStop();
    }
}
