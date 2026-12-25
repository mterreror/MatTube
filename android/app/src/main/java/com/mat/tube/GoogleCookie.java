package com.mat.tube;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UnsupportedEncodingException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Cuenta de Google estilo escritorio: inicia sesión en la página de cuenta de Google dentro de
 * la app (GoogleWebLoginActivity, WebView), guarda las cookies de youtube.com y sincroniza
 * playlists (incluidas "Ver más tarde" y las guardadas de otros canales) y suscripciones
 * leyendo /feed/playlists y /feed/channels con esas cookies, igual que la versión de escritorio.
 * El contenido de cada playlist se lee con NewPipeExtractor (que recibe las cookies).
 */
public final class GoogleCookie {
    private static final String PREFS = "mattube";
    private static final String COOKIE_KEY = "googleWebCookie";
    private static final String UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36";
    private static final String PLAYLISTS_URL = "https://www.youtube.com/feed/playlists";
    private static final String CHANNELS_URL = "https://www.youtube.com/feed/channels";

    private static final Object LOCK = new Object();
    private static volatile String cachedCookie = "";
    private static volatile boolean cookieLoaded = false;

    // Estado del inicio de sesión en el WebView
    private static int loginSeq = 0;
    private static boolean loginActive = false;
    private static boolean loginDone = false;
    private static String loginError = null;

    private static final Handler main = new Handler(Looper.getMainLooper());

    private GoogleCookie() { }

