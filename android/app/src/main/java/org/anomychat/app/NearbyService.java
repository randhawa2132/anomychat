package org.anomychat.app;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.ParcelUuid;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayOutputStream;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Exchanges encrypted packets with nearby phones over Bluetooth while emergency mode is on.
 * Every phone finds the others, connects to them, and writes packets in pieces: the first byte of a piece is 1 on the last one.
 */
@SuppressLint("MissingPermission") // The plugin asks for the permissions before it starts this.
public class NearbyService extends Service {
    interface Listener { void packet(byte[] packet); void peers(int count); }
    static Listener listener;
    static NearbyService running;

    private static final UUID SERVICE = UUID.fromString("5b0e7a52-6f0c-4d6e-9a1b-7c1d0f3e2a91");
    private static final UUID INBOX = UUID.fromString("5b0e7a53-6f0c-4d6e-9a1b-7c1d0f3e2a91");
    private static final int ID = 9;
    private static final int MAX_PACKET = 4096;
    private static final int MAX_PEERS = 6;
    private static final int MAX_WAITING = 400;

    private static class Peer {
        BluetoothGatt gatt;
        BluetoothGattCharacteristic inbox;
        int pieceBytes = 20;
        boolean writing = false;
        final ArrayDeque<byte[]> waiting = new ArrayDeque<>();
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<String, Peer> peers = new HashMap<>();
    private final Map<String, ByteArrayOutputStream> arriving = new HashMap<>();
    private BluetoothGattServer server;
    private BluetoothLeAdvertiser advertiser;
    private BluetoothLeScanner scanner;

