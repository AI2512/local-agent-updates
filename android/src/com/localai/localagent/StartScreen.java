package com.localai.localagent;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.Locale;

/**
 * The native start screen, built in code in the desktop app's colors: the
 * title, a status line, pairing help, the address field, Connect and Last
 * address. It only shows things; MainActivity decides what happens.
 */
final class StartScreen {
    interface Listener {
        void onConnect(String address);

        void onLastAddress();
    }

    private static final int MAX_WIDTH_DP = 520;

    private final Activity activity;
    private final ScrollView root;
    private final TextView status;
    private final TextView help;
    private final EditText address;
    private final Button connect;
    private final Button last;
    private final TextView lastCaption;
    private boolean hasLast;
    /** What the address field got from the clipboard, so typing is never overwritten. */
    private String clipboardText;

    StartScreen(Activity activity, Listener listener) {
        this.activity = activity;
        Typeface medium = Typeface.create("sans-serif-medium", Typeface.NORMAL);

        // One readable column; on a tablet it stays narrow and centered.
        LinearLayout column = new LinearLayout(activity) {
            @Override
            protected void onMeasure(int widthSpec, int heightSpec) {
                int max = dp(MAX_WIDTH_DP);
                if (MeasureSpec.getSize(widthSpec) > max) {
                    widthSpec = MeasureSpec.makeMeasureSpec(max, MeasureSpec.EXACTLY);
                }
                super.onMeasure(widthSpec, heightSpec);
            }
        };
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(dp(24), dp(48), dp(24), dp(32));

        ImageView icon = new ImageView(activity);
        icon.setImageResource(R.mipmap.ic_launcher);
        icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        column.addView(icon, new LinearLayout.LayoutParams(dp(56), dp(56)));

        TextView title = text(24, R.color.text);
        title.setText(R.string.start_title);
        title.setTypeface(medium);
        if (Build.VERSION.SDK_INT >= 28) title.setAccessibilityHeading(true);
        column.addView(title, below(20));

        status = text(15, R.color.text_2);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        column.addView(status, below(16));

        help = text(16, R.color.text);
        help.setLineSpacing(dp(4), 1f);
        column.addView(help, below(16));

        TextView label = text(14, R.color.text);
        label.setText(R.string.address_label);
        label.setTypeface(medium);
        column.addView(label, below(28));

        address = new EditText(activity);
        address.setId(View.generateViewId());
        label.setLabelFor(address.getId());
        address.setSingleLine(true);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setHint(R.string.address_hint);
        address.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        address.setTextColor(color(R.color.text));
        address.setHintTextColor(color(R.color.text_3));
        address.setBackground(field());
        address.setPadding(dp(16), dp(14), dp(16), dp(14));
        address.setMinHeight(dp(52));
        address.setOnEditorActionListener((view, action, event) -> {
            if (action != EditorInfo.IME_ACTION_GO) return false;
            submit(listener);
            return true;
        });
        column.addView(address, below(8));

        connect = button(R.string.connect, R.color.ink, R.color.on_ink, medium);
        connect.setOnClickListener(view -> submit(listener));
        column.addView(connect, below(16));

        last = button(R.string.last_address, R.color.soft, R.color.text, medium);
        last.setOnClickListener(view -> {
            hideKeyboard();
            listener.onLastAddress();
        });
        column.addView(last, below(12));

        lastCaption = text(14, R.color.text_2);
        lastCaption.setGravity(Gravity.CENTER_HORIZONTAL);
        column.addView(lastCaption, below(8));

        FrameLayout centered = new FrameLayout(activity);
        centered.addView(column, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER_HORIZONTAL));
        root = new ScrollView(activity);
        root.setFillViewport(true);
        root.setBackgroundColor(color(R.color.canvas));
        root.addView(centered, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
    }

    View view() {
        return root;
    }

    String address() {
        return address.getText().toString().trim();
    }

