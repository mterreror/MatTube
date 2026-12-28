package com.mat.tube;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Ventana principal: WebView con la interfaz de MatTube + puente al extractor y al reproductor. */
public class MainActivity extends Activity {
    private WebView webView;
    private boolean isTV = false;
    private static final int REQ_NOTIF = 7;
    private static final int REQ_INSTALL_SETTINGS = 8;
    private volatile File updateApkFile;
    private volatile String updateVersion = "";
    private boolean pendingInstallAfterSettings = false;
    private boolean installLaunched = false;

    private void cleanupUpdateCache() {
        try {
            File dir = new File(getCacheDir(), "updates");
            File[] fs = dir.listFiles();
            if (fs != null) {
                for (File f : fs) f.delete();
            }
            dir.delete();
        } catch (Throwable ignored) { }
        updateApkFile = null;
    }

    private void sendUpdateEvent(JSONObject ev) {
        if (ev == null) return;
        final String arg = JSONObject.quote(ev.toString());
        runOnUiThread(() -> {
            if (webView != null) {
                try {
                    webView.evaluateJavascript("window.__onUpdateEvent && window.__onUpdateEvent(" + arg + ")", null);
                } catch (Throwable ignored) { }
            }
        });
    }

    private void sendUpdateError(String message) {
        String m = message == null ? "Error" : message.trim();
        if (m.isEmpty()) m = "Error";
        if (m.length() > 300) m = m.substring(0, 300);
        try {
            sendUpdateEvent(new JSONObject().put("status", "error").put("message", m));
        } catch (Throwable ignored) { }
    }

    private void launchApkInstaller() {
        try {
            if (updateApkFile == null || !updateApkFile.exists()) {
                sendUpdateError("No se encontró el archivo descargado.");
                return;
            }
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", updateApkFile);
            SharedPreferences prefs = getSharedPreferences("mattube", MODE_PRIVATE);
            prefs.edit().putString("pendingUpdateVersion", updateVersion).apply();
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            installLaunched = true;
            startActivity(i);
        } catch (Throwable t) {
            installLaunched = false;
            getSharedPreferences("mattube", MODE_PRIVATE).edit().remove("pendingUpdateVersion").apply();
            sendUpdateError("No se pudo abrir el instalador: " + cleanMsg(t));
            cleanupUpdateCache();
        }
    }

    private void downloadUpdateFile(String version, String url) {
        File tmp = null;
        try {
            File dir = new File(getCacheDir(), "updates");
            if (!dir.exists()) dir.mkdirs();
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            File out = new File(dir, "MatTube-update.apk");
            tmp = new File(dir, "MatTube-update.apk.part");
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "MatTube-Android");
            c.setRequestProperty("Accept", "application/octet-stream");
            int code = c.getResponseCode();
            if (code >= 400) throw new Exception("HTTP " + code);
            long total = -1;
            try {
                String cl = c.getHeaderField("Content-Length");
                if (cl != null && !cl.trim().isEmpty()) total = Long.parseLong(cl.trim());
            } catch (Throwable ignored) { }
            InputStream is = c.getInputStream();
            FileOutputStream fos = new FileOutputStream(tmp);
            byte[] buf = new byte[16384];
            long received = 0;
            long lastSent = 0;
            int lastPct = -1;
            int n;
            sendUpdateEvent(new JSONObject().put("status", "downloading").put("percent", 0)
                    .put("received", 0).put("total", total).put("version", version));
            while ((n = is.read(buf)) > 0) {
                fos.write(buf, 0, n);
                received += n;
                long now = System.currentTimeMillis();
                int pct = total > 0 ? (int) Math.min(100, received * 100 / total) : -1;
                if ((pct >= 0 && pct != lastPct && (pct >= 100 || now - lastSent >= 120 || pct - lastPct >= 2))
                        || (pct < 0 && now - lastSent >= 250)) {
                    lastPct = pct;
                    lastSent = now;
                    sendUpdateEvent(new JSONObject().put("status", "downloading").put("percent", pct)
                            .put("received", received).put("total", total).put("version", version));
                }
            }
            fos.flush();
            fos.close();
            is.close();
            c.disconnect();
            if (!tmp.renameTo(out)) {
                throw new Exception("No se pudo guardar el archivo descargado.");
            }
            tmp = null;
            updateApkFile = out;
            updateVersion = version == null ? "" : version;
            sendUpdateEvent(new JSONObject().put("status", "downloaded").put("version", updateVersion));
        } catch (Throwable t) {
            try { if (tmp != null) tmp.delete(); } catch (Throwable ignored) { }
            cleanupUpdateCache();
            sendUpdateError(t.getMessage());
        }
    }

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
        cleanupUpdateCache();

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

        String version = "0.5.21";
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
        public void downloadUpdate(final String version, final String url) {
            new Thread(() -> MainActivity.this.downloadUpdateFile(version, url), "mattube-update").start();
        }

        @JavascriptInterface
        public void installUpdate(final String version) {
            runOnUiThread(() -> {
                if (version != null && !version.isEmpty()) updateVersion = version;
                if (updateApkFile == null || !updateApkFile.exists()) {
                    sendUpdateError("No se encontró el archivo descargado.");
                    return;
                }
                if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                    pendingInstallAfterSettings = true;
                    try {
                        sendUpdateEvent(new JSONObject().put("status", "permission"));
                    } catch (Throwable ignored) { }
                    try {
                        Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + getPackageName()));
                        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(i);
                    } catch (Throwable t) {
                        pendingInstallAfterSettings = false;
                        sendUpdateError("Activa 'Instalar apps desconocidas' para MatTube en Ajustes.");
                        cleanupUpdateCache();
                    }
                    return;
                }
                launchApkInstaller();
            });
        }

        @JavascriptInterface
        public String consumeUpdatedVersion() {
            try {
                SharedPreferences prefs = getSharedPreferences("mattube", MODE_PRIVATE);
                String pending = prefs.getString("pendingUpdateVersion", "");
                if (pending.isEmpty()) return "";
                prefs.edit().remove("pendingUpdateVersion").apply();
                String current = "";
                try { current = getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Throwable ignored) { }
                return pending.equals(current) ? pending : "";
            } catch (Throwable ignored) {
                return "";
            }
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
    protected void onResume() {
        super.onResume();
        if (pendingInstallAfterSettings) {
            pendingInstallAfterSettings = false;
            if (Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls()) {
                launchApkInstaller();
            } else {
                getSharedPreferences("mattube", MODE_PRIVATE).edit().remove("pendingUpdateVersion").apply();
                try { sendUpdateEvent(new JSONObject().put("status", "cancelled").put("message", "Permiso de instalación denegado.")); } catch (Throwable ignored) { }
                cleanupUpdateCache();
            }
            return;
        }
        if (installLaunched) {
            installLaunched = false;
            // Si seguimos vivos al volver del instalador, la instalación no se completó
            getSharedPreferences("mattube", MODE_PRIVATE).edit().remove("pendingUpdateVersion").apply();
            try { sendUpdateEvent(new JSONObject().put("status", "cancelled")); } catch (Throwable ignored) { }
            cleanupUpdateCache();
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
