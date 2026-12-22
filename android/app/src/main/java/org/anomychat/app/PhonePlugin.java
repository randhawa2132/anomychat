package org.anomychat.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;

/** The app lock and the loudspeaker. */
@CapacitorPlugin(name = "Phone")
public class PhonePlugin extends Plugin {
    static boolean lockOn(Context context) {
        return context.getSharedPreferences("lock", Context.MODE_PRIVATE).getBoolean("on", false)
            && context.getSystemService(KeyguardManager.class).isDeviceSecure();
    }

    /** Android's own prompt: fingerprint, face, or the phone's PIN. */
    static Intent prompt(Context context) {
        return context.getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent(context.getString(R.string.app_name), "Unlock to see your chats");
    }

    @PluginMethod
    public void lockState(PluginCall call) {
        call.resolve(new JSObject().put("on", lockOn(getContext())).put("available", getContext().getSystemService(KeyguardManager.class).isDeviceSecure()));
    }

    /** Turning it on or off needs the same unlock. */
    @PluginMethod
    public void setLock(PluginCall call) {
        Intent prompt = prompt(getContext());
        if (prompt == null) { call.reject("Set a screen lock in the phone's settings first."); return; }
        MainActivity.asking = true;
        try { startActivityForResult(call, prompt, "lockConfirmed"); }
        catch (ActivityNotFoundException error) {
            MainActivity.asking = false;
            call.reject("This phone could not show its unlock screen.");
        }
    }

    @ActivityCallback
    private void lockConfirmed(PluginCall call, ActivityResult result) {
        MainActivity.asking = false;
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_OK) getContext().getSharedPreferences("lock", Context.MODE_PRIVATE).edit().putBoolean("on", call.getBoolean("on", false)).apply();
        lockState(call);
    }

    @PluginMethod
    public void speakerState(PluginCall call) {
        AudioManager audio = getContext().getSystemService(AudioManager.class);
        boolean choice = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            List<AudioDeviceInfo> devices = audio.getAvailableCommunicationDevices();
            choice = pick(devices, true) != null && pick(devices, false) != null;
        }
        call.resolve(new JSObject().put("on", speakerOn(audio)).put("choice", choice));
    }

    @PluginMethod
    public void setSpeaker(PluginCall call) {
        AudioManager audio = getContext().getSystemService(AudioManager.class);
        boolean on = call.getBoolean("on", false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AudioDeviceInfo device = pick(audio.getAvailableCommunicationDevices(), on);
            if (device == null || !audio.setCommunicationDevice(device)) { call.reject("This phone could not switch the sound."); return; }
        } else audio.setSpeakerphoneOn(on);
        call.resolve(new JSObject().put("on", on));
    }

    @PluginMethod
    public void resetSpeaker(PluginCall call) {
        AudioManager audio = getContext().getSystemService(AudioManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.clearCommunicationDevice(); else audio.setSpeakerphoneOn(false);
        call.resolve();
    }

    private static boolean speakerOn(AudioManager audio) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return audio.isSpeakerphoneOn();
        AudioDeviceInfo device = audio.getCommunicationDevice();
        return device != null && device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER;
    }

    /** With the speaker off, a headset is used before the earpiece. */
    private static AudioDeviceInfo pick(List<AudioDeviceInfo> devices, boolean speaker) {
        AudioDeviceInfo earpiece = null;
        for (AudioDeviceInfo device : devices) {
            boolean loud = device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER;
            if (speaker && loud) return device;
            if (speaker || loud) continue;
            if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) earpiece = device; else return device;
        }
        return earpiece;
    }
}
