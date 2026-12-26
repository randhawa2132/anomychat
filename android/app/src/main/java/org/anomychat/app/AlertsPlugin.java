package org.anomychat.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;

/** Connects alerts to the web app: room names in, taps out. */
@CapacitorPlugin(name = "Alerts")
public class AlertsPlugin extends Plugin {
    private static WeakReference<AlertsPlugin> current = new WeakReference<>(null);

    @Override
    public void load() {
        current = new WeakReference<>(this);
        handle(getActivity().getIntent());
        if (declined != null) send("decline", declined, declinedAt);
        declined = null;
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        handle(intent);
    }

    private void handle(Intent intent) {
        String room = intent == null ? null : intent.getStringExtra("room");
        if (room == null || !Alerts.key(getContext()).equals(intent.getStringExtra("key"))) return;
        // Consumed, so reopening the app later does not repeat it.
        intent.removeExtra("key");
        boolean answer = Alerts.ANSWER.equals(intent.getAction());
        // Android can hand over an old tap again after closing the app.
        if (answer && intent.getLongExtra("until", 0) < System.currentTimeMillis()) return;
        if (answer) Alerts.answered(getContext(), room);
        send(answer ? "answer" : "open", room, System.currentTimeMillis());
    }

    private void send(String action, String room, long at) {
        JSObject event = new JSObject();
        event.put("action", action);
        event.put("room", room);
        event.put("at", at);
        notifyListeners("action", event, true);
    }

    private static String declined;
    private static long declinedAt;
    /** Tells the caller too, as soon as the app runs. */
    static void decline(String room) {
        AlertsPlugin plugin = current.get();
        if (plugin != null) { plugin.send("decline", room, System.currentTimeMillis()); return; }
        declined = room;
        declinedAt = System.currentTimeMillis();
    }

    @PluginMethod
    public void setRooms(PluginCall call) {
        Alerts.prefs(getContext()).edit().putString("rooms", call.getObject("rooms", new JSObject()).toString())
            .putString("server", call.getString("server", "")).putString("pushKey", call.getString("pushKey", "")).putString("token", call.getString("token", "")).apply();
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        Alerts.clearAll(getContext());
        Alerts.prefs(getContext()).edit().clear().apply();
        call.resolve();
    }

    @PluginMethod
    public void stopRinging(PluginCall call) {
        // While the phone's own ringing screen is in front, it keeps ringing until someone chooses.
        boolean stop = call.getBoolean("always", true) || !(IncomingCallActivity.isShown() || app().isCovered());
        if (stop) Alerts.stopAllCalls(getContext());
        call.resolve(new JSObject().put("stopped", stop));
    }

    private MainActivity app() { return (MainActivity) getActivity(); }

    @PluginMethod
    public void callOnly(PluginCall call) {
        call.resolve(new JSObject().put("on", app().isCallOnly()));
    }

    /** The web app shows the call and hides everything else, or the call is over. */
    @PluginMethod
    public void callWindow(PluginCall call) {
        boolean open = call.getBoolean("open", false);
        app().runOnUiThread(() -> app().callWindow(open));
        call.resolve();
    }

    @PluginMethod
    public void openChats(PluginCall call) {
        app().runOnUiThread(app()::openChats);
        call.resolve();
    }

    @PluginMethod
    public void setCall(PluginCall call) {
        Intent service = new Intent(getContext(), CallService.class);
        try {
            if (!call.getBoolean("active", false)) getContext().stopService(service);
            else getContext().startService(service
                .putExtra("name", call.getString("name", "")).putExtra("video", call.getBoolean("video", false))
                .putExtra("held", call.getBoolean("held", false)).putExtra("since", call.getLong("since", 0L)));
        } catch (IllegalStateException error) { /* The app is in the background; the call goes on without it. */ }
        call.resolve();
    }

    /** Tells the web app about the phone's own calls, or that "End" was tapped. */
    static void callEvent(String name, String data) {
        AlertsPlugin plugin = current.get();
        if (plugin != null) plugin.getBridge().triggerWindowJSEvent(name, data);
    }

    @Override
    protected void handleOnDestroy() {
        getContext().stopService(new Intent(getContext(), CallService.class));
    }

    @PluginMethod
    public void fullScreenAllowed(PluginCall call) {
        call.resolve(new JSObject().put("allowed", Build.VERSION.SDK_INT < 34 || Alerts.manager(getContext()).canUseFullScreenIntent() && !Alerts.prefs(getContext()).getBoolean(Alerts.SCREEN_FAILED, false)));
    }

    @PluginMethod
    public void openFullScreenSettings(PluginCall call) {
        Alerts.prefs(getContext()).edit().remove(Alerts.SCREEN_FAILED).apply();
        if (Build.VERSION.SDK_INT >= 34) getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getContext().getPackageName())));
        call.resolve();
    }
}