    private final BroadcastReceiver bluetoothChanged = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            int state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, 0);
            if (state == BluetoothAdapter.STATE_ON) begin();
            else if (state == BluetoothAdapter.STATE_TURNING_OFF) end();
        }
    };

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (running != null) return START_NOT_STICKY;
        try { ServiceCompat.startForeground(this, ID, notification(), Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE : 0); }
        catch (RuntimeException error) { stopSelf(); return START_NOT_STICKY; }
        running = this;
        ContextCompat.registerReceiver(this, bluetoothChanged, new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED), ContextCompat.RECEIVER_EXPORTED);
        begin();
        return START_NOT_STICKY;
    }

    private void begin() {
        BluetoothManager manager = getSystemService(BluetoothManager.class);
        BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
        if (server != null || adapter == null || !adapter.isEnabled()) return;
        server = manager.openGattServer(this, incoming);
        if (server == null) return;
        BluetoothGattService service = new BluetoothGattService(SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY);
        service.addCharacteristic(new BluetoothGattCharacteristic(INBOX, BluetoothGattCharacteristic.PROPERTY_WRITE, BluetoothGattCharacteristic.PERMISSION_WRITE));
        server.addService(service);
        advertiser = adapter.getBluetoothLeAdvertiser();
        // Some phones can only find others; they still send to everyone they find.
        if (advertiser != null) advertiser.startAdvertising(
            new AdvertiseSettings.Builder().setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED).setConnectable(true).build(),
            new AdvertiseData.Builder().addServiceUuid(new ParcelUuid(SERVICE)).build(), advertised);
        scanner = adapter.getBluetoothLeScanner();
        if (scanner != null) scanner.startScan(
            Collections.singletonList(new ScanFilter.Builder().setServiceUuid(new ParcelUuid(SERVICE)).build()),
            new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_BALANCED).build(), found);
    }

    private void end() {
        try {
            if (scanner != null) scanner.stopScan(found);
            if (advertiser != null) advertiser.stopAdvertising(advertised);
        } catch (IllegalStateException ignored) { /* Bluetooth is already off. */ }
        for (Peer peer : peers.values()) if (peer.gatt != null) peer.gatt.close();
        peers.clear();
        arriving.clear();
        if (server != null) server.close();
        server = null;
        tellPeers();
    }

    private final AdvertiseCallback advertised = new AdvertiseCallback() {};

    private final ScanCallback found = new ScanCallback() {
        @Override public void onScanResult(int type, ScanResult result) {
            handler.post(() -> connect(result.getDevice()));
        }
    };

    private void connect(BluetoothDevice device) {
        String address = device.getAddress();
        if (server == null || peers.containsKey(address) || peers.size() >= MAX_PEERS) return;
        Peer peer = new Peer();
        peers.put(address, peer);
        peer.gatt = device.connectGatt(this, false, new BluetoothGattCallback() {
            @Override public void onConnectionStateChange(BluetoothGatt gatt, int status, int state) {
                handler.post(() -> {
                    if (state == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) { if (!gatt.requestMtu(517)) gatt.discoverServices(); }
                    else drop(address, peer, gatt);
                });
            }
            @Override public void onMtuChanged(BluetoothGatt gatt, int mtu, int status) {
                handler.post(() -> {
                    // Three bytes belong to Bluetooth, and one value holds at most 512.
                    if (status == BluetoothGatt.GATT_SUCCESS) peer.pieceBytes = Math.min(mtu - 3, 512);
                    gatt.discoverServices();
                });
            }
            @Override public void onServicesDiscovered(BluetoothGatt gatt, int status) {
                handler.post(() -> {
                    BluetoothGattService service = gatt.getService(SERVICE);
                    peer.inbox = service == null ? null : service.getCharacteristic(INBOX);
                    if (peer.inbox == null) drop(address, peer, gatt); else tellPeers();
                });
            }
            @Override public void onCharacteristicWrite(BluetoothGatt gatt, BluetoothGattCharacteristic inbox, int status) {
                handler.post(() -> {
                    peer.writing = false;
                    // Half a packet is useless, so the other phone is found again from the start.
                    if (status != BluetoothGatt.GATT_SUCCESS) drop(address, peer, gatt); else write(address, peer);
                });
            }
        }, BluetoothDevice.TRANSPORT_LE);
        // An attempt that never answers must not keep its place.
        handler.postDelayed(() -> { if (peers.get(address) == peer && peer.inbox == null) drop(address, peer, peer.gatt); }, 30000);
    }

    private void drop(String address, Peer peer, BluetoothGatt gatt) {
        if (gatt != null) gatt.close();
        if (peers.remove(address, peer)) tellPeers();
    }

    private void tellPeers() {
        int count = 0;
        for (Peer peer : peers.values()) if (peer.inbox != null) count++;
        if (listener != null) listener.peers(count);
    }

    void send(byte[] packet) {
        handler.post(() -> {
            for (Map.Entry<String, Peer> entry : new HashMap<>(peers).entrySet()) {
                Peer peer = entry.getValue();
                int size = peer.pieceBytes - 1;
                if (peer.inbox == null || peer.waiting.size() + packet.length / size >= MAX_WAITING) continue;
                for (int at = 0; at < packet.length; at += size) {
                    int end = Math.min(at + size, packet.length);
                    byte[] piece = new byte[end - at + 1];
                    piece[0] = (byte) (end == packet.length ? 1 : 0);
                    System.arraycopy(packet, at, piece, 1, end - at);
                    peer.waiting.add(piece);
                }
                write(entry.getKey(), peer);
            }
        });
    }

    @SuppressWarnings("deprecation")
    private void write(String address, Peer peer) {
        if (peer.writing || peer.waiting.isEmpty()) return;
        byte[] piece = peer.waiting.poll();
        boolean started;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) started = peer.gatt.writeCharacteristic(peer.inbox, piece, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == 0;
        else { peer.inbox.setValue(piece); started = peer.gatt.writeCharacteristic(peer.inbox); }
        peer.writing = started;
        if (!started) drop(address, peer, peer.gatt);
    }

    private final BluetoothGattServerCallback incoming = new BluetoothGattServerCallback() {
        @Override public void onConnectionStateChange(BluetoothDevice device, int status, int state) {
            if (state != BluetoothProfile.STATE_CONNECTED) handler.post(() -> arriving.remove(device.getAddress()));
        }
        @Override public void onCharacteristicWriteRequest(BluetoothDevice device, int request, BluetoothGattCharacteristic inbox, boolean prepared, boolean answer, int offset, byte[] value) {
            boolean good = !prepared && offset == 0 && value != null && value.length > 1 && INBOX.equals(inbox.getUuid());
            handler.post(() -> {
                if (answer && server != null) server.sendResponse(device, request, good ? BluetoothGatt.GATT_SUCCESS : BluetoothGatt.GATT_FAILURE, 0, null);
                if (good) receive(device.getAddress(), value);
            });
        }
    };

    private void receive(String address, byte[] piece) {
        ByteArrayOutputStream packet = arriving.computeIfAbsent(address, (key) -> new ByteArrayOutputStream());
        packet.write(piece, 1, piece.length - 1);
        if (packet.size() > MAX_PACKET) { arriving.remove(address); return; }
        if (piece[0] != 1) return;
        arriving.remove(address);
        if (listener != null) listener.packet(packet.toByteArray());
    }

    private Notification notification() {
        Alerts.createCallChannel(this);
        PendingIntent open = PendingIntent.getActivity(this, ID, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, "ongoing")
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setColor(ContextCompat.getColor(this, R.color.ic_launcher_background))
            .setContentTitle("Emergency mode is on")
            .setContentText("Looking for nearby phones. Uses more battery.")
            .setOngoing(true).setSilent(true).setShowWhen(false)
            .setContentIntent(open)
            .build();
    }

    @Override
    public void onTaskRemoved(Intent intent) {
        // Messages are read by the app itself, so there is nothing to do once it is closed.
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (running == this) { running = null; unregisterReceiver(bluetoothChanged); end(); }
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