    private static SharedPreferences prefs() {
        return App.get().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // -------------------- cookies / sesión --------------------

    public static String cookieHeader() {
        if (!cookieLoaded) {
            cachedCookie = prefs().getString(COOKIE_KEY, "");
            cookieLoaded = true;
        }
        return cachedCookie;
    }

    public static boolean isSignedIn() {
        return !cookieHeader().isEmpty();
    }

    private static void saveCookie(String cookie) {
        cachedCookie = cookie == null ? "" : cookie;
        cookieLoaded = true;
        prefs().edit().putString(COOKIE_KEY, cachedCookie).apply();
    }

    private static void clearCookie() {
        cachedCookie = "";
        cookieLoaded = true;
        prefs().edit().remove(COOKIE_KEY).apply();
    }

    public static void logout() {
        cancelLogin();
        clearCookie();
        prefs().edit().remove("googleAccount").remove("googleLastSync").remove("googleLastStats").apply();
    }

    // -------------------- login en WebView --------------------

    public static String loginStart() throws Exception {
        synchronized (LOCK) {
            loginSeq++;
            loginActive = true;
            loginDone = false;
            loginError = null;
        }
        main.post(() -> {
            try {
                Intent i = new Intent(App.get(), GoogleWebLoginActivity.class);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                App.get().startActivity(i);
            } catch (Throwable t) {
                failLogin("No se pudo abrir la página de inicio de sesión de Google: " + t.getMessage());
            }
        });
        return new JSONObject().put("webview", true).put("expiresIn", 600).toString();
    }

    public static boolean isLoginActive() {
        synchronized (LOCK) { return loginActive || loginDone; }
    }

    public static String loginWait() throws Exception {
        int seq;
        synchronized (LOCK) {
            if (!loginActive && !loginDone) throw new Exception("No hay un inicio de sesión en curso. Pulsa «Iniciar sesión con Google».");
            seq = loginSeq;
        }
        long deadline = System.currentTimeMillis() + 10 * 60_000L;
        while (System.currentTimeMillis() < deadline) {
            synchronized (LOCK) {
                if (seq != loginSeq) return new JSONObject().put("cancelled", true).toString();
                if (loginDone) {
                    String err = loginError;
                    loginActive = false;
                    loginDone = false;
                    loginError = null;
                    if (err != null) throw new Exception(err);
                    return new JSONObject().put("ok", true).toString();
                }
            }
            try { Thread.sleep(250); } catch (InterruptedException e) { throw new Exception("Inicio de sesión interrumpido."); }
        }
        synchronized (LOCK) {
            if (seq == loginSeq) { loginActive = false; loginDone = false; }
        }
        throw new Exception("Se agotó el tiempo de espera. Intenta de nuevo.");
    }

    public static void completeLogin(String cookie) {
        synchronized (LOCK) {
            if (!loginActive) return;
            saveCookie(cookie);
            prefs().edit().putString("googleAccount", "Cuenta de Google").apply();
            loginError = null;
            loginDone = true;
        }
    }

    public static void failLogin(String msg) {
        synchronized (LOCK) {
            if (!loginActive) return;
            loginError = (msg == null || msg.isEmpty()) ? "No se pudo iniciar sesión con Google." : msg;
            loginDone = true;
        }
    }

    public static void cancelLogin() {
        synchronized (LOCK) {
            if (loginActive || loginDone) {
                loginSeq++;
                loginActive = false;
                loginDone = false;
                loginError = null;
            }
        }
    }

    // -------------------- sincronización con cookies --------------------

    private static final class FeedData {
        final LinkedHashMap<String, String> items = new LinkedHashMap<>();
        int pages = 0;
    }

    private static final class HttpResult {
        final int code;
        final String body;
        final String url;
        HttpResult(int code, String body, String url) { this.code = code; this.body = body; this.url = url == null ? "" : url; }
    }

    public static String sync() throws Exception {
        String cookie = cookieHeader();
        if (cookie.isEmpty()) throw new Exception("Inicia sesión con Google primero.");
        JSONObject out = new JSONObject();
        JSONArray warnings = new JSONArray();
        String account = prefs().getString("googleAccount", "");
        if (account.isEmpty()) account = "Cuenta de Google";

        // 1) Lista de playlists de la biblioteca (propias y guardadas de otros canales) y suscripciones
        FeedData plFeed = fetchFeed(cookie, PLAYLISTS_URL, false);
        FeedData chFeed = fetchFeed(cookie, CHANNELS_URL, true);

        // 2) "Ver más tarde" y "Me gusta" (no aparecen en la grilla de playlists)
        JSONArray playlists = new JSONArray();
        int totalVideos = 0;
        LinkedHashMap<String, String> pending = new LinkedHashMap<>(plFeed.items);
        for (String[] sp : new String[][]{{"WL", "Ver más tarde"}, {"LL", "Videos que me gustan"}}) {
            try {
                JSONObject p = fetchPlaylist(sp[0], sp[1], account, "");
                if (p.optJSONArray("items").length() > 0) {
                    playlists.put(p);
                    totalVideos += p.optJSONArray("items").length();
                    pending.remove(sp[0]);
                }
            } catch (Throwable ignored) { }
        }

        // 3) Contenido de cada playlist (NewPipeExtractor con las cookies de la sesión)
        for (Map.Entry<String, String> e : pending.entrySet()) {
            String id = e.getKey();
            String title = e.getValue() == null ? "" : e.getValue();
            try {
                JSONObject p = fetchPlaylist(id, title, "", "");
                playlists.put(p);
                totalVideos += p.optJSONArray("items").length();
            } catch (Exception ex) {
                warnings.put("No se pudo leer «" + (title.isEmpty() ? id : title) + "»: " + ex.getMessage());
                JSONObject p = new JSONObject();
                p.put("id", id);
                p.put("url", "https://www.youtube.com/playlist?list=" + id);
                p.put("name", title.isEmpty() ? "Playlist" : title);
                p.put("uploader", "");
                p.put("count", 0);
                p.put("thumbnail", "");
                p.put("items", new JSONArray());
                p.put("next", "");
                playlists.put(p);
            }
        }

        // 4) Suscripciones
        JSONArray subs = new JSONArray();
        for (Map.Entry<String, String> e : chFeed.items.entrySet()) {
            String id = e.getKey();
            if (id == null || !id.startsWith("UC")) continue;
            String name = e.getValue() == null ? "" : e.getValue();
            JSONObject s = new JSONObject();
            s.put("id", id);
            s.put("name", name.isEmpty() ? "Canal" : name);
            s.put("url", "https://www.youtube.com/channel/" + id);
            s.put("thumbnail", "");
            subs.put(s);
        }

        JSONObject stats = new JSONObject();
        stats.put("playlists", playlists.length());
        stats.put("videos", totalVideos);
        stats.put("subscriptions", subs.length());
        out.put("account", account);
        out.put("playlists", playlists);
        out.put("subscriptions", subs);
        out.put("stats", stats);
        out.put("warnings", warnings);

        prefs().edit()
                .putString("googleAccount", account)
                .putLong("googleLastSync", System.currentTimeMillis())
                .putString("googleLastStats", stats.optInt("playlists") + " playlists · " + stats.optInt("videos") + " videos · " + stats.optInt("subscriptions") + " suscripciones")
                .apply();
        return out.toString();
    }

    private static JSONObject fetchPlaylist(String id, String fallbackName, String fallbackUploader, String fallbackThumb) throws Exception {
        String url = "https://www.youtube.com/playlist?list=" + id;
        JSONObject first = new JSONObject(Api.handle("playlist", new JSONObject().put("url", url).toString()));
        JSONArray items = new JSONArray();
        appendItems(items, first.optJSONArray("items"), 500);
        String next = first.optString("next", "");
        int pages = 1;
        while (!next.isEmpty() && items.length() < 500 && pages < 10) {
            JSONObject pg = new JSONObject(Api.handle("next", new JSONObject().put("key", next).toString()));
            appendItems(items, pg.optJSONArray("items"), 500);
            next = pg.optString("next", "");
            pages++;
        }
        JSONObject p = new JSONObject();
        p.put("id", id);
        p.put("url", url);
        String name = first.optString("name", "");
        if (name.isEmpty()) name = (fallbackName != null && !fallbackName.isEmpty()) ? fallbackName : "Playlist";
        p.put("name", name);
        String up = first.optString("uploader", "");
        if (up.isEmpty()) up = fallbackUploader == null ? "" : fallbackUploader;
        p.put("uploader", up);
        p.put("count", Math.max(first.optInt("count", 0), items.length()));
        String th = first.optString("thumbnail", "");
        if (th.isEmpty()) th = fallbackThumb == null ? "" : fallbackThumb;
        p.put("thumbnail", th);
        p.put("items", items);
        p.put("next", "");
        return p;
    }

    private static void appendItems(JSONArray out, JSONArray in, int limit) throws Exception {
        if (in == null) return;
        for (int i = 0; i < in.length() && out.length() < limit; i++) {
            JSONObject it = in.optJSONObject(i);
            if (it == null) continue;
            String type = it.optString("type", "video");
            if (!"video".equals(type)) continue;
            String id = it.optString("id", "");
            if (id.isEmpty()) continue;
            String title = it.optString("title", "");
            if (title.isEmpty() || title.equals("Private video") || title.equals("Deleted video")
                    || title.equals("Video privado") || title.equals("Video no disponible")) continue;
            JSONObject v = new JSONObject();
            v.put("id", id);
            v.put("title", title);
            v.put("uploader", it.optString("uploader", ""));
            String th = it.optString("thumbnail", "");
            v.put("thumbnail", th.isEmpty() ? ("https://i.ytimg.com/vi/" + id + "/mqdefault.jpg") : th);
            v.put("duration", it.optLong("duration", 0));
            v.put("views", it.optLong("views", 0));
            v.put("live", it.optBoolean("live", false));
            v.put("url", "https://www.youtube.com/watch?v=" + id);
            out.put(v);
        }
    }

    // -------------------- lectura de /feed/playlists y /feed/channels --------------------

    private static FeedData fetchFeed(String cookie, String url, boolean channels) throws Exception {
        Map<String, String> h = new LinkedHashMap<>();
        h.put("User-Agent", UA);
        h.put("Cookie", cookie);
        h.put("Accept-Language", "es-419,es;q=0.9,en;q=0.6");
        h.put("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
        HttpResult r = http("GET", url, null, null, h);
        String finalUrl = r.url.isEmpty() ? url : r.url;
        if (finalUrl.contains("accounts.google.com") || finalUrl.contains("/signin") || finalUrl.contains("ServiceLogin") || finalUrl.contains("CookieMismatch")) {
            clearCookie();
            throw new Exception("Tu sesión de Google expiró. Vuelve a iniciar sesión.");
        }
        if (r.code >= 400) throw new Exception("YouTube respondió HTTP " + r.code + ". Intenta de nuevo.");
        String html = r.body;
        if (!html.contains("\"LOGGED_IN\":true")) {
            if (html.contains("\"LOGGED_IN\":false") || html.contains("CookieMismatch")) {
                clearCookie();
                throw new Exception("Tu sesión de Google expiró. Vuelve a iniciar sesión.");
            }
            throw new Exception("YouTube no devolvió tu lista. Intenta de nuevo.");
        }
        JSONObject data = extractYtInitialData(html);
        if (data == null) throw new Exception("No se pudo leer la respuesta de YouTube.");
        FeedData fd = new FeedData();
        collectFromData(data, channels, fd.items);
        String key = rx(html, "\"INNERTUBE_API_KEY\":\"([^\"]+)\"", "");
        String cv = rx(html, "\"INNERTUBE_CLIENT_VERSION\":\"([^\"]+)\"", "2.20250101.00.00");
        String gl = rx(html, "\"GL\":\"([A-Z]{2})\"", "US");
        String hl = rx(html, "\"HL\":\"([a-z-]+)\"", "es");
        String token = findContinuation(data, 0);
        int pages = 1;
        while (token != null && !key.isEmpty() && pages < 80) {
            JSONObject client = new JSONObject()
                    .put("clientName", "WEB").put("clientVersion", cv).put("hl", hl).put("gl", gl);
            JSONObject body = new JSONObject()
                    .put("context", new JSONObject().put("client", client))
                    .put("continuation", token);
            Map<String, String> hh = new LinkedHashMap<>();
            hh.put("User-Agent", UA);
            hh.put("Cookie", cookie);
            hh.put("Accept-Language", "es-419,es;q=0.9");
            hh.put("Accept", "application/json");
            hh.put("Content-Type", "application/json");
            hh.put("X-Youtube-Client-Name", "1");
            hh.put("X-Youtube-Client-Version", cv);
            HttpResult pr = http("POST", "https://www.youtube.com/youtubei/v1/browse?key=" + enc(key) + "&prettyPrint=false", body.toString(), "application/json", hh);
            if (pr.code != 200) break;
            JSONObject j = parse(pr.body);
            if (j == null) break;
            collectFromData(j, channels, fd.items);
            String nt = findContinuation(j, 0);
            if (nt == null || nt.equals(token)) break;
            token = nt;
            pages++;
        }
        fd.pages = pages;
        return fd;
    }

    private static boolean isPlaylistId(String s) {
        return s != null && Pattern.matches("^(PL|UU|OL|FL|EL)[\\w-]{10,}$", s);
    }

    private static String textOf(Object t) {
        if (t == null || t == JSONObject.NULL) return "";
        if (t instanceof String) return (String) t;
        if (t instanceof JSONObject) {
            JSONObject o = (JSONObject) t;
            if (o.has("simpleText")) return o.optString("simpleText", "");
            if (o.has("content")) return o.optString("content", "");
            JSONArray runs = o.optJSONArray("runs");
            if (runs != null) {
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < runs.length(); i++) {
                    JSONObject r = runs.optJSONObject(i);
                    if (r != null) sb.append(r.optString("text", ""));
                }
                return sb.toString();
            }
        }
        return "";
    }

    private static String titleFrom(JSONObject o) {
        List<String> cands = new ArrayList<>();
        cands.add(textOf(o.opt("title")));
        cands.add(textOf(o.opt("channelName")));
        JSONObject meta = o.optJSONObject("metadata");
        if (meta != null) {
            JSONObject lm = meta.optJSONObject("lockupMetadataViewModel");
            if (lm != null) {
                cands.add(textOf(lm.opt("title")));
                JSONObject cm = lm.optJSONObject("contentMetadataViewModel");
                JSONArray rows = cm != null ? cm.optJSONArray("metadataRows") : null;
                JSONObject row0 = rows != null ? rows.optJSONObject(0) : null;
                JSONArray parts = row0 != null ? row0.optJSONArray("metadataParts") : null;
                if (parts != null) {
                    for (int i = 0; i < parts.length(); i++) {
                        JSONObject p = parts.optJSONObject(i);
                        if (p != null) cands.add(textOf(p.opt("text")));
                    }
                }
            }
        }
        JSONObject lm2 = o.optJSONObject("lockupMetadataViewModel");
        if (lm2 != null) cands.add(textOf(lm2.opt("title")));
        for (String c : cands) {
            if (c != null && !c.trim().isEmpty()) return c;
        }
        return "";
    }

    private static void collectFromData(Object node, boolean channels, LinkedHashMap<String, String> acc) {
        if (node == null || node == JSONObject.NULL) return;
        if (node instanceof JSONArray) {
            JSONArray arr = (JSONArray) node;
            for (int i = 0; i < arr.length(); i++) collectFromData(arr.opt(i), channels, acc);
            return;
        }
        if (!(node instanceof JSONObject)) return;
        JSONObject o = (JSONObject) node;
        String id = "";
        if (channels) {
            String cid = o.optString("channelId", "");
            if (cid.startsWith("UC") && cid.length() >= 12) id = cid;
            else {
                String cont = o.optString("contentId", "");
                if (cont.startsWith("UC") && cont.length() >= 12) id = cont;
            }
        } else {
            String pid = o.optString("playlistId", "");
            if (isPlaylistId(pid)) id = pid;
            else {
                String cont = o.optString("contentId", "");
                if (isPlaylistId(cont)) id = cont;
            }
        }
        if (!id.isEmpty()) {
            String t = titleFrom(o).trim();
            String prev = acc.get(id);
            if (prev == null) acc.put(id, t);
            else if (!t.isEmpty() && t.length() > prev.length()) acc.put(id, t);
        }
        java.util.Iterator<String> keys = o.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            collectFromData(o.opt(k), channels, acc);
        }
    }

