package org.anomychat.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONException;

/** Finds, downloads and opens app updates from the user's own server. */
@CapacitorPlugin(name = "Updates")
public class UpdatePlugin extends Plugin {
    private static final int MAX_APK = 200 * 1024 * 1024;
    private volatile boolean busy = false;

    private interface Progress { void at(int percent); }

    @PluginMethod
    public void check(PluginCall call) {
        new Thread(() -> {
            try {
                PackageInfo own = own(0);
                JSObject result = new JSObject().put("current", own.versionName);
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                try {
                    fetch(call.getString("url", ""), body, 65536, null);
                    JSObject latest = new JSObject(new String(body.toByteArray(), StandardCharsets.UTF_8));
                    if (latest.getLong("versionCode") > code(own)) result.put("version", latest.getString("version"));
                } catch (JSONException | FileNotFoundException error) { /* This server offers no app updates. */ }
                call.resolve(result);
            } catch (Exception error) { call.reject("Could not check for updates."); }
        }).start();
    }

    @PluginMethod
    public void install(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName())));
            call.reject("Allow this app to install updates, then come back and tap Update again.");
            return;
        }
        if (busy) { call.reject("The update is already downloading."); return; }
        busy = true;
        new Thread(() -> {
            File[] old = getContext().getCacheDir().listFiles((folder, name) -> name.startsWith("update-"));
            if (old != null) for (File item : old) item.delete();
            // A new name each time, so a file that was checked is never written again.
            File file = new File(getContext().getCacheDir(), "update-" + System.currentTimeMillis() + ".apk");
            try {
                try (OutputStream out = new FileOutputStream(file)) {
                    fetch(call.getString("url", ""), out, MAX_APK, (percent) -> notifyListeners("progress", new JSObject().put("percent", percent)));
                }
                if (!trusted(file)) {
                    file.delete();
                    call.reject("This update is not signed by the app's maker, so it was deleted.");
                    return;
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                call.resolve();
            } catch (Exception error) {
                file.delete();
                call.reject("The update could not be downloaded.");
            } finally { busy = false; }
        }).start();
    }

    private static void fetch(String address, OutputStream out, int limit, Progress progress) throws IOException {
        URL url = new URL(address);
        if (!"https".equals(url.getProtocol())) throw new IOException("Updates need HTTPS");
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        connection.setUseCaches(false);
        try (InputStream in = connection.getInputStream()) {
            int size = connection.getContentLength();
            byte[] buffer = new byte[65536];
            int total = 0;
            int shown = -1;
            for (int count; (count = in.read(buffer)) != -1; ) {
                total += count;
                if (total > limit) throw new IOException("Too large");
                out.write(buffer, 0, count);
                int percent = size > 0 ? (int) (total * 100L / size) : 0;
                if (progress != null && percent != shown) { shown = percent; progress.at(percent); }
            }
            if (size > 0 && total != size) throw new IOException("Incomplete");
        } finally { connection.disconnect(); }
    }

    /** Only a newer build of this same app, signed with the same key, is ever opened. */
    private boolean trusted(File file) throws PackageManager.NameNotFoundException {
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo update = getContext().getPackageManager().getPackageArchiveInfo(file.getPath(), flags);
        if (Build.VERSION.SDK_INT == 28 && update != null && update.signingInfo == null) {
            // Android 9 can only read a file's signature the older way.
            flags = PackageManager.GET_SIGNATURES;
            update = getContext().getPackageManager().getPackageArchiveInfo(file.getPath(), flags);
        }
        PackageInfo own = own(flags);
        return update != null && own.packageName.equals(update.packageName) && code(update) > code(own)
            && !signers(own).isEmpty() && signers(own).equals(signers(update));
    }

    private PackageInfo own(int flags) throws PackageManager.NameNotFoundException {
        return getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), flags);
    }

    private static long code(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    private static Set<Signature> signers(PackageInfo info) {
        Signature[] found = Build.VERSION.SDK_INT < 28 || info.signingInfo == null ? info.signatures : info.signingInfo.getApkContentsSigners();
        return found == null ? new HashSet<>() : new HashSet<>(Arrays.asList(found));
    }
}
