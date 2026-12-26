package org.anomychat.app;

import androidx.annotation.NonNull;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/** Turns the server's wake-up signals into alerts. */
public class AlertService extends MessagingService {
    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        String kind = data.get("kind");
        String room = data.get("room");
        if (kind == null) return;
        String caller = data.get("caller");
        if (caller != null && !caller.matches("[A-Za-z0-9_-]{22}")) caller = null;
        Alerts.createChannels(this);
        // The open app may be waiting on a dead connection.
        if (!kind.equals("message") && !kind.equals("test")) AlertsPlugin.callEvent("anomychat-wake", "{}");
        if (kind.equals("test")) { Alerts.showTest(this); return; }
        if (room == null || !room.matches("[A-Za-z0-9_-]{22}")) {
            if (kind.equals("message") && !MainActivity.visible) Alerts.showMessage(this, "");
            return;
        }
        switch (kind) {
            // The open app shows messages and rings by itself.
            case "message": if (!MainActivity.visible) Alerts.showMessage(this, room); break;
            case "call": if (!MainActivity.visible) Alerts.showCall(this, room, caller, "1".equals(data.get("video")), data.get("ring")); break;
            case "missed": if (MainActivity.visible) Alerts.stopCall(this, room); else Alerts.showMissed(this, room, caller); break;
            case "answered": Alerts.stopCall(this, room); break;
            default: break;
        }
    }
}
