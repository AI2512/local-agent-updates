package com.localai.localagent;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.widget.FrameLayout;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The app's one activity: the WebView with the phone pages the paired PC
 * serves, and the native start screen for pairing and choosing an address.
 *
 * No page loads and nothing secret is sent until the address proves to be the
 * paired PC (PcLink.hello: a signature with the key from the pairing QR code).
 * Only then does the WebView load origin/app/, and only that origin.
 */
public final class MainActivity extends Activity implements StartScreen.Listener {
    private final ExecutorService io = Executors.newFixedThreadPool(2);
    private final ImagePicker pictures = new ImagePicker(this);
    private Store store;
    private FrameLayout root;
    private StartScreen start;
    private WebView web;

    /** The origin that passed the hello check, or null. Read off the UI thread too. */
    private volatile String checkedOrigin;
    /** The page the WebView shows now. Read by the bridge off the UI thread. */
    private volatile String currentUrl;
    /** Bumped by every pairing, check and forget, so a late answer to an old one is dropped. */
    private int attempt;
    private boolean clearHistoryOnLoad;
    private AlertDialog replaceDialog;

    // ------------------------------------------------------------ lifecycle

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        store = new Store(this);
        start = new StartScreen(this, this);
        web = Web.create(this);
        root = new FrameLayout(this);
        root.addView(web, fill());
        root.addView(start.view(), fill());
        setContentView(root);
        fitSystemBars();
        showStart(null, false);

