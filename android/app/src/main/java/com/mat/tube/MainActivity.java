package com.mat.tube;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

/** Ventana principal: WebView con la interfaz de MatTube + puente al extractor y al reproductor. */
public class MainActivity extends Activity {
    private WebView webView;
    private boolean isTV = false;
    private static final int REQ_NOTIF = 7;

    private static String cleanMsg(Throwable t) {
        String m = t.getMessage();
        if (m == null || m.trim().isEmpty()) return t.getClass().getSimpleName();
        m = m.trim();
        if (m.length() > 300) m = m.substring(0, 300);
        return m;
    }

    @SuppressWarnings("deprecation")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        isTV = getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)
                || !getPackageManager().hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN);
        getWindow().setStatusBarColor(Color.parseColor("#0a0c11"));
        getWindow().setNavigationBarColor(Color.parseColor("#0d1118"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0a0c11"));
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setAllowFileAccess(true);
        ws.setAllowContentAccess(true);
        ws.setSupportZoom(false);
        ws.setBuiltInZoomControls(false);
        ws.setDisplayZoomControls(false);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        ws.setTextZoom(100);
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient());
        webView.addJavascriptInterface(new Bridge(), "Android");
        if (Build.VERSION.SDK_INT >= 19) WebView.setWebContentsDebuggingEnabled(true);
        setContentView(webView);

        String version = "0.5.10";
        try {
            version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Throwable ignored) { }
        webView.loadUrl("file:///android_asset/www/index.html?tv=" + (isTV ? "1" : "0") + "&ver=" + version);

        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
            }
        }
    }

    private void startPlayerService(Intent i, boolean asForeground) {
        if (Build.VERSION.SDK_INT >= 26 && asForeground) startForegroundService(i);
        else startService(i);
    }

    class Bridge {
        @JavascriptInterface
        public void call(final String id, final String method, final String args) {
            new Thread(() -> {
                String res;
                try {
                    res = Api.handle(method, args);
                } catch (Throwable t) {
                    String err;
                    try { err = new JSONObject().put("error", cleanMsg(t)).toString(); }
                    catch (Throwable e2) { err = "{\"error\":\"Error desconocido\"}"; }
                    res = err;
                }
                final String js = "window.__nativeCallback(" + JSONObject.quote(id) + "," + JSONObject.quote(res) + ")";
                runOnUiThread(() -> {
                    if (webView != null) webView.evaluateJavascript(js, null);
                });
            }, "mattube-api").start();
        }

        @JavascriptInterface
        public String playerState() {
            PlayerService s = PlayerService.instance;
            return s == null ? "{\"status\":\"idle\"}" : s.getStateJson();
        }

        @JavascriptInterface
        public void playerAction(final String action, final String arg) {
            runOnUiThread(() -> {
                try {
                    Intent svc = new Intent(MainActivity.this, PlayerService.class);
                    switch (action) {
                        case "play": {
                            JSONObject a = new JSONObject(arg);
                            svc.setAction(PlayerService.ACTION_PLAY);
                            svc.putExtra(PlayerService.EXTRA_QUEUE, a.getJSONArray("items").toString());
                            svc.putExtra(PlayerService.EXTRA_INDEX, a.optInt("index", 0));
                            startPlayerService(svc, true);
                            startActivity(new Intent(MainActivity.this, PlayerActivity.class));
                            break;
                        }
                        case "open":
                            if (PlayerService.instance != null) startActivity(new Intent(MainActivity.this, PlayerActivity.class));
                            break;
                        case "toggle":
                            if (PlayerService.instance != null) { svc.setAction(PlayerService.ACTION_TOGGLE); startPlayerService(svc, false); }
                            break;
                        case "next":
                            if (PlayerService.instance != null) { svc.setAction(PlayerService.ACTION_NEXT); startPlayerService(svc, false); }
                            break;
                        case "prev":
                            if (PlayerService.instance != null) { svc.setAction(PlayerService.ACTION_PREV); startPlayerService(svc, false); }
                            break;
                        case "stop":
                            if (PlayerService.instance != null) { svc.setAction(PlayerService.ACTION_STOP); startPlayerService(svc, false); }
                            break;
                        case "seek":
                            if (PlayerService.instance != null) {
                                svc.setAction(PlayerService.ACTION_SEEK);
                                svc.putExtra(PlayerService.EXTRA_MS, Long.parseLong(arg.trim()));
                                startPlayerService(svc, false);
                            }
                            break;
                        case "setQuality":
                            getSharedPreferences("mattube", MODE_PRIVATE).edit().putInt("maxHeight", Integer.parseInt(arg.trim())).apply();
                            break;
                        case "setAutoplay":
                            PlayerService.setAutoplayEnabled(MainActivity.this, "1".equals(arg.trim()) || "true".equalsIgnoreCase(arg.trim()));
                            break;
                        default:
                            break;
                    }
                } catch (Throwable ignored) { }
            });
        }

        @JavascriptInterface
        public void openUrl(final String url) {
            if (url == null || url.isEmpty()) return;
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url));
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Throwable ignored) { }
            });
        }

        @JavascriptInterface
        public String getPrefs() {
            int maxHeight = getSharedPreferences("mattube", MODE_PRIVATE).getInt("maxHeight", 0);
            boolean autoplay = PlayerService.isAutoplayEnabled(MainActivity.this);
            return "{\"maxHeight\":" + maxHeight + ",\"autoplay\":" + autoplay + "}";
        }

        @JavascriptInterface
        public String deviceInfo() {
            return "{\"tv\":" + (isTV ? "true" : "false") + ",\"sdk\":" + Build.VERSION.SDK_INT + "}";
        }

        @JavascriptInterface
        public void closeApp() {
            runOnUiThread(() -> {
                try {
                    if (PlayerService.instance != null) {
                        Intent svc = new Intent(MainActivity.this, PlayerService.class);
                        svc.setAction(PlayerService.ACTION_STOP);
                        startService(svc);
                    }
                } catch (Throwable ignored) { }
                try {
                    if (webView != null) {
                        webView.removeJavascriptInterface("Android");
                        webView.stopLoading();
                    }
                } catch (Throwable ignored) { }
                try {
                    finishAndRemoveTask();
                } catch (Throwable t) {
                    finish();
                }
            });
        }
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            finish();
            return;
        }
        webView.evaluateJavascript("(window.__handleBack && window.__handleBack()) || false", value -> {
            if ("true".equals(value)) return;
            boolean serviceActive = PlayerService.instance != null;
            if (serviceActive || isTV) moveTaskToBack(true);
            else finish();
        });
    }

    @Override
    protected void onDestroy() {
        try {
            if (webView != null) {
                webView.removeJavascriptInterface("Android");
                webView.destroy();
                webView = null;
            }
        } catch (Throwable ignored) { }
        super.onDestroy();
    }
}
