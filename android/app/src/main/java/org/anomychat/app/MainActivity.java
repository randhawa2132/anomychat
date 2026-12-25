package org.anomychat.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    static volatile boolean visible = false;
    /** While Android's unlock prompt is in front. */
    static boolean asking = false;
    private static final int UNLOCK = 4711;
    private static final long LOCK_AFTER = 60000;
    private long leftAt = -LOCK_AFTER;
    private TextView cover;
    private Activity.ScreenCaptureCallback screenCaptureCallback;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AlertsPlugin.class);
        registerPlugin(UpdatePlugin.class);
        registerPlugin(FilesPlugin.class);
        registerPlugin(PhonePlugin.class);
        registerPlugin(NearbyPlugin.class);
        super.onCreate(savedInstanceState);
        // Blocks screenshots, screen recording and the recent-apps preview.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        Alerts.createChannels(this);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            /** Back first closes what is open in the app, and only then leaves it running in the background. */
            @Override
            public void handleOnBackPressed() {
                if (cover != null || bridge == null || bridge.getWebView() == null) { moveTaskToBack(true); return; }
                bridge.getWebView().evaluateJavascript("window.anomychatBack ? window.anomychatBack() : false", (handled) -> { if (!"true".equals(handled)) moveTaskToBack(true); });
            }
        });
    }

    @Override
    public void onStart() {
        super.onStart();
        visible = true;
        if (!asking && SystemClock.elapsedRealtime() - leftAt >= LOCK_AFTER && PhonePlugin.lockOn(this)) lock();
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

    /** Hides the chats until the phone's owner unlocks them. Calls keep working behind it. */
    private void lock() {
        if (cover == null) {
            cover = new TextView(this);
            cover.setText("Tap to unlock " + getString(R.string.app_name));
            cover.setTextColor(Color.WHITE);
            cover.setTextSize(18);
            cover.setGravity(Gravity.CENTER);
            cover.setBackgroundColor(Color.rgb(17, 17, 18));
            cover.setOnClickListener((view) -> lock());
            addContentView(cover, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            hideFromReaders(true);
        }
        Intent prompt = PhonePlugin.prompt(this);
        if (prompt == null) { uncover(); return; }
        asking = true;
        startActivityForResult(prompt, UNLOCK);
    }

    private void uncover() {
        if (cover != null) ((ViewGroup) cover.getParent()).removeView(cover);
        cover = null;
        hideFromReaders(false);
    }

    private void hideFromReaders(boolean hide) {
        if (bridge != null && bridge.getWebView() != null) bridge.getWebView().setImportantForAccessibility(hide ? View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS : View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request != UNLOCK) { super.onActivityResult(request, result, data); return; }
        asking = false;
        if (result == RESULT_OK) uncover();
    }

    @Override
    public void onResume() {
        super.onResume();
        Alerts.showRinging(this);
    }

    @Override
    public void onStop() {
        visible = false;
        if (!asking && cover == null) leftAt = SystemClock.elapsedRealtime();
        if (Build.VERSION.SDK_INT >= 34 && screenCaptureCallback != null) {
            unregisterScreenCaptureCallback(screenCaptureCallback);
            screenCaptureCallback = null;
        }
        super.onStop();
    }
}
