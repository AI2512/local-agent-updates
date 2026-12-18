package com.localai.localagent;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.widget.Toast;
import java.util.ArrayList;
import java.util.List;

/**
 * Pictures for an <input type="file"> in the page: the system picker for
 * images (several when the input allows it). No camera, which would need a
 * FileProvider; the picker itself usually offers recent photos.
 */
final class ImagePicker {
    private static final int REQUEST = 41;

    private final Activity activity;
    private ValueCallback<Uri[]> pending;

    ImagePicker(Activity activity) {
        this.activity = activity;
    }

    /** WebChromeClient.onShowFileChooser: always handled, so always true. */
    boolean show(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        cancel();
        pending = callback;
        Intent pick = new Intent(Intent.ACTION_GET_CONTENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("image/*");
        if (params != null && params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
            pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        try {
            activity.startActivityForResult(pick, REQUEST);
        } catch (ActivityNotFoundException e) {
            cancel();
            Toast.makeText(activity, R.string.no_picker, Toast.LENGTH_SHORT).show();
        }
        return true;
    }

    /** From Activity.onActivityResult; false when the result is not the picker's. */
    boolean onResult(int request, int result, Intent data) {
        if (request != REQUEST || pending == null) return false;
        ValueCallback<Uri[]> callback = pending;
        pending = null;
        callback.onReceiveValue(result == Activity.RESULT_OK ? chosen(data) : null);
        return true;
    }

    /** Tells the page that nothing was chosen. */
    void cancel() {
        if (pending != null) pending.onReceiveValue(null);
        pending = null;
    }

    private static Uri[] chosen(Intent data) {
        if (data == null) return null;
        List<Uri> uris = new ArrayList<>();
        ClipData clip = data.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri uri = clip.getItemAt(i).getUri();
                if (uri != null) uris.add(uri);
            }
        }
        if (uris.isEmpty() && data.getData() != null) uris.add(data.getData());
        return uris.isEmpty() ? null : uris.toArray(new Uri[0]);
    }
}
