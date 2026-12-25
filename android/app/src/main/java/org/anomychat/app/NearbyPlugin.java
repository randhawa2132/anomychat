package org.anomychat.app;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Lets the app send and receive packets through nearby phones. */
@CapacitorPlugin(name = "Nearby", permissions = {
    @Permission(alias = "nearby", strings = { Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT }),
    // Before Android 12, finding Bluetooth devices counted as location.
    @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION })
})
public class NearbyPlugin extends Plugin {
    private static String needed() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? "nearby" : "location";
    }

    @Override
    public void load() {
        NearbyService.listener = new NearbyService.Listener() {
            @Override public void packet(byte[] packet) { notifyListeners("packet", new JSObject().put("data", Base64.encodeToString(packet, Base64.NO_WRAP))); }
            @Override public void peers(int count) { notifyListeners("peers", new JSObject().put("count", count)); }
        };
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState(needed()) != PermissionState.GRANTED) requestPermissionForAlias(needed(), call, "asked");
        else begin(call);
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        if (getPermissionState(needed()) == PermissionState.GRANTED) begin(call);
        else call.reject("Allow nearby devices for AnomyChat in your phone's settings.");
    }

    private void begin(PluginCall call) {
        BluetoothManager manager = getContext().getSystemService(BluetoothManager.class);
        BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
        if (adapter == null || !getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) { call.reject("This phone has no Bluetooth."); return; }
        if (!adapter.isEnabled()) { call.reject("Turn on Bluetooth first."); return; }
        try { ContextCompat.startForegroundService(getContext(), new Intent(getContext(), NearbyService.class)); call.resolve(); }
        catch (RuntimeException error) { call.reject("Open the app and try again."); }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), NearbyService.class));
        call.resolve();
    }

    @PluginMethod
    public void send(PluginCall call) {
        NearbyService service = NearbyService.running;
        if (service == null) { call.reject("Emergency mode is off."); return; }
        try { service.send(Base64.decode(call.getString("data", ""), Base64.DEFAULT)); call.resolve(); }
        catch (IllegalArgumentException error) { call.reject("Could not send."); }
    }
}
