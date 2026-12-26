package org.anomychat.app;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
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
import android.bluetooth.BluetoothStatusCodes;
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
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayOutputStream;
import java.security.SecureRandom;
import java.util.ArrayDeque;
import java.util.Arrays;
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
    interface Listener { void packet(byte[] packet); void peers(int count, boolean working); }
    static Listener listener;
    static NearbyService running;

    private static final UUID SERVICE = UUID.fromString("5b0e7a52-6f0c-4d6e-9a1b-7c1d0f3e2a91");
    private static final UUID INBOX = UUID.fromString("5b0e7a53-6f0c-4d6e-9a1b-7c1d0f3e2a91");
    /** A random value for as long as this is on. A phone's address changes every few minutes, and this shows it is still the same phone. */
    private static final UUID WHO = UUID.fromString("5b0e7a54-6f0c-4d6e-9a1b-7c1d0f3e2a91");
    private static final int ID = 9;
    private static final int MESSAGE_ID = 10;
    private static final int MAX_PACKET = 4096;
    private static final int MAX_PEERS = 6;
    /** More than the app ever offers at once. */
    private static final int MAX_WAITING = 300;
    private static final int MAX_ARRIVING = 100;
    private static final int WINDOW_MS = 10000;
    private static final int RETRY_MS = 10000;

    private static class Peer {
        BluetoothGatt gatt;
        BluetoothGattCharacteristic inbox;
        String who;
        int pieceBytes = 20;
        boolean writing = false;
        final ArrayDeque<byte[]> waiting = new ArrayDeque<>();
        final ArrayDeque<byte[]> pieces = new ArrayDeque<>();
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<String, Peer> peers = new HashMap<>();
    private final Map<String, ByteArrayOutputStream> arriving = new HashMap<>();
    /** Addresses that turned out to be a phone that is already connected. */
    private final Map<String, String> sameAs = new HashMap<>();
    private final Map<String, Long> retryAt = new HashMap<>();
    private final byte[] me = new byte[8];
    private BluetoothGattServer server;
    private BluetoothLeAdvertiser advertiser;
    private BluetoothLeScanner scanner;
    private boolean advertising;
    /** The battery state the advertising was started for, or null while it is off. */
    private Boolean advertisedSaving;
    /** How the search runs now: off, saving battery, or normal. */
    private int searching = SEARCH_OFF;
    private static final int SEARCH_OFF = 0, SEARCH_SAVING = 1, SEARCH_NORMAL = 2;
    private long windowStart;
    private int arrived;

    private final BroadcastReceiver changed = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (!BluetoothAdapter.ACTION_STATE_CHANGED.equals(intent.getAction())) { tune(); return; }
            int state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, 0);
            if (state == BluetoothAdapter.STATE_ON) begin();
            else if (state == BluetoothAdapter.STATE_TURNING_OFF) end();
        }
    };

    boolean working() { return server != null; }
    boolean advertising() { return advertising; }
    int peerCount() {
        int count = 0;
        for (Peer peer : peers.values()) if (peer.inbox != null) count++;
        return count;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (running != null) return START_NOT_STICKY;
        try { ServiceCompat.startForeground(this, ID, notification(), Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE : 0); }
        catch (RuntimeException error) { stopSelf(); return START_NOT_STICKY; }
        running = this;
        IntentFilter filter = new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED);
        filter.addAction(Intent.ACTION_BATTERY_LOW);
        filter.addAction(Intent.ACTION_BATTERY_OKAY);
        filter.addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED);
        ContextCompat.registerReceiver(this, changed, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        begin();
        return START_NOT_STICKY;
    }

    private void begin() {
        BluetoothManager manager = getSystemService(BluetoothManager.class);
        BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
        if (server != null || adapter == null || !adapter.isEnabled()) return;
        server = manager.openGattServer(this, incoming);
        if (server == null) return;
        new SecureRandom().nextBytes(me);
        BluetoothGattService service = new BluetoothGattService(SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY);
        service.addCharacteristic(new BluetoothGattCharacteristic(INBOX, BluetoothGattCharacteristic.PROPERTY_WRITE, BluetoothGattCharacteristic.PERMISSION_WRITE));
        service.addCharacteristic(new BluetoothGattCharacteristic(WHO, BluetoothGattCharacteristic.PROPERTY_READ, BluetoothGattCharacteristic.PERMISSION_READ));
        server.addService(service);
        advertiser = adapter.getBluetoothLeAdvertiser();
        scanner = adapter.getBluetoothLeScanner();
        tune();
        tellPeers();
    }

    private boolean savingBattery() {
        PowerManager power = getSystemService(PowerManager.class);
        Intent battery = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        int level = battery == null ? 100 : battery.getIntExtra("level", 100) * 100 / Math.max(1, battery.getIntExtra("scale", 100));
        return (power != null && power.isPowerSaveMode()) || level < 20;
    }

    /** Uses less power on a low battery, and stops searching while every place is taken. Other phones can still find this one. */
    private void tune() {
        if (server == null) return;
        boolean saving = savingBattery();
        int wanted = peers.size() >= MAX_PEERS ? SEARCH_OFF : saving ? SEARCH_SAVING : SEARCH_NORMAL;
        try {
            if (scanner != null && wanted != searching) {
                if (searching != SEARCH_OFF) scanner.stopScan(found);
                if (wanted != SEARCH_OFF) scanner.startScan(
                    Collections.singletonList(new ScanFilter.Builder().setServiceUuid(new ParcelUuid(SERVICE)).build()),
                    new ScanSettings.Builder().setScanMode(saving ? ScanSettings.SCAN_MODE_LOW_POWER : ScanSettings.SCAN_MODE_BALANCED).build(), found);
                searching = wanted;
            }
            // Some phones can only find others; they still send to everyone they find.
            if (advertiser != null && (advertisedSaving == null || advertisedSaving != saving)) {
                if (advertisedSaving != null) advertiser.stopAdvertising(advertised);
                advertiser.startAdvertising(
                    new AdvertiseSettings.Builder().setAdvertiseMode(saving ? AdvertiseSettings.ADVERTISE_MODE_LOW_POWER : AdvertiseSettings.ADVERTISE_MODE_BALANCED).setConnectable(true).build(),
                    new AdvertiseData.Builder().addServiceUuid(new ParcelUuid(SERVICE)).build(), advertised);
                advertisedSaving = saving;
            }
        } catch (IllegalStateException ignored) { /* Bluetooth has just gone off; this runs again when it is back. */ }
    }

    private void end() {
        try {
            if (scanner != null && searching != SEARCH_OFF) scanner.stopScan(found);
            if (advertiser != null) advertiser.stopAdvertising(advertised);
        } catch (IllegalStateException ignored) { /* Bluetooth is already off. */ }
        searching = SEARCH_OFF;
        advertisedSaving = null;
        advertising = false;
        for (Peer peer : peers.values()) if (peer.gatt != null) peer.gatt.close();
        peers.clear();
        arriving.clear();
        sameAs.clear();
        retryAt.clear();
        if (server != null) server.close();
        server = null;
        tellPeers();
    }

    private final AdvertiseCallback advertised = new AdvertiseCallback() {
        @Override public void onStartSuccess(AdvertiseSettings settings) { advertising = true; }
        @Override public void onStartFailure(int error) { advertising = error == ADVERTISE_FAILED_ALREADY_STARTED; }
    };

    private final ScanCallback found = new ScanCallback() {
        @Override public void onScanResult(int type, ScanResult result) {
            handler.post(() -> connect(result.getDevice()));
        }
    };

    private void connect(BluetoothDevice device) {
        String address = device.getAddress();
        if (server == null || peers.containsKey(address) || peers.size() >= MAX_PEERS) return;
        Long retry = retryAt.get(address);
        if (retry != null && retry > System.currentTimeMillis()) return;
        String known = sameAs.get(address);
        if (known != null) for (Peer other : peers.values()) if (known.equals(other.who)) return;
        // Tried again only after a pause, so a phone that cannot connect does not drain the battery.
        if (retryAt.size() > 200) retryAt.clear();
        retryAt.put(address, System.currentTimeMillis() + RETRY_MS);
        Peer peer = new Peer();
        peers.put(address, peer);
        tune();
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
                    BluetoothGattCharacteristic inbox = service == null ? null : service.getCharacteristic(INBOX);
                    BluetoothGattCharacteristic who = service == null ? null : service.getCharacteristic(WHO);
                    if (inbox == null) drop(address, peer, gatt);
                    else if (who == null || !gatt.readCharacteristic(who)) ready(peer, inbox);
                });
            }
            @Override public void onCharacteristicRead(BluetoothGatt gatt, BluetoothGattCharacteristic who, byte[] value, int status) {
                handler.post(() -> named(gatt, value, status));
            }
            @SuppressWarnings("deprecation")
            @Override public void onCharacteristicRead(BluetoothGatt gatt, BluetoothGattCharacteristic who, int status) {
                // Before Android 13 only this one is called.
                byte[] value = who.getValue();
                handler.post(() -> named(gatt, value, status));
            }
            private void named(BluetoothGatt gatt, byte[] value, int status) {
                BluetoothGattService service = gatt.getService(SERVICE);
                if (peers.get(address) != peer || peer.inbox != null || service == null) return;
                String who = status == BluetoothGatt.GATT_SUCCESS && value != null ? Arrays.toString(value) : null;
                if (who != null) for (Peer other : peers.values()) if (who.equals(other.who)) {
                    if (sameAs.size() > 200) sameAs.clear();
                    sameAs.put(address, who);
                    drop(address, peer, gatt);
                    return;
                }
                peer.who = who;
                ready(peer, service.getCharacteristic(INBOX));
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

    private void ready(Peer peer, BluetoothGattCharacteristic inbox) {
        peer.inbox = inbox;
        tellPeers();
    }

    private void drop(String address, Peer peer, BluetoothGatt gatt) {
        if (gatt != null) gatt.close();
        if (peers.remove(address, peer)) { tellPeers(); tune(); }
    }

    private void tellPeers() {
        if (listener != null) listener.peers(peerCount(), working());
    }

    void send(byte[] packet) {
        handler.post(() -> {
            for (Map.Entry<String, Peer> entry : new HashMap<>(peers).entrySet()) {
                Peer peer = entry.getValue();
                if (peer.inbox == null || peer.waiting.size() >= MAX_WAITING) continue;
                peer.waiting.add(packet);
                write(entry.getKey(), peer);
            }
        });
    }

    private static void split(Peer peer, byte[] packet) {
        int size = peer.pieceBytes - 1;
        for (int at = 0; at < packet.length; at += size) {
            int end = Math.min(at + size, packet.length);
            byte[] piece = new byte[end - at + 1];
            piece[0] = (byte) (end == packet.length ? 1 : 0);
            System.arraycopy(packet, at, piece, 1, end - at);
            peer.pieces.add(piece);
        }
    }

    @SuppressWarnings("deprecation")
    private void write(String address, Peer peer) {
        if (peer.writing) return;
        if (peer.pieces.isEmpty() && !peer.waiting.isEmpty()) split(peer, peer.waiting.poll());
        byte[] piece = peer.pieces.poll();
        if (piece == null) return;
        boolean started;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) started = peer.gatt.writeCharacteristic(peer.inbox, piece, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothStatusCodes.SUCCESS;
        else { peer.inbox.setValue(piece); started = peer.gatt.writeCharacteristic(peer.inbox); }
        peer.writing = started;
        if (!started) drop(address, peer, peer.gatt);
    }

    private final BluetoothGattServerCallback incoming = new BluetoothGattServerCallback() {
        @Override public void onConnectionStateChange(BluetoothDevice device, int status, int state) {
            if (state != BluetoothProfile.STATE_CONNECTED) handler.post(() -> arriving.remove(device.getAddress()));
        }
        @Override public void onCharacteristicReadRequest(BluetoothDevice device, int request, int offset, BluetoothGattCharacteristic who) {
            boolean good = WHO.equals(who.getUuid()) && offset <= me.length;
            handler.post(() -> { if (server != null) server.sendResponse(device, request, good ? BluetoothGatt.GATT_SUCCESS : BluetoothGatt.GATT_FAILURE, offset, good ? Arrays.copyOfRange(me, offset, me.length) : null); });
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
        // A flood stops here, before it reaches the app.
        long now = System.currentTimeMillis();
        if (now - windowStart >= WINDOW_MS) { windowStart = now; arrived = 0; }
        if (++arrived <= MAX_ARRIVING && listener != null) listener.packet(packet.toByteArray());
    }

    /** Tells the user about a message while the app is not on screen. Like every alert, it does not show the text. */
    void alert() {
        NotificationManager manager = Alerts.manager(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) manager.createNotificationChannel(new NotificationChannel("nearby", "Messages from nearby phones", NotificationManager.IMPORTANCE_HIGH));
        manager.notify(MESSAGE_ID, new NotificationCompat.Builder(this, "nearby")
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setColor(ContextCompat.getColor(this, R.color.ic_launcher_background))
            .setContentTitle("New message")
            .setContentText("It came through nearby phones.")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(open())
            .build());
    }

    private PendingIntent open() {
        return PendingIntent.getActivity(this, ID, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification notification() {
        Alerts.createCallChannel(this);
        return new NotificationCompat.Builder(this, "ongoing")
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setColor(ContextCompat.getColor(this, R.color.ic_launcher_background))
            .setContentTitle("Emergency mode is on")
            .setContentText("Looking for nearby phones. Uses more battery.")
            .setOngoing(true).setSilent(true).setShowWhen(false)
            .setContentIntent(open())
            .build();
    }

    @Override
    public void onTaskRemoved(Intent intent) {
        // Messages are read by the app itself, so there is nothing to do once it is closed.
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (running == this) { running = null; unregisterReceiver(changed); end(); Alerts.manager(this).cancel(MESSAGE_ID); }
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
