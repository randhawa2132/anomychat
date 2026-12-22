package org.anomychat.app;

import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    static volatile boolean visible = false;
    private Activity.ScreenCaptureCallback screenCaptureCallback;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AlertsPlugin.class);
        registerPlugin(UpdatePlugin.class);
        super.onCreate(savedInstanceState);
        // Blocks screenshots, screen recording and the recent-apps preview.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        Alerts.createChannels(this);
    }

    @Override
    public void onStart() {
        super.onStart();
        visible = true;
        Alerts.clearMessages(this);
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
    public void onResume() {
        super.onResume();
        Alerts.showRinging(this);
    }

    @Override
    public void onStop() {
        visible = false;
        if (Build.VERSION.SDK_INT >= 34 && screenCaptureCallback != null) {
            unregisterScreenCaptureCallback(screenCaptureCallback);
            screenCaptureCallback = null;
        }
        super.onStop();
    }
}
