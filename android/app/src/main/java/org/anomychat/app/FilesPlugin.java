package org.anomychat.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;

/** Saves a received file where the user chooses, without needing access to their storage. */
@CapacitorPlugin(name = "Files")
public class FilesPlugin extends Plugin {
    private Uri file;
    private String mime;
    private OutputStream output;

    @PluginMethod
    public void create(PluginCall call) {
        mime = call.getString("mime", "application/octet-stream");
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mime).putExtra(Intent.EXTRA_TITLE, call.getString("name", "file"));
        try { startActivityForResult(call, intent, "chosen"); }
        catch (ActivityNotFoundException error) { call.reject("This phone has no app for saving files."); }
    }

    @ActivityCallback
    private void chosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri picked = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (picked == null) { call.resolve(new JSObject().put("created", false)); return; }
        try {
            close();
            output = getContext().getContentResolver().openOutputStream(picked);
            if (output == null) throw new IOException();
            file = picked;
            call.resolve(new JSObject().put("created", true));
        } catch (IOException | SecurityException error) {
            try { DocumentsContract.deleteDocument(getContext().getContentResolver(), picked); } catch (IOException | RuntimeException ignored) { }
            call.reject("Could not save the file.");
        }
    }

    @PluginMethod
    public void write(PluginCall call) {
        try {
            if (output == null) throw new IOException();
            output.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (IOException | IllegalArgumentException error) { call.reject("Could not save the file. The phone may be full."); }
    }

    @PluginMethod
    public void finish(PluginCall call) {
        try {
            close();
            if (!call.getBoolean("keep", true) && file != null) DocumentsContract.deleteDocument(getContext().getContentResolver(), file);
            call.resolve();
        } catch (IOException | RuntimeException error) { call.reject("Could not save the file. The phone may be full."); }
    }

    @PluginMethod
    public void open(PluginCall call) {
        if (file == null) { call.reject("Save the file first."); return; }
        try {
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(file, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
            call.resolve();
        } catch (ActivityNotFoundException | SecurityException error) { call.reject("No app on this phone opens this kind of file. It is saved."); }
    }

    private void close() throws IOException {
        OutputStream open = output;
        output = null;
        if (open != null) open.close();
    }
}
