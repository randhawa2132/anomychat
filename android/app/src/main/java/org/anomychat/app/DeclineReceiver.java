package org.anomychat.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class DeclineReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String room = intent.getStringExtra("room");
        if (room == null) return;
        PendingResult waiting = goAsync();
        Alerts.decline(context, room, intent.getStringExtra("ring"), waiting::finish);
    }
}
