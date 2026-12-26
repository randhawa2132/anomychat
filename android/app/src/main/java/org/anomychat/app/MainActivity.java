package org.anomychat.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import java.lang.ref.WeakReference;

public class MainActivity extends BridgeActivity {
    static volatile boolean visible = false;
    /** While Android's unlock prompt is in front. */
    static boolean asking = false;
    private static final int UNLOCK = 4711;
    private static final long LOCK_AFTER = 60000;
    private long leftAt = -LOCK_AFTER;
    private TextView cover;
    private static WeakReference<MainActivity> current = new WeakReference<>(null);
    private static boolean answering = false;
    /** A call answered on a locked phone or app: only the call shows, and the locks stay on. */
    private boolean callOnly = false;
    private boolean appLocked = false;
    /** The unlock prompt waits until a ringing call is answered or declined. */
    private boolean lockLater = false;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private static final long CALL_START = 40000;
    private Activity.ScreenCaptureCallback screenCaptureCallback;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AlertsPlugin.class);
        registerPlugin(UpdatePlugin.class);
        registerPlugin(FilesPlugin.class);
        registerPlugin(PhonePlugin.class);
        registerPlugin(NearbyPlugin.class);
        super.onCreate(savedInstanceState);
        current = new WeakReference<>(this);
        // Blocks screenshots, screen recording and the recent-apps preview.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        Alerts.createChannels(this);
        takeCall();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            /** Back first closes what is open in the app, and only then leaves it running in the background. */
            @Override
            public void handleOnBackPressed() {
                if (callOnly) return;
                if (cover != null || bridge == null || bridge.getWebView() == null) { moveTaskToBack(true); return; }
                bridge.getWebView().evaluateJavascript("window.anomychatBack ? window.anomychatBack() : false", (handled) -> { if (!"true".equals(handled)) moveTaskToBack(true); });
            }
        });
    }

    @Override
    public void onStart() {
        super.onStart();
        visible = true;
        takeCall();
        if (!callOnly && !asking && lockDue()) {
            lockLater = Alerts.isRinging(this);
            if (lockLater) cover("Tap to unlock " + getString(R.string.app_name)); else lock();
        }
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
        cover("Tap to unlock " + getString(R.string.app_name));
        Intent prompt = PhonePlugin.prompt(this);
        if (prompt == null) { uncover(); return; }
        asking = true;
        startActivityForResult(prompt, UNLOCK);
    }

    private boolean lockDue() {
        return PhonePlugin.lockOn(this) && (cover != null || SystemClock.elapsedRealtime() - leftAt >= LOCK_AFTER);
    }

    private boolean phoneLocked() {
        return getSystemService(KeyguardManager.class).isKeyguardLocked();
    }

    private void cover(String text) {
        if (cover == null) {
            cover = new TextView(this);
            cover.setTextColor(Color.WHITE);
            cover.setTextSize(18);
            cover.setGravity(Gravity.CENTER);
            cover.setBackgroundColor(Color.rgb(17, 17, 18));
            cover.setOnClickListener((view) -> { if (!callOnly) lock(); });
            addContentView(cover, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            hideFromReaders(true);
        }
        cover.setText(text);
    }

    boolean isCovered() { return cover != null && !callOnly; }

    boolean isCallOnly() { return callOnly; }

    /** Called just before the ringing screen opens this one, so Android lets it show on a locked phone. */
    static void answer() {
        answering = true;
        MainActivity app = current.get();
        if (app != null) app.takeCall();
    }

    private void takeCall() {
        if (!answering) return;
        answering = false;
        lockLater = false;
        if (callOnly || !phoneLocked() && !lockDue()) return;
        appLocked = lockDue();
        callOnly = true;
        cover("Connecting…");
        showOverLock(true);
        tellCallOnly();
        handler.postDelayed(this::endCallOnly, CALL_START);
    }

    private void showOverLock(boolean on) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) { setShowWhenLocked(on); setTurnScreenOn(on); return; }
        int flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON;
        if (on) getWindow().addFlags(flags); else getWindow().clearFlags(flags);
    }

    private void tellCallOnly() {
        AlertsPlugin.callEvent("anomychat-call-only", "{\"on\":" + callOnly + "}");
    }

    void callWindow(boolean open) {
        if (!callOnly) return;
        if (!open) { endCallOnly(); return; }
        handler.removeCallbacksAndMessages(null);
        uncover();
    }

    /** The chats are covered before the page may show them again. */
    private void endCallOnly() {
        if (!callOnly) return;
        handler.removeCallbacksAndMessages(null);
        cover("");
        callOnly = false;
        showOverLock(false);
        tellCallOnly();
        if (phoneLocked()) moveTaskToBack(true);
        else if (appLocked) lock();
        else uncover();
    }

    /** From the call to the chats: the phone and the app are unlocked first. */
    void openChats() {
        if (!callOnly) return;
        if (phoneLocked() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(KeyguardManager.class).requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override public void onDismissSucceeded() { if (appLocked) openChats(); else leaveCallOnly(); }
            });
            return;
        }
        Intent prompt = phoneLocked() || !appLocked ? null : PhonePlugin.prompt(this);
        if (prompt == null) { if (!phoneLocked()) leaveCallOnly(); return; }
        asking = true;
        startActivityForResult(prompt, UNLOCK);
    }

    private void leaveCallOnly() {
        if (!callOnly) return;
        handler.removeCallbacksAndMessages(null);
        callOnly = appLocked = false;
        showOverLock(false);
        tellCallOnly();
        uncover();
    }

    /** Unlocking the phone during a call is enough when the app has no lock of its own. */
    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused && callOnly && cover == null && !appLocked && !phoneLocked()) leaveCallOnly();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (current.get() == this) current.clear();
        super.onDestroy();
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
        if (result != RESULT_OK) return;
        if (callOnly) leaveCallOnly(); else uncover();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (callOnly) return;
        Alerts.showRinging(this);
        if (lockLater && !Alerts.isRinging(this)) { lockLater = false; lock(); }
    }

    @Override
    public void onStop() {
        visible = false;
        if (!asking && cover == null && !callOnly) leftAt = SystemClock.elapsedRealtime();
        // Covered only while the call's screen was going away.
        if (!asking && !callOnly && cover != null && !PhonePlugin.lockOn(this)) uncover();
        if (Build.VERSION.SDK_INT >= 34 && screenCaptureCallback != null) {
            unregisterScreenCaptureCallback(screenCaptureCallback);
            screenCaptureCallback = null;
        }
        super.onStop();
    }
}