        // A recreated activity, or one reopened from Recents, still holds the
        // link it was opened with; running it again would reuse a spent code.
        Intent intent = getIntent();
        boolean fromRecents = (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (saved == null && !fromRecents && handleLink(intent.getData())) return;
        if (store.isPaired() && store.lastUrl() != null) connect(store.lastUrl());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleLink(intent.getData());
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && start.view().getVisibility() == View.VISIBLE) start.offerClipboard();
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        pictures.onResult(request, result, data);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web.getVisibility() == View.VISIBLE && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        attempt++;
        io.shutdownNow();
        pictures.cancel();
        if (replaceDialog != null) replaceDialog.dismiss();
        root.removeView(web);
        web.destroy();
        super.onDestroy();
    }

    // ------------------------------------------------------------ links and the start screen

    /** Handles localagent://pair and localagent://open; false when uri is not a localagent link. */
    private boolean handleLink(Uri uri) {
        if (uri == null || !"localagent".equalsIgnoreCase(uri.getScheme())) return false;
        String kind = uri.isHierarchical() && uri.getHost() != null
                ? uri.getHost().toLowerCase(Locale.ROOT) : "";
        if (kind.equals("open") && PcLink.originOf(uri.getQueryParameter("u")) != null) {
            connect(uri.getQueryParameter("u"));
        } else if (kind.equals("pair")) {
            askToPair(uri.getQueryParameter("u"), uri.getQueryParameter("c"), uri.getQueryParameter("k"));
        } else {
            showStart(getString(R.string.err_bad_link), true);
        }
        return true;
    }

    @Override
    public void onConnect(String text) {
        String lower = text.toLowerCase(Locale.ROOT);
        if (text.isEmpty()) {
            showStart(getString(R.string.err_empty), true);
        } else if (lower.startsWith("localagent:")) {
            handleLink(Uri.parse(text));
        } else if (lower.startsWith("https://") || lower.startsWith("http://")) {
            connect(text);
        } else if (!text.contains("://") && !text.contains(" ")) {
            connect("https://" + text); // a bare host name
        } else {
            showStart(getString(R.string.err_bad_address), true);
        }
    }

    @Override
    public void onLastAddress() {
        connect(store.lastUrl());
    }

    /** Shows the start screen and leaves the page; status is an optional message. */
    void showStart(String status, boolean error) {
        checkedOrigin = null;
        if (!"about:blank".equals(currentUrl)) {
            web.stopLoading();
            clearHistoryOnLoad = true;
            web.loadUrl("about:blank");
        }
        web.setVisibility(View.GONE);
        start.view().setVisibility(View.VISIBLE);
        String last = store.isPaired() ? store.lastUrl() : null;
        start.show(store.isPaired(), last == null ? null : hostOf(last), status, error);
    }

    // ------------------------------------------------------------ pairing and the hello check

    private void askToPair(String url, String code, String key) {
        String origin = PcLink.originOf(url);
        if (origin == null || code == null || code.isEmpty() || PcLink.parseKey(key) == null) {
            showStart(getString(R.string.err_bad_pair_link), true);
            return;
        }
        String current = store.pcKey();
        if (current == null || current.equals(key)) {
            pair(origin, code, key);
            return;
        }
        // One question at a time: a link opened twice replaces the older one.
        if (replaceDialog != null) replaceDialog.dismiss();
        replaceDialog = new AlertDialog.Builder(this)
                .setMessage(R.string.replace_pc)
                .setPositiveButton(R.string.pair, (d, which) -> pair(origin, code, key))
                .setNegativeButton(android.R.string.cancel, null)
                .show();
        replaceDialog.getButton(AlertDialog.BUTTON_POSITIVE).setAllCaps(false); // sentence case, as on the PC
        replaceDialog.getButton(AlertDialog.BUTTON_NEGATIVE).setAllCaps(false);
    }

    private void pair(String origin, String code, String key) {
        int id = begin(getString(R.string.pairing, hostOf(origin)));
        String name = Build.MANUFACTURER + " " + Build.MODEL;
        io.execute(() -> {
            try {
                PcLink.Pairing pairing = PcLink.pair(origin, code, name);
                onUi(id, () -> {
                    store.savePairing(key, pairing.deviceId, pairing.secret, origin);
                    connect(origin);
                });
            } catch (PcLink.Failure failure) {
                onUi(id, () -> showStart(failure.describe(this), true));
            }
        });
    }

    /** The connect flow: the hello check off the UI thread, then the page. */
    private void connect(String url) {
        String origin = PcLink.originOf(url);
        if (origin == null) {
            showStart(getString(R.string.err_bad_address), true);
            return;
        }
        String key = store.pcKey();
        if (!store.isPaired()) {
            showStart(getString(R.string.err_not_paired), true);
            return;
        }
        int id = begin(getString(R.string.connecting, hostOf(origin)));
        io.execute(() -> {
            try {
                PcLink.hello(origin, key);
                onUi(id, () -> open(origin));
            } catch (PcLink.Failure failure) {
                onUi(id, () -> showStart(failure.describe(this), true));
            }
        });
    }

    private void open(String origin) {
        String page = origin + "/app/";
        checkedOrigin = origin;
        store.setLastUrl(origin);
        clearHistoryOnLoad = true;
        start.view().setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
        // The page's first script can ask for the token before onPageStarted
        // arrives. Until the page commits, the WebView shows our blank page,
        // which runs no script, so the page being loaded is the current one.
        currentUrl = page;
        web.loadUrl(page);
        web.requestFocus();
    }

    /** Shows progress on the start screen and returns the new attempt's number. */
    private int begin(String status) {
        showStart(status, false);
        start.setBusy(true);
        return ++attempt;
    }

    /** Runs step on the UI thread if attempt id is still the latest one. */
    private void onUi(int id, Runnable step) {
        runOnUiThread(() -> {
            if (id == attempt && !isDestroyed()) step.run();
        });
    }

    void forgetPc() {
        attempt++;
        store.clear();
        CookieManager.getInstance().removeAllCookies(null);
        WebStorage.getInstance().deleteAllData();
        web.clearCache(true);
        showStart(getString(R.string.forgotten), false);
    }

    // ------------------------------------------------------------ for Bridge (any thread)

    boolean isChecked(String url) {
        String origin = checkedOrigin;
        return origin != null && url != null && origin.equals(PcLink.originOf(url));
    }

    boolean pageIsChecked() {
        return isChecked(currentUrl);
    }

    String tokenForPage() {
        if (!pageIsChecked()) return "";
        String deviceId = store.deviceId();
        String secret = store.secret();
        return deviceId == null || secret == null ? "" : deviceId + "." + secret;
    }

    String checkedOrigin() {
        String origin = checkedOrigin;
        return origin == null ? "" : origin;
    }

    // ------------------------------------------------------------ for Web (UI thread)

    void onPageStarted(String url) {
        currentUrl = url;
        // Navigations that skip shouldOverrideUrlLoading, such as a form POST.
        if (checkedOrigin != null && !"about:blank".equals(url) && !isChecked(url)) {
            web.stopLoading();
            showStart(getString(R.string.err_other_site), true);
        }
    }

    void onPageUrl(String url) {
        currentUrl = url;
    }

    void onPageFinished(String url) {
        boolean settled = checkedOrigin == null ? "about:blank".equals(url) : isChecked(url);
        if (clearHistoryOnLoad && settled) {
            web.clearHistory(); // Back never returns to a blank page or an old PC
            clearHistoryOnLoad = false;
        }
    }

    void onPageFailed(String description) {
        if (web.getVisibility() == View.VISIBLE) showStart(getString(R.string.err_page, description), true);
    }

    void onPageHttpError(int status) {
        if (web.getVisibility() == View.VISIBLE) showStart(getString(R.string.err_page_http, status), true);
    }

    void onRendererGone(WebView dead) {
        if (dead != web) return;
        root.removeView(web);
        web.destroy();
        web = Web.create(this);
        currentUrl = null;
        root.addView(web, 0, fill());
        showStart(getString(R.string.err_renderer), true);
    }

    ImagePicker pictures() {
        return pictures;
    }

    // ------------------------------------------------------------ helpers

    /** Android 15 draws apps edge to edge; keep the content clear of the bars and keyboard. */
    private void fitSystemBars() {
        if (Build.VERSION.SDK_INT < 35) return; // older versions fit the window themselves
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });
    }

    private static String hostOf(String origin) {
        int start = origin.indexOf("://");
        return start < 0 ? origin : origin.substring(start + 3);
    }

    private static FrameLayout.LayoutParams fill() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }
}
