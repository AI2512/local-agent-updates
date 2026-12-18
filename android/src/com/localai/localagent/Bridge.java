package com.localai.localagent;

import android.webkit.JavascriptInterface;

/**
 * window.LocalAgentNative in the phone pages. The methods run on the
 * WebView's bridge thread, not the UI thread.
 *
 * The token goes out only while the WebView's current page is on the origin
 * that passed the hello check, so a page from anywhere else gets "".
 */
public final class Bridge {
    private final MainActivity activity;

    Bridge(MainActivity activity) {
        this.activity = activity;
    }

    /** "deviceId.secret" for the Authorization header, or "". Keep it in memory only. */
    @JavascriptInterface
    public String getToken() {
        return activity.tokenForPage();
    }

    /** The checked origin of the PC, or "". */
    @JavascriptInterface
    public String getOrigin() {
        return activity.checkedOrigin();
    }

    /** Leaves the page for the native start screen. */
    @JavascriptInterface
    public void openStart() {
        activity.runOnUiThread(() -> activity.showStart(null, false));
    }

    /** Forgets the pairing on this phone and shows the start screen. */
    @JavascriptInterface
    public void forget() {
        if (activity.pageIsChecked()) activity.runOnUiThread(activity::forgetPc);
    }
}
