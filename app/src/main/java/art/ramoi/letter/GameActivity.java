package art.ramoi.letter;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Resources;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.regex.Pattern;

public final class GameActivity extends Activity {
    private static final String LOCAL_HOST = "appassets.androidplatform.net";
    private static final String ENTRY = "https://" + LOCAL_HOST + "/index.html";
    private static final Pattern ART = Pattern.compile("/art/nga-[0-9]+\\.jpg");
    private static final Pattern MUSIC = Pattern.compile("/audio/music/(?:0[1-9]|10)\\.ogg");
    private static final int BACKGROUND = Color.rgb(36, 35, 31);
    private WebView web;
    private LanguageSettings language;
    private String versionName;
    private boolean backPending;

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        final Window window = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            final WindowManager.LayoutParams layout = window.getAttributes();
            layout.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(layout);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) window.setDecorFitsSystemWindows(false);

        final FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(BACKGROUND);
        frame.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                final Insets safe = insets.getInsets(WindowInsets.Type.displayCutout());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && insets.getDisplayCutout() != null) {
                final android.view.DisplayCutout safe = insets.getDisplayCutout();
                view.setPadding(safe.getSafeInsetLeft(), safe.getSafeInsetTop(),
                    safe.getSafeInsetRight(), safe.getSafeInsetBottom());
            }
            return insets;
        });

        web = new WebView(this);
        web.setBackgroundColor(BACKGROUND);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        final WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        final Context app = getApplicationContext();
        final SharedPreferences progress = app.getSharedPreferences("game", MODE_PRIVATE);
        final SharedPreferences audio = app.getSharedPreferences("audio-settings", MODE_PRIVATE);
        language = LanguageSettings.shared(app.getSharedPreferences("language-settings", MODE_PRIVATE));
        versionName = installedVersion();
        web.addJavascriptInterface(ProgressStore.shared(progress, audio), "LetterProgress");
        web.addJavascriptInterface(language, "LetterLanguage");
        web.setWebViewClient(new LocalClient());
        frame.addView(web, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(frame);
        hideBars();
        web.loadUrl(ENTRY);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            web.onResume();
            setGameForeground(true);
        }
    }

    @Override
    protected void onPause() {
        if (web != null) {
            setGameForeground(false);
            web.onPause();
        }
        super.onPause();
    }

    private void setGameForeground(boolean foreground) {
        web.evaluateJavascript("typeof setGalleryGameForeground === 'function' && setGalleryGameForeground("
            + foreground + "); typeof setGalleryAudioForeground === 'function' && setGalleryAudioForeground("
            + foreground + ")", null);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideBars();
    }

    private void hideBars() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            final WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
    }

    @Override
    public void onBackPressed() {
        if (backPending || web == null) return;
        backPending = true;
        web.evaluateJavascript("typeof leaveForHome === 'function' && leaveForHome()", returned -> {
            backPending = false;
            if (!"true".equals(returned) && !isFinishing()) finish();
        });
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            ((FrameLayout) web.getParent()).removeView(web);
            web.removeJavascriptInterface("LetterProgress");
            web.removeJavascriptInterface("LetterLanguage");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private final class LocalClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            final Uri uri = request.getUrl();
            if (!"GET".equals(request.getMethod()) || !"https".equals(uri.getScheme())
                || !LOCAL_HOST.equals(uri.getHost()) || uri.getPort() != -1
                || uri.getEncodedQuery() != null || uri.getEncodedUserInfo() != null) return unavailable();
            final String asset = uri.getEncodedPath();
            final String mime = mimeType(asset);
            if (mime == null || request.isForMainFrame() != "/index.html".equals(asset)) return unavailable();
            try {
                final String encoding = mime.startsWith("text/") || "application/javascript".equals(mime) ? "UTF-8" : null;
                return new WebResourceResponse(mime, encoding, 200, "OK",
                    Collections.singletonMap("Content-Security-Policy", "frame-ancestors 'none'"),
                    getAssets().open(asset.substring(1)));
            } catch (IOException ignored) {
                return unavailable();
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            final Uri uri = request.getUrl();
            if (ExternalLinks.allows(uri.toString(), request.getMethod(), request.isForMainFrame(),
                    request.hasGesture(), request.isRedirect())) {
                openInBrowser(uri);
            } else {
                final String draft = ExternalLinks.mailDraft(uri.toString(), request.getMethod(),
                    request.isForMainFrame(), request.hasGesture(), request.isRedirect(), versionName);
                if (draft != null) openEmailDraft(Uri.parse(draft));
            }
            return true;
        }
    }

    private void openInBrowser(Uri uri) {
        final Intent browser = new Intent(Intent.ACTION_VIEW, Uri.fromParts("http", "", null))
            .addCategory(Intent.CATEGORY_BROWSABLE);
        final Intent link = new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE);
        link.setSelector(browser);
        try {
            startActivity(link);
        } catch (ActivityNotFoundException ignored) {
            showOpenError("Не удалось открыть браузер.", "Could not open a browser.");
        }
    }

    private void openEmailDraft(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_SENDTO, uri));
        } catch (ActivityNotFoundException ignored) {
            showOpenError("Не удалось открыть почтовое приложение.", "Could not open an email app.");
        }
    }

    private void showOpenError(String russian, String english) {
        Toast.makeText(this, language.isRussian() ? russian : english, Toast.LENGTH_SHORT).show();
    }

    private String installedVersion() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException ignored) {
            return null;
        }
    }

    private static String mimeType(String path) {
        if (path == null) return null;
        switch (path) {
            case "/index.html": return "text/html";
            case "/style.css": return "text/css";
            case "/content.js":
            case "/content-en.js":
            case "/gallery-content.js":
            case "/game.js":
            case "/board.js":
            case "/props.js":
            case "/audio.js":
            case "/i18n.js":
            case "/app.js": return "application/javascript";
            case "/art/bedroom.jpg":
            case "/art/flowers.jpg":
            case "/art/courtyard.jpg": return "image/jpeg";
            case "/audio/page.ogg":
            case "/audio/found.ogg": return "audio/ogg";
            default:
                if (ART.matcher(path).matches()) return "image/jpeg";
                if (MUSIC.matcher(path).matches()) return "audio/ogg";
                return null;
        }
    }

    private static WebResourceResponse unavailable() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    public static final class LanguageSettings {
        private static final String KEY = "language";
        private static LanguageSettings shared;
        private final SharedPreferences preferences;
        private String preference;

        private LanguageSettings(SharedPreferences preferences) {
            this.preferences = preferences;
            final String saved = preferences.getString(KEY, "auto");
            preference = valid(saved) ? saved : "auto";
        }

        static synchronized LanguageSettings shared(SharedPreferences preferences) {
            if (shared == null) shared = new LanguageSettings(preferences);
            return shared;
        }

        @JavascriptInterface
        public String deviceLanguage() {
            final android.os.LocaleList locales = Resources.getSystem().getConfiguration().getLocales();
            return locales.isEmpty() ? "" : locales.get(0).toLanguageTag();
        }

        @JavascriptInterface
        public synchronized String load() {
            return preference;
        }

        @JavascriptInterface
        public synchronized boolean commit(String value) {
            if (!valid(value) || !preferences.edit().putString(KEY, value).commit()) return false;
            preference = value;
            return true;
        }

        boolean isRussian() {
            final String selected = load();
            if (!"auto".equals(selected)) return "ru".equals(selected);
            final String locale = deviceLanguage();
            return "ru".equals(locale) || locale.startsWith("ru-");
        }

        private static boolean valid(String value) {
            return "auto".equals(value) || "ru".equals(value) || "en".equals(value);
        }
    }

    public static final class ProgressStore {
        private static final String KEY = "progress";
        private static final String AUDIO_KEY = "audio";
        private static final int MAX_PAYLOAD_LENGTH = 4096;
        private static ProgressStore shared;
        private final SharedPreferences progressPreferences;
        private final SharedPreferences audioPreferences;
        private String durable;
        private int audioSettings;

        private ProgressStore(SharedPreferences progressPreferences, SharedPreferences audioPreferences) {
            this.progressPreferences = progressPreferences;
            this.audioPreferences = audioPreferences;
            durable = progressPreferences.getString(KEY, null);
            final int savedAudio = audioPreferences.getInt(AUDIO_KEY, 3);
            audioSettings = savedAudio >= 0 && savedAudio <= 3 ? savedAudio : 3;
        }

        static synchronized ProgressStore shared(SharedPreferences progress, SharedPreferences audio) {
            if (shared == null) shared = new ProgressStore(progress, audio);
            return shared;
        }

        @JavascriptInterface
        public synchronized String load() {
            return durable;
        }

        @JavascriptInterface
        public synchronized boolean commit(String payload) {
            if (payload == null || payload.isEmpty() || payload.length() > MAX_PAYLOAD_LENGTH) return false;
            if (!progressPreferences.edit().putString(KEY, payload).commit()) return false;
            durable = payload;
            return true;
        }

        @JavascriptInterface
        public synchronized int loadAudioSettings() {
            return audioSettings;
        }

        @JavascriptInterface
        public synchronized boolean commitAudioSettings(int flags) {
            if (flags < 0 || flags > 3 || !audioPreferences.edit().putInt(AUDIO_KEY, flags).commit()) return false;
            audioSettings = flags;
            return true;
        }
    }
}
