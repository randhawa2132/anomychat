package org.anomychat.app;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Base64;
import androidx.core.location.LocationManagerCompat;
import android.location.LocationManager;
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
            @Override public void peers(int count, boolean working) { notifyListeners("peers", new JSObject().put("count", count).put("working", working)); }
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
        if (adapter == null || !getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) { call.reject("This phone has no Bluetooth for nearby phones."); return; }
        LocationManager location = getContext().getSystemService(LocationManager.class);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && location != null && !LocationManagerCompat.isLocationEnabled(location)) { call.reject("Turn on Location first. Older phones need it to find Bluetooth devices."); return; }
        // With Bluetooth off the service waits for it, so nothing has to be switched on again later.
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

    @PluginMethod
    public void status(PluginCall call) {
        NearbyService service = NearbyService.running;
        // Asked on the thread that owns the connections.
        getActivity().runOnUiThread(() -> call.resolve(new JSObject()
            .put("running", service != null && service.working())
            .put("peers", service == null ? 0 : service.peerCount())
            .put("advertising", service != null && service.advertising())));
    }

    @PluginMethod
    public void alert(PluginCall call) {
        NearbyService service = NearbyService.running;
        if (service != null) service.alert();
        call.resolve();
    }
}
