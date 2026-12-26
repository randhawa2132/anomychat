package org.anomychat.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.json.JSONException;
import org.json.JSONObject;

/** Builds every alert on the phone, so names never pass through Google or the server. */
final class Alerts {
    static final String ANSWER = "org.anomychat.app.ANSWER";
    static final String DECLINE = "org.anomychat.app.DECLINE";
    static final String OPEN = "org.anomychat.app.OPEN";
    static final int RING_MS = 50000;
    private static final int ID = 1;

    private Alerts() {}

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("alerts", Context.MODE_PRIVATE);
    }

    static final String SCREEN_FAILED = "screen_failed";

    static NotificationManager manager(Context context) {
        return context.getSystemService(NotificationManager.class);
    }

    /** The web app reads these channels to tell whether this build includes Firebase. */
    static void createChannels(Context context) {
        boolean firebase = context.getResources().getIdentifier("google_app_id", "string", context.getPackageName()) != 0;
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
        createCallChannel(context);
        manager(context).createNotificationChannel(messages);
        manager(context).createNotificationChannel(calls);
    }

    /** Silent: it only shows that a call is running. */
    static void createCallChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        manager(context).createNotificationChannel(new NotificationChannel("ongoing", "Ongoing calls", NotificationManager.IMPORTANCE_LOW));
    }

    /** The saved name for a room or person code. */
    static String name(Context context, String room) {
        try { return new JSONObject(prefs(context).getString("rooms", "{}")).optString(room, ""); }
        catch (JSONException error) { return ""; }
    }

    /** Only this app knows the key, so another app cannot open it and answer a call. */
    static String key(Context context) {
        String key = prefs(context).getString("key", null);
        if (key == null) {
            key = UUID.randomUUID().toString();
            prefs(context).edit().putString("key", key).apply();
        }
        return key;
    }

    static Intent appIntent(Context context, String action, String room) {
        return new Intent(context, MainActivity.class).setAction(action)
            .putExtra("room", room).putExtra("key", key(context))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }

    private static PendingIntent open(Context context, String action, String room) {
        return PendingIntent.getActivity(context, (action + room).hashCode(), appIntent(context, action, room), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static NotificationCompat.Builder builder(Context context, String channel, String title, String text) {
        return new NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setColor(ContextCompat.getColor(context, R.color.ic_launcher_background))
            .setContentTitle(title).setContentText(text)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true);
    }

    /** Phones set to hide sensitive content show this on the lock screen instead. */
    private static Notification generic(Context context, String channel, String title) {
        return builder(context, channel, title, context.getString(R.string.app_name)).build();
    }

    static void showMessage(Context context, String room) {
        String name = name(context, room);
        int count = prefs(context).getInt("count:" + room, 0) + 1;
        prefs(context).edit().putInt("count:" + room, count).apply();
        String text = count == 1 ? "New message" : count + " new messages";
        manager(context).notify("message:" + room, ID, builder(context, "messages", name.isEmpty() ? text : name, name.isEmpty() ? "Open the app to read it." : text)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setNumber(count)
            .setPublicVersion(generic(context, "messages", text))
            .setContentIntent(open(context, OPEN, room)).build());
    }

    static void showTest(Context context) {
        manager(context).notify("test", ID, builder(context, "messages", "Test alert", "Background alerts are ready on this phone.")
            .setDefaults(NotificationCompat.DEFAULT_ALL).setContentIntent(open(context, OPEN, "")).build());
    }

    /** "Dave", and the room as well when it has its own name. */
    static String[] callNames(Context context, String room, String caller) {
        String person = caller == null ? "" : name(context, caller);
        String place = name(context, room);
        if (person.isEmpty()) return new String[] { place, "" };
        return new String[] { person, place.equals(person) ? "" : place };
    }

    static void showCall(Context context, String room, String caller, boolean video, String ring) {
        String[] names = callNames(context, room, caller);
        String name = names[0];
        String title = video ? "Incoming video call" : "Incoming voice call";
        Intent screen = new Intent(context, IncomingCallActivity.class)
            .putExtra("room", room).putExtra("caller", caller).putExtra("video", video).putExtra("ring", ring).putExtra("until", System.currentTimeMillis() + RING_MS)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent fullScreen = PendingIntent.getActivity(context, ("screen" + room).hashCode(), screen, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        // Through the ringing screen, because Android lets only that one open on a locked phone.
        PendingIntent answer = PendingIntent.getActivity(context, ("answer" + room).hashCode(), new Intent(screen).setAction(ANSWER), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent decline = PendingIntent.getBroadcast(context, room.hashCode(), new Intent(context, DeclineReceiver.class).setAction(DECLINE).putExtra("room", room).putExtra("ring", ring), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Person person = new Person.Builder().setName(name.isEmpty() ? context.getString(R.string.app_name) : name).setImportant(true).build();
        Notification call = builder(context, "calls", title, names[1].isEmpty() ? title : title + " · " + names[1])
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(person, decline, answer).setIsVideo(video))
            .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
            .setVibrate(new long[] { 0, 800, 400, 800, 400, 800 })
            .setOngoing(true).setAutoCancel(false)
            .setTimeoutAfter(RING_MS)
            .setPublicVersion(generic(context, "calls", title))
            .addExtras(screen.getExtras())
            .setContentIntent(fullScreen)
            .setFullScreenIntent(fullScreen, true).build();
        // Repeats the ringtone until the call is answered, declined or stops.
        call.flags |= Notification.FLAG_INSISTENT;
        // Android opens the ringing screen only for a new alert, never for one that replaces another.
        cancelCall(context, room);
        manager(context).notify("call:" + room, (int) (System.currentTimeMillis() / 1000), call);
        showAgainAfterUnlock(context.getApplicationContext());
        checkScreen(context.getApplicationContext());
    }

    /** Android can say full-screen calls are allowed and still not show them, so this remembers what really happened. */
    private static void checkScreen(Context app) {
        KeyguardManager lock = app.getSystemService(KeyguardManager.class);
        if (Build.VERSION.SDK_INT < 34 || !lock.isKeyguardLocked() || manager(app).getCurrentInterruptionFilter() != NotificationManager.INTERRUPTION_FILTER_ALL) return;
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            StatusBarNotification ringing = ringing(app);
            if (ringing == null || !lock.isKeyguardLocked() || IncomingCallActivity.wasLeft(ringing.getNotification().extras.getLong("until"))) return;
            prefs(app).edit().putBoolean(SCREEN_FAILED, !IncomingCallActivity.isShown() && !MainActivity.visible).apply();
        }, 4000);
    }

    private static BroadcastReceiver unlocked;
    /** Unlocking can leave a ringing phone on its home screen, so the alert pops up again. */
    private static synchronized void showAgainAfterUnlock(Context app) {
        if (unlocked != null) return;
        unlocked = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                StatusBarNotification call = ringing(app);
                if (call != null && !IncomingCallActivity.isShown() && !MainActivity.visible) showAgain(app, call);
            }
        };
        ContextCompat.registerReceiver(app, unlocked, new IntentFilter(Intent.ACTION_USER_PRESENT), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    private static void showAgain(Context app, StatusBarNotification call) {
        Notification.Builder builder = Notification.Builder.recoverBuilder(app, call.getNotification());
        long left = call.getNotification().extras.getLong("until") - System.currentTimeMillis();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) builder.setTimeoutAfter(left);
        Notification again = builder.build();
        again.flags |= Notification.FLAG_INSISTENT;
        manager(app).notify(call.getTag(), call.getId(), again);
    }

    /** Stops the ringing for an answered call, and keeps its screen from coming back. */
    static void answered(Context context, String room) {
        StatusBarNotification call = ringing(context);
        if (call != null && call.getTag().equals("call:" + room)) IncomingCallActivity.leave(call.getNotification().extras.getLong("until"));
        stopCall(context, room);
    }

    static boolean isRinging(Context context) {
        StatusBarNotification call = ringing(context);
        return call != null && !IncomingCallActivity.wasLeft(call.getNotification().extras.getLong("until"));
    }

    /** The call ringing now, or null. */
    private static StatusBarNotification ringing(Context context) {
        for (StatusBarNotification shown : manager(context).getActiveNotifications()) {
            if (shown.getTag() != null && shown.getTag().startsWith("call:") && shown.getNotification().extras.getLong("until") > System.currentTimeMillis()) return shown;
        }
        return null;
    }

    /** Opening the app while it rings brings the call to the front, until the app shows the call itself. */
    static void showRinging(Activity app) {
        StatusBarNotification call = ringing(app);
        if (call == null) return;
        Bundle data = call.getNotification().extras;
        if (IncomingCallActivity.wasLeft(data.getLong("until"))) return;
        app.startActivity(new Intent(app, IncomingCallActivity.class)
            .putExtra("room", data.getString("room")).putExtra("caller", data.getString("caller"))
            .putExtra("video", data.getBoolean("video")).putExtra("ring", data.getString("ring")).putExtra("until", data.getLong("until")));
    }

    static void showMissed(Context context, String room, String caller) {
        stopCall(context, room);
        String[] names = callNames(context, room, caller);
        String name = names[0];
        manager(context).notify("missed:" + room, ID, builder(context, "messages", name.isEmpty() ? "Missed call" : name, name.isEmpty() ? "Tap to open the chat." : names[1].isEmpty() ? "Missed call" : "Missed call · " + names[1])
            .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
            .setPublicVersion(generic(context, "messages", "Missed call"))
            .setContentIntent(open(context, OPEN, room)).build());
    }

    static void cancelCall(Context context, String room) {
        for (StatusBarNotification shown : manager(context).getActiveNotifications()) if (("call:" + room).equals(shown.getTag())) manager(context).cancel(shown.getTag(), shown.getId());
    }

    static void stopCall(Context context, String room) {
        cancelCall(context, room);
        IncomingCallActivity.close(room);
    }

    /** Tells the caller through the server too, because the chat app may not be running. */
    static void decline(Context context, String room, String ring, Runnable done) {
        stopCall(context, room);
        AlertsPlugin.decline(room);
        SharedPreferences saved = prefs(context);
        String server = saved.getString("server", ""), pushKey = saved.getString("pushKey", ""), token = saved.getString("token", "");
        if (!server.startsWith("https://") || pushKey.isEmpty() || ring == null) { done.run(); return; }
        new Thread(() -> {
            HttpURLConnection request = null;
            try {
                request = (HttpURLConnection) new URL(server + "/_push/v1/decline").openConnection();
                request.setConnectTimeout(4000);
                request.setReadTimeout(4000);
                request.setDoOutput(true);
                request.setRequestProperty("Content-Type", "application/json");
                request.getOutputStream().write(new JSONObject().put("pushKey", pushKey).put("token", token).put("room", room).put("ring", ring).toString().getBytes(StandardCharsets.UTF_8));
                request.getResponseCode();
            } catch (IOException | JSONException error) { /* The caller stops by itself when nobody answers. */ }
            finally {
                if (request != null) request.disconnect();
                done.run();
            }
        }).start();
    }

    static void stopAllCalls(Context context) {
        for (StatusBarNotification shown : manager(context).getActiveNotifications()) {
            if (shown.getTag() != null && shown.getTag().startsWith("call:")) manager(context).cancel(shown.getTag(), shown.getId());
        }
        IncomingCallActivity.close(null);
    }

    /** Opening the app clears messages, but never a call that is still ringing. */
    static void clearMessages(Context context) {
        for (StatusBarNotification shown : manager(context).getActiveNotifications()) {
            String tag = shown.getTag();
            if (tag != null && (tag.startsWith("message:") || tag.startsWith("missed:") || tag.equals("test"))) manager(context).cancel(tag, shown.getId());
        }
        clearCounts(context);
    }

    static void clearAll(Context context) {
        manager(context).cancelAll();
        IncomingCallActivity.close(null);
        clearCounts(context);
    }

    private static void clearCounts(Context context) {
        SharedPreferences.Editor editor = prefs(context).edit();
        for (String entry : prefs(context).getAll().keySet()) if (entry.startsWith("count:")) editor.remove(entry);
        editor.apply();
    }
}
