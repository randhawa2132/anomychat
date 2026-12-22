package org.anomychat.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.lang.ref.WeakReference;

/** The full-screen ringing screen. It shows only the caller, so chats stay hidden on a locked phone. */
public class IncomingCallActivity extends Activity {
    private static WeakReference<IncomingCallActivity> current = new WeakReference<>(null);
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String room;
    private boolean shown;
    private boolean closing;
    private static long leftUntil;

    static boolean isShown() {
        IncomingCallActivity screen = current.get();
        return screen != null && screen.shown;
    }

    static void leave(long until) {
        leftUntil = until;
    }

    /** Whether someone went back from this call's screen, so it does not return at once. */
    static boolean wasLeft(long until) {
        return leftUntil == until;
    }

    @Override
    protected void onStart() {
        super.onStart();
        shown = true;
    }

    @Override
    protected void onStop() {
        shown = false;
        super.onStop();
    }

    @Override
    protected void onPause() {
        if (isFinishing() && !closing) leftUntil = getIntent().getLongExtra("until", 0);
        super.onPause();
    }

    private void close() {
        closing = true;
        finish();
    }

    /** Closes the screen for this room, or any room when null. */
    static void close(String room) {
        IncomingCallActivity shown = current.get();
        if (shown != null && (room == null || room.equals(shown.room))) shown.runOnUiThread(shown::close);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_SECURE);
        showCall();
    }

    /** Another call can arrive while this screen is open. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        showCall();
    }

    private void showCall() {
        handler.removeCallbacksAndMessages(null);
        room = getIntent().getStringExtra("room");
        long left = getIntent().getLongExtra("until", 0) - System.currentTimeMillis();
        if (room == null || left <= 0) { close(); return; }
        current = new WeakReference<>(this);
        handler.postDelayed(this::close, left);
        setContentView(layout(Alerts.callNames(this, room, getIntent().getStringExtra("caller")), getIntent().getBooleanExtra("video", false)));
    }

    private View layout(String[] names, boolean video) {
        String title = names[0].isEmpty() ? getString(R.string.app_name) : names[0];
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setGravity(Gravity.CENTER_HORIZONTAL);
        page.setBackgroundColor(Color.rgb(17, 17, 18));
        page.setPadding(dp(24), dp(96), dp(24), dp(72));
        TextView picture = text(title.substring(0, title.offsetByCodePoints(0, 1)).toUpperCase(), 52);
        picture.setBackground(circle(Color.rgb(92, 64, 52)));
        page.addView(picture, new LinearLayout.LayoutParams(dp(128), dp(128)));
        TextView heading = text(title, 30);
        heading.setPadding(0, dp(28), 0, dp(8));
        page.addView(heading);
        page.addView(text(video ? "Incoming video call" : "Incoming voice call", 17));
        if (!names[1].isEmpty()) page.addView(text(names[1], 15));
        page.addView(new View(this), new LinearLayout.LayoutParams(1, 0, 1));
        LinearLayout buttons = new LinearLayout(this);
        buttons.addView(button("Decline", R.drawable.ic_phone_disconnect, Color.rgb(213, 66, 80), this::decline), new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        buttons.addView(button("Answer", R.drawable.ic_phone, Color.rgb(31, 157, 85), this::answer), new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        page.addView(buttons, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        return page;
    }

    private void decline() {
        Alerts.stopCall(this, room);
        AlertsPlugin.decline(room);
        close();
    }

    /** The phone must be unlocked first, because answering opens the chat app. */
    private void answer() {
        leave(getIntent().getLongExtra("until", 0));
        Alerts.manager(this).cancel("call:" + room, 1);
        KeyguardManager keyguard = getSystemService(KeyguardManager.class);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !keyguard.isKeyguardLocked()) { openApp(); return; }
        // The deadline keeps running, so cancelling the unlock cannot leave this screen open.
        keyguard.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
            @Override public void onDismissSucceeded() { openApp(); }
            @Override public void onDismissError() { openApp(); }
        });
    }

    private void openApp() {
        startActivity(Alerts.appIntent(this, Alerts.ANSWER, room));
        close();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (current.get() == this) current.clear();
        super.onDestroy();
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private TextView text(String value, int size) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(Color.WHITE);
        view.setGravity(Gravity.CENTER);
        return view;
    }

    private GradientDrawable circle(int color) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(64));
        return shape;
    }

    /** A round button with its label underneath. */
    private View button(String label, int icon, int color, Runnable action) {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER_HORIZONTAL);
        ImageButton button = new ImageButton(this);
        button.setImageResource(icon);
        button.setContentDescription(label);
        button.setBackground(circle(color));
        button.setOnClickListener((view) -> action.run());
        column.addView(button, new LinearLayout.LayoutParams(dp(76), dp(76)));
        TextView caption = text(label, 15);
        caption.setPadding(0, dp(10), 0, 0);
        column.addView(caption);
        return column;
    }
}