    /**
     * Puts an https:// or localagent:// link from the clipboard into the
     * address field, unless the person typed something else there. Call it
     * when the window has focus: Android 10 and later allow reading only then.
     */
    void offerClipboard() {
        ClipboardManager clipboard = activity.getSystemService(ClipboardManager.class);
        if (clipboard == null || !clipboard.hasPrimaryClip()) return;
        ClipDescription description = clipboard.getPrimaryClipDescription();
        if (description == null || !description.hasMimeType("text/*")) return;
        ClipData clip = clipboard.getPrimaryClip();
        if (clip == null || clip.getItemCount() == 0) return;
        CharSequence item = clip.getItemAt(0).coerceToText(activity);
        if (item == null) return;
        String text = item.toString().trim();
        String lower = text.toLowerCase(Locale.ROOT);
        if (!lower.startsWith("https://") && !lower.startsWith("localagent://")) return;
        String typed = address();
        if (typed.isEmpty() || typed.equals(clipboardText)) {
            address.setText(text);
            address.setSelection(address.length());
            clipboardText = text;
        }
    }

    /**
     * Updates the whole screen. lastHost is the last checked address to offer,
     * or null; message goes in the status line (an error in the rose tone), or
     * null for none.
     */
    void show(boolean paired, String lastHost, String message, boolean error) {
        help.setText(paired ? R.string.help_paired : R.string.help_not_paired);
        if (message == null) {
            status.setVisibility(View.GONE);
        } else {
            status.setVisibility(View.VISIBLE);
            status.setText(message);
            status.setTextColor(color(error ? R.color.rose_fg : R.color.text_2));
            status.setBackground(error ? rounded(R.color.rose, 12) : null);
            int pad = error ? dp(16) : 0;
            status.setPadding(pad, error ? dp(12) : 0, pad, error ? dp(12) : 0);
        }
        hasLast = lastHost != null;
        lastCaption.setText(hasLast ? activity.getString(R.string.last_caption, lastHost) : "");
        lastCaption.setVisibility(hasLast ? View.VISIBLE : View.GONE);
        setBusy(false);
    }

    /** While a check or pairing runs, the controls wait. */
    void setBusy(boolean busy) {
        enable(connect, !busy);
        enable(last, !busy && hasLast);
        address.setEnabled(!busy);
    }

    // ------------------------------------------------------------ helpers

    private void submit(Listener listener) {
        hideKeyboard();
        listener.onConnect(address());
    }

    private void hideKeyboard() {
        InputMethodManager input = activity.getSystemService(InputMethodManager.class);
        if (input != null) input.hideSoftInputFromWindow(address.getWindowToken(), 0);
    }

    private static void enable(Button button, boolean enabled) {
        button.setEnabled(enabled);
        button.setAlpha(enabled ? 1f : 0.4f);
    }

    private TextView text(int sizeSp, int colorRes) {
        TextView view = new TextView(activity);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp);
        view.setTextColor(color(colorRes));
        return view;
    }

    /** A pill button: a solid fill, a ripple in the label color, no shadow, no capitals. */
    private Button button(int textRes, int fillRes, int labelRes, Typeface typeface) {
        Button button = new Button(activity);
        button.setText(textRes);
        button.setAllCaps(false);
        button.setTypeface(typeface);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        int label = color(labelRes);
        button.setTextColor(label);
        button.setStateListAnimator(null);
        int ripple = (label & 0x00ffffff) | 0x33000000;
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(ripple), rounded(fillRes, 26), null));
        button.setMinHeight(dp(52));
        button.setPadding(dp(20), 0, dp(20), 0);
        return button;
    }

    private Drawable field() {
        GradientDrawable shape = (GradientDrawable) rounded(R.color.surface, 12);
        shape.setStroke(dp(1), color(R.color.field_line));
        return shape;
    }

    private Drawable rounded(int fillRes, int radiusDp) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color(fillRes));
        shape.setCornerRadius(dp(radiusDp));
        return shape;
    }

    private LinearLayout.LayoutParams below(int marginDp) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(marginDp);
        return params;
    }

    private int color(int res) {
        return activity.getColor(res);
    }

    private int dp(int value) {
        return Math.round(value * activity.getResources().getDisplayMetrics().density);
    }
}
