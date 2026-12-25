package com.mat.tube;

import android.app.Activity;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Inicio de sesión con la cuenta de Google dentro de la app (como la ventana de Chrome de escritorio):
 * carga la página de inicio de sesión de Google, espera a que el usuario elija su cuenta y, al llegar
 * a YouTube con la sesión iniciada, guarda las cookies de youtube.com y cierra.
 */
public class GoogleWebLoginActivity extends Activity {
    private static final String LOGIN_URL = "https://accounts.google.com/ServiceLogin?service=youtube&hl=es&continue=https%3A%2F%2Fwww.youtube.com%2F";
    private static final String UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240805.005) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36";

    private WebView web;
    private boolean finished = false;

    private int dp(int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    private void finishOnce(String error) {
        if (finished) return;
        finished = true;
        if (error != null) GoogleCookie.failLogin(error);
        try { if (web != null) web.stopLoading(); } catch (Throwable ignored) { }
        finish();
    }

    private void fail(String msg) {
        if (finished) return;
        finishOnce(msg);
    }

    @SuppressWarnings("deprecation")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0a0c11"));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Color.parseColor("#11151e"));
        bar.setPadding(dp(14), dp(6), dp(8), dp(6));

        TextView title = new TextView(this);
        title.setText("Iniciar sesión con Google");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        title.setSingleLine(true);
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button cancel = new Button(this);
        cancel.setText("Cancelar");
        cancel.setAllCaps(false);
        cancel.setOnClickListener(v -> {
            GoogleCookie.cancelLogin();
            finishOnce(null);
        });
        bar.addView(cancel);

        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        web = new WebView(this);
        web.setBackgroundColor(Color.WHITE);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setUserAgentString(UA);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                checkPage(view, url);
            }
        });
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);
        web.loadUrl(LOGIN_URL);
    }

    private void checkPage(WebView view, String url) {
        if (url == null || finished) return;
        try {
            Uri u = Uri.parse(url);
            String host = u.getHost() == null ? "" : u.getHost();

            if (url.contains("/signin/rejected") || url.contains("CookieMismatch") || url.contains("/deniedsignin")) {
                fail("Google bloqueó el inicio de sesión en el navegador integrado. Toca «Usar código de Google» para iniciar sesión con un código.");
                return;
            }

            // Al llegar a YouTube con la sesión iniciada: guardar cookies de youtube.com y cerrar
            if ((host.equals("www.youtube.com") || host.equals("m.youtube.com") || host.equals("youtube.com"))
                    && !url.contains("/signin") && !url.contains("ServiceLogin")) {
                String cookies = CookieManager.getInstance().getCookie("https://www.youtube.com");
                if (cookies != null && cookies.contains("SAPISID=") && cookies.contains("SID=")) {
                    final String ck = cookies;
                    view.postDelayed(() -> {
                        if (finished) return;
                        String c2 = CookieManager.getInstance().getCookie("https://www.youtube.com");
                        String use = (c2 != null && c2.contains("SAPISID=")) ? c2 : ck;
                        CookieManager.getInstance().flush();
                        GoogleCookie.completeLogin(use);
                        finishOnce(null);
                    }, 1200);
                    return;
                }
            }

            // Detectar la pantalla de "El navegador o la app no son seguros"
            if (host.endsWith("google.com")) {
                view.evaluateJavascript("(document.body ? document.body.innerText : '').slice(0, 3000)", value -> {
                    if (finished || value == null) return;
                    String t = value.toLowerCase();
                    boolean blocked = t.contains("no es seguro") || t.contains("not secure")
                            || t.contains("browser or app may not be secure") || t.contains("browser or app")
                            || t.contains("no puedes acceder") || t.contains("couldn't sign you in")
                            || t.contains("couldn’t sign you in");
                    if (blocked) {
                        fail("Google bloqueó el inicio de sesión en el navegador integrado. Toca «Usar código de Google» para iniciar sesión con un código.");
                    }
                });
            }
        } catch (Throwable ignored) { }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        GoogleCookie.cancelLogin();
        finishOnce(null);
    }

    @Override
    protected void onDestroy() {
        try {
            if (web != null) {
                if (web.getParent() instanceof ViewGroup) ((ViewGroup) web.getParent()).removeView(web);
                web.stopLoading();
                web.destroy();
                web = null;
            }
        } catch (Throwable ignored) { }
        super.onDestroy();
    }
}
