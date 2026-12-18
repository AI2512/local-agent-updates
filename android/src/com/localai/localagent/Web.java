package com.localai.localagent;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Bitmap;
import android.net.Uri;
import android.view.View;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.util.Locale;

/**
 * The WebView for the phone pages, locked to the checked origin:
 * links elsewhere open in the system browser, and requests to any other
 * http(s) origin get an empty 403 instead of loading, so no other site's code
 * or frame ever runs next to the bridge.
 */
final class Web {
    private Web() {}

    static WebView create(MainActivity activity) {
        WebView web = new WebView(activity);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setGeolocationEnabled(false);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        // Only the PC's own pages load here, each checked by signature first;
        // Safe Browsing would only send their addresses to Google.
        settings.setSafeBrowsingEnabled(false);

        boolean debuggable = (activity.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debuggable);

        web.setBackgroundColor(activity.getColor(R.color.canvas));
        web.setWebViewClient(new PageClient(activity));
        web.setWebChromeClient(new ChromeClient(activity));
        web.addJavascriptInterface(new Bridge(activity), "LocalAgentNative");
        web.setVisibility(View.GONE);
        return web;
    }

    /** A link to anywhere but the PC: web, mail and phone links go to the phone's own apps. */
    static void openOutside(Activity activity, Uri uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        boolean allowed = scheme.equals("https") || scheme.equals("http")
                || scheme.equals("mailto") || scheme.equals("tel");
        if (!allowed) return; // file:, content:, intent: and the like stay closed
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(activity, R.string.no_app_for_link, Toast.LENGTH_SHORT).show();
        }
    }

    private static final class PageClient extends WebViewClient {
        private final MainActivity activity;

        PageClient(MainActivity activity) {
            this.activity = activity;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (activity.isChecked(url.toString())) return false;
            if (request.isForMainFrame()) openOutside(activity, url);
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            String scheme = request.getUrl().getScheme();
            boolean http = "http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme);
            if (!http || activity.isChecked(request.getUrl().toString())) return null;
            return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked by Nekuro",
                    null, new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            activity.onPageStarted(url);
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            activity.onPageUrl(url);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            activity.onPageFinished(url);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) activity.onPageFailed(String.valueOf(error.getDescription()));
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (request.isForMainFrame() && activity.isChecked(request.getUrl().toString())) {
                activity.onPageHttpError(response.getStatusCode());
            }
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            activity.onRendererGone(view);
            return true; // the activity replaces the WebView instead of crashing
        }
    }

    private static final class ChromeClient extends WebChromeClient {
        private final MainActivity activity;

        ChromeClient(MainActivity activity) {
            this.activity = activity;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                FileChooserParams params) {
            return activity.pictures().show(callback, params);
        }
    }
}