    private static String findContinuation(Object node, int depth) {
        if (node == null || node == JSONObject.NULL || depth > 16) return null;
        if (node instanceof JSONArray) {
            JSONArray arr = (JSONArray) node;
            for (int i = 0; i < arr.length(); i++) {
                String r = findContinuation(arr.opt(i), depth + 1);
                if (r != null) return r;
            }
            return null;
        }
        if (!(node instanceof JSONObject)) return null;
        JSONObject o = (JSONObject) node;
        JSONObject cc = o.optJSONObject("continuationCommand");
        if (cc != null) {
            String tok = cc.optString("token", "");
            if (!tok.isEmpty()) return tok;
        }
        java.util.Iterator<String> keys = o.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            String r = findContinuation(o.opt(k), depth + 1);
            if (r != null) return r;
        }
        return null;
    }

    private static JSONObject extractJsonAfter(String html, String marker) {
        int i = html.indexOf(marker);
        if (i < 0) return null;
        int start = html.indexOf('{', i + marker.length() - 1);
        if (start < 0) return null;
        int depth = 0;
        boolean inStr = false, esc = false;
        for (int j = start; j < html.length(); j++) {
            char ch = html.charAt(j);
            if (inStr) {
                if (esc) esc = false;
                else if (ch == '\\') esc = true;
                else if (ch == '"') inStr = false;
            } else if (ch == '"') {
                inStr = true;
            } else if (ch == '{') {
                depth++;
            } else if (ch == '}') {
                depth--;
                if (depth == 0) {
                    try { return new JSONObject(html.substring(start, j + 1)); }
                    catch (Throwable t) { return null; }
                }
            }
        }
        return null;
    }

    private static JSONObject extractYtInitialData(String html) {
        for (String marker : new String[]{"var ytInitialData = ", "window[\"ytInitialData\"] = ", "ytInitialData = "}) {
            JSONObject d = extractJsonAfter(html, marker);
            if (d != null) return d;
        }
        return null;
    }

    private static String rx(String s, String pattern, String def) {
        try {
            Matcher m = Pattern.compile(pattern).matcher(s);
            if (m.find() && m.groupCount() >= 1) return m.group(1);
        } catch (Throwable ignored) { }
        return def;
    }

    // -------------------- utilidades HTTP --------------------

    private static JSONObject parse(String s) {
        try { return new JSONObject(s); } catch (Throwable t) { return null; }
    }

    private static String enc(String s) {
        try { return URLEncoder.encode(s == null ? "" : s, "UTF-8"); }
        catch (UnsupportedEncodingException e) { return s == null ? "" : s; }
    }

    private static HttpResult http(String method, String url, String body, String contentType, Map<String, String> headers) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(20000);
        c.setReadTimeout(30000);
        c.setRequestMethod(method);
        c.setRequestProperty("Accept-Encoding", "identity");
        if (body != null) {
            c.setDoOutput(true);
            if (contentType != null) c.setRequestProperty("Content-Type", contentType);
        }
        if (headers != null) {
            for (Map.Entry<String, String> e : headers.entrySet()) c.setRequestProperty(e.getKey(), e.getValue());
        }
        if (body != null) {
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = c.getOutputStream()) { os.write(b); }
        }
        int code = c.getResponseCode();
        InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
        String out = "";
        if (is != null) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
            is.close();
            out = new String(bos.toByteArray(), StandardCharsets.UTF_8);
        }
        String finalUrl = c.getURL() != null ? c.getURL().toString() : url;
        c.disconnect();
        return new HttpResult(code, out, finalUrl);
    }
}
