package com.mat.tube;

import android.content.Context;
import android.content.SharedPreferences;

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
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Cuenta de Google en Android.
 * - Inicio de sesión con el flujo OAuth 2.0 para TV y dispositivos de entrada limitada
 *   (código de usuario + https://www.google.com/device). No usa WebView (Google lo bloquea).
 * - Lee playlists y suscripciones con YouTube Data API v3 usando el token OAuth.
 * El ID y el secreto de cliente OAuth los configura el usuario en Ajustes (se guardan en SharedPreferences).
 */
public final class Google {
    private static final String PREFS = "mattube";
    private static final String DEVICE_CODE_URL = "https://oauth2.googleapis.com/device/code";
    private static final String TOKEN_URL = "https://oauth2.googleapis.com/token";
    private static final String REVOKE_URL = "https://oauth2.googleapis.com/revoke";
    private static final String API = "https://www.googleapis.com/youtube/v3/";
    private static final String SCOPE = "https://www.googleapis.com/auth/youtube.readonly";
    private static final String GRANT_DEVICE = "urn:ietf:params:oauth:grant-type:device_code";

    private static final Object LOGIN_LOCK = new Object();
    private static String pendingDeviceCode = "";
    private static int pendingInterval = 5;
    private static long pendingExpiresAt = 0;
    private static int pendingSeq = 0;

    private Google() { }

    private static SharedPreferences prefs() {
        return App.get().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String assetClientId = "";
    private static String assetClientSecret = "";
    private static boolean assetLoaded = false;

    /** Credenciales OAuth integradas en el APK (assets/oauth.json): el usuario no las ve ni escribe. */
    private static synchronized void loadAssetCredentials() {
        if (assetLoaded) return;
        assetLoaded = true;
        try (InputStream is = App.get().getAssets().open("oauth.json")) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
            JSONObject j = new JSONObject(new String(bos.toByteArray(), StandardCharsets.UTF_8));
            assetClientId = j.optString("clientId", "").trim();
            assetClientSecret = j.optString("clientSecret", "").trim();
        } catch (Throwable ignored) { }
    }

    private static String clientId() {
        loadAssetCredentials();
        if (!assetClientId.isEmpty()) return assetClientId;
        return prefs().getString("googleClientId", "").trim();
    }

    private static String clientSecret() {
        loadAssetCredentials();
        if (!assetClientSecret.isEmpty()) return assetClientSecret;
        return prefs().getString("googleClientSecret", "").trim();
    }

    public static String handle(String method, JSONObject a) throws Exception {
        switch (method) {
            case "googleStatus": return status();
            case "googleSetConfig": return setConfig(a);
            case "googleLoginStart": return loginStart(a);
            case "googleLoginWait": return loginWait();
            case "googleLoginCancel": return loginCancel();
            case "googleSync": return sync();
            case "googleLogout": return logout();
            default: throw new IllegalArgumentException("Método desconocido: " + method);
        }
    }

    // -------------------- configuración / estado --------------------

    public static String status() throws Exception {
        SharedPreferences p = prefs();
        boolean oauthReady = !clientId().isEmpty() && !clientSecret().isEmpty();
        String rt = p.getString("googleRefreshToken", "");
        boolean web = GoogleCookie.isSignedIn();
        JSONObject o = new JSONObject();
        o.put("configured", true);
        o.put("signedIn", web || (oauthReady && !rt.isEmpty()));
        o.put("account", p.getString("googleAccount", ""));
        o.put("lastSync", p.getLong("googleLastSync", 0));
        o.put("lastStats", p.getString("googleLastStats", ""));
        return o.toString();
    }

    public static String setConfig(JSONObject a) throws Exception {
        String cid = a.optString("clientId", "").trim();
        String sec = a.optString("clientSecret", "").trim();
        SharedPreferences p = prefs();
        String oldCid = p.getString("googleClientId", "");
        String oldSec = p.getString("googleClientSecret", "");
        SharedPreferences.Editor e = p.edit().putString("googleClientId", cid).putString("googleClientSecret", sec);
        if (!cid.equals(oldCid) || !sec.equals(oldSec)) {
            // otras credenciales: los tokens anteriores ya no sirven
            e.remove("googleRefreshToken").remove("googleAccessToken").remove("googleAccessExp")
             .remove("googleAccount").remove("googleLastStats").remove("googleLastSync");
        }
        e.apply();
        return status();
    }

    // -------------------- OAuth dispositivo --------------------

    /** Inicio de sesión: por defecto en la página de cuenta de Google dentro de la app (como escritorio); mode=device usa el código. */
    public static String loginStart(JSONObject a) throws Exception {
        if ("device".equalsIgnoreCase(a.optString("mode", "web"))) return loginStartDevice();
        return GoogleCookie.loginStart();
    }

    private static String loginStartDevice() throws Exception {
        String cid = clientId();
        String sec = clientSecret();
        if (cid.isEmpty() || sec.isEmpty()) {
            throw new Exception("Faltan las credenciales OAuth integradas en la app.");
        }
        HttpResult r = http("POST", DEVICE_CODE_URL,
                form("client_id", cid, "scope", SCOPE), null);
        JSONObject j = parse(r.body);
        if (r.code >= 400 || j == null || j.has("error")) {
            throw new Exception("Google rechazó la solicitud: " + apiError(j, r.code));
        }
        String deviceCode = j.optString("device_code", "");
        if (deviceCode.isEmpty()) throw new Exception("Google no devolvió un código de dispositivo.");
        JSONObject out = new JSONObject();
        out.put("userCode", j.optString("user_code", ""));
        String vurl = j.optString("verification_url", "");
        if (vurl.isEmpty()) vurl = j.optString("verification_uri", "https://www.google.com/device");
        out.put("verificationUrl", vurl);
        int expires = j.optInt("expires_in", 1800);
        int interval = Math.max(5, j.optInt("interval", 5));
        out.put("expiresIn", expires);
        out.put("interval", interval);
        synchronized (LOGIN_LOCK) {
            pendingDeviceCode = deviceCode;
            pendingInterval = interval;
            pendingExpiresAt = System.currentTimeMillis() + expires * 1000L;
            pendingSeq++;
        }
        return out.toString();
    }

    public static String loginWait() throws Exception {
        if (GoogleCookie.isLoginActive()) return GoogleCookie.loginWait();
        String deviceCode;
        int interval;
        long expiresAt;
        int seq;
        synchronized (LOGIN_LOCK) {
            if (pendingDeviceCode.isEmpty()) {
                throw new Exception("No hay un inicio de sesión en curso. Pulsa primero «Iniciar sesión con Google».");
            }
            deviceCode = pendingDeviceCode;
            interval = pendingInterval;
            expiresAt = pendingExpiresAt;
            seq = pendingSeq;
        }
        String cid = clientId();
        String sec = clientSecret();
        long sleepMs = Math.max(5, interval) * 1000L;
        while (System.currentTimeMillis() < expiresAt) {
            if (cancelled(seq)) return new JSONObject().put("cancelled", true).toString();
            try {
                Thread.sleep(sleepMs);
            } catch (InterruptedException e) {
                throw new Exception("Inicio de sesión interrumpido.");
            }
            if (cancelled(seq)) return new JSONObject().put("cancelled", true).toString();
            if (System.currentTimeMillis() >= expiresAt) break;
            HttpResult r = http("POST", TOKEN_URL, form(
                    "client_id", cid, "client_secret", sec,
                    "device_code", deviceCode, "grant_type", GRANT_DEVICE), null);
            JSONObject j = parse(r.body);
            String err = j != null ? j.optString("error", "") : "";
            if (r.code == 200 && j != null && j.has("access_token")) {
                String rt = j.optString("refresh_token", "");
                if (rt.isEmpty()) throw new Exception("Google no devolvió un token de actualización. Inténtalo de nuevo.");
                long exp = System.currentTimeMillis() + j.optLong("expires_in", 3600) * 1000L;
                prefs().edit()
                        .putString("googleRefreshToken", rt)
                        .putString("googleAccessToken", j.optString("access_token", ""))
                        .putLong("googleAccessExp", exp)
                        .apply();
                synchronized (LOGIN_LOCK) {
                    pendingDeviceCode = "";
                    pendingSeq++;
                }
                return new JSONObject().put("ok", true).toString();
            }
            if ("authorization_pending".equals(err)) continue;
            if ("slow_down".equals(err)) {
                interval += 5;
                sleepMs = interval * 1000L;
                continue;
            }
            if ("access_denied".equals(err)) throw new Exception("Cancelaste el inicio de sesión en Google.");
            if ("expired_token".equals(err)) throw new Exception("El código expiró. Pide uno nuevo.");
            throw new Exception("Google: " + apiError(j, r.code));
        }
        throw new Exception("El código expiró. Pide uno nuevo.");
    }

    public static String loginCancel() throws Exception {
        GoogleCookie.cancelLogin();
        synchronized (LOGIN_LOCK) {
            pendingSeq++;
            pendingDeviceCode = "";
        }
        return new JSONObject().put("cancelled", true).toString();
    }

    private static boolean cancelled(int seq) {
        synchronized (LOGIN_LOCK) {
            return seq != pendingSeq;
        }
    }

    public static String logout() throws Exception {
        GoogleCookie.logout();
        SharedPreferences p = prefs();
        String rt = p.getString("googleRefreshToken", "");
        if (!rt.isEmpty()) {
            try { http("POST", REVOKE_URL, form("token", rt), null); } catch (Throwable ignored) { }
        }
        synchronized (LOGIN_LOCK) {
            pendingSeq++;
            pendingDeviceCode = "";
        }
        p.edit().remove("googleRefreshToken").remove("googleAccessToken").remove("googleAccessExp")
                .remove("googleAccount").remove("googleLastStats").remove("googleLastSync").apply();
        return status();
    }

    // -------------------- token de acceso --------------------

    private static String accessToken() throws Exception {
        SharedPreferences p = prefs();
        String at = p.getString("googleAccessToken", "");
        long exp = p.getLong("googleAccessExp", 0);
        if (!at.isEmpty() && System.currentTimeMillis() < exp - 60000) return at;
        String rt = p.getString("googleRefreshToken", "");
        if (rt.isEmpty()) throw new Exception("Inicia sesión con Google primero.");
        String cid = clientId();
        String sec = clientSecret();
        HttpResult r = http("POST", TOKEN_URL, form(
                "client_id", cid, "client_secret", sec,
                "refresh_token", rt, "grant_type", "refresh_token"), null);
        JSONObject j = parse(r.body);
        String err = j != null ? j.optString("error", "") : "";
        if (r.code != 200 || j == null || !j.has("access_token")) {
            if ("invalid_grant".equals(err)) {
                p.edit().remove("googleRefreshToken").remove("googleAccessToken").remove("googleAccessExp").apply();
                throw new Exception("La sesión de Google expiró (o la app OAuth está en modo Prueba). Vuelve a iniciar sesión.");
            }
            throw new Exception("No se pudo renovar el acceso a Google: " + apiError(j, r.code));
        }
        at = j.getString("access_token");
        exp = System.currentTimeMillis() + j.optLong("expires_in", 3600) * 1000L;
        SharedPreferences.Editor e = p.edit().putString("googleAccessToken", at).putLong("googleAccessExp", exp);
        if (j.has("refresh_token")) e.putString("googleRefreshToken", j.getString("refresh_token"));
        e.apply();
        return at;
    }

    // -------------------- sincronización (YouTube Data API v3) --------------------

    /** Cookies de youtube.com de la sesión iniciada en la app (las usa AndroidDownloader para NewPipeExtractor). */
    static String youtubeCookieHeader() {
        return GoogleCookie.cookieHeader();
    }

    public static String sync() throws Exception {
        if (GoogleCookie.isSignedIn()) return GoogleCookie.sync();
        return syncWithOAuth();
    }

    private static String syncWithOAuth() throws Exception {
        String at = accessToken();
        JSONObject out = new JSONObject();
        JSONArray warnings = new JSONArray();

        // Nombre de la cuenta = título del canal de YouTube
        String account = prefs().getString("googleAccount", "");
        try {
            JSONObject ch = apiGet("channels", params("part", "snippet", "mine", "true"), at);
            JSONArray ci = ch.optJSONArray("items");
            if (ci != null && ci.length() > 0) {
                JSONObject sn = ci.getJSONObject(0).optJSONObject("snippet");
                if (sn != null) account = sn.optString("title", account);
            }
        } catch (Throwable t) {
            warnings.put("No se pudo leer el nombre del canal: " + t.getMessage());
        }
        if (account.isEmpty()) account = "Cuenta de Google";

        // Playlists propias
        List<JSONObject> list = new ArrayList<>();
        Map<String, JSONObject> byId = new LinkedHashMap<>();
        String page = "";
        int pages = 0;
        do {
            Map<String, String> q = params("part", "snippet,contentDetails", "mine", "true", "maxResults", "50");
            if (!page.isEmpty()) q.put("pageToken", page);
            JSONObject j = apiGet("playlists", q, at);
            JSONArray items = j.optJSONArray("items");
            for (int i = 0; items != null && i < items.length(); i++) {
                JSONObject it = items.getJSONObject(i);
                String id = it.optString("id", "");
                if (id.isEmpty() || byId.containsKey(id)) continue;
                JSONObject sn = it.optJSONObject("snippet");
                JSONObject cd = it.optJSONObject("contentDetails");
                String title = sn != null ? sn.optString("title", "Playlist") : "Playlist";
                if (sn != null) {
                    JSONObject loc = sn.optJSONObject("localized");
                    if (loc != null && !loc.optString("title", "").isEmpty()) title = loc.optString("title");
                }
                JSONObject p = new JSONObject();
                p.put("id", id);
                p.put("url", "https://www.youtube.com/playlist?list=" + id);
                p.put("name", title);
                p.put("uploader", sn != null ? sn.optString("channelTitle", account) : account);
                p.put("count", cd != null ? cd.optInt("itemCount", 0) : 0);
                p.put("thumbnail", thumb(sn));
                p.put("items", new JSONArray());
                p.put("next", "");
                byId.put(id, p);
                list.add(p);
            }
            page = j.optString("nextPageToken", "");
            pages++;
        } while (!page.isEmpty() && pages < 20);

        // Contenido de cada playlist (hasta 500 videos; duración y vistas con videos.list)
        int totalVideos = 0;
        for (JSONObject p : list) {
            try {
                JSONArray vids = fetchPlaylistItems(p.getString("id"), at, account, 500);
                p.put("items", vids);
                p.put("count", Math.max(p.optInt("count", 0), vids.length()));
                totalVideos += vids.length();
            } catch (Exception e) {
                warnings.put("No se pudo leer «" + p.optString("name") + "»: " + e.getMessage());
            }
        }

        // "Ver más tarde" (WL) y "Me gusta" (LL) no aparecen en playlists.list(mine=true);
        // se intenta leerlos directamente (YouTube Data API suele no exponerlos).
        JSONObject watchLater = trySpecialPlaylist("WL", "Ver más tarde", at, account);
        JSONObject liked = trySpecialPlaylist("LL", "Videos que me gustan", at, account);
        JSONArray playlists = new JSONArray();
        if (watchLater != null) { playlists.put(watchLater); totalVideos += watchLater.optJSONArray("items").length(); }
        if (liked != null) { playlists.put(liked); totalVideos += liked.optJSONArray("items").length(); }
        for (JSONObject p : list) playlists.put(p);

        // Suscripciones
        JSONArray subs = fetchSubscriptions(at);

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

    private static JSONObject trySpecialPlaylist(String id, String name, String at, String account) {
        try {
            JSONArray vids = fetchPlaylistItems(id, at, account, 500);
            if (vids.length() == 0) return null;
            JSONObject p = new JSONObject();
            p.put("id", id);
            p.put("url", "https://www.youtube.com/playlist?list=" + id);
            p.put("name", name);
            p.put("uploader", account);
            p.put("count", vids.length());
            p.put("thumbnail", vids.getJSONObject(0).optString("thumbnail", ""));
            p.put("items", vids);
            p.put("next", "");
            return p;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JSONArray fetchPlaylistItems(String playlistId, String at, String account, int limit) throws Exception {
        Map<String, JSONObject> byId = new LinkedHashMap<>();
        String page = "";
        int pages = 0;
        do {
            Map<String, String> q = params("part", "snippet,contentDetails", "playlistId", playlistId, "maxResults", "50");
            if (!page.isEmpty()) q.put("pageToken", page);
            JSONObject j = apiGet("playlistItems", q, at);
            JSONArray items = j.optJSONArray("items");
            for (int i = 0; items != null && i < items.length(); i++) {
                if (byId.size() >= limit) break;
                JSONObject it = items.getJSONObject(i);
                JSONObject sn = it.optJSONObject("snippet");
                JSONObject cd = it.optJSONObject("contentDetails");
                String vid = cd != null ? cd.optString("videoId", "") : "";
                if (vid.isEmpty() && sn != null) {
                    JSONObject rid = sn.optJSONObject("resourceId");
                    vid = rid != null ? rid.optString("videoId", "") : sn.optString("videoId", "");
                }
                if (vid.isEmpty()) continue;
                String title = sn != null ? sn.optString("title", "") : "";
                if (title.equals("Private video") || title.equals("Deleted video")
                        || title.equals("Video privado") || title.equals("Video no disponible")) continue;
                JSONObject o = new JSONObject();
                o.put("id", vid);
                o.put("title", title.isEmpty() ? vid : title);
                o.put("uploader", sn != null ? sn.optString("videoOwnerChannelTitle", sn.optString("channelTitle", account)) : account);
                o.put("thumbnail", "https://i.ytimg.com/vi/" + vid + "/mqdefault.jpg");
                o.put("duration", 0);
                o.put("views", 0);
                o.put("live", false);
                o.put("url", "https://www.youtube.com/watch?v=" + vid);
                byId.put(vid, o);
            }
            page = j.optString("nextPageToken", "");
            pages++;
        } while (!page.isEmpty() && pages < 20 && byId.size() < limit);

        // Detalles (duración, vistas, canal, directo) por lotes de 50
        List<String> ids = new ArrayList<>(byId.keySet());
        for (int i = 0; i < ids.size(); i += 50) {
            List<String> chunk = ids.subList(i, Math.min(ids.size(), i + 50));
            Map<String, String> q = params("part", "snippet,contentDetails,statistics", "id", join(chunk, ","));
            try {
                JSONObject j = apiGet("videos", q, at);
                JSONArray vitems = j.optJSONArray("items");
                for (int k = 0; vitems != null && k < vitems.length(); k++) {
                    JSONObject v = vitems.getJSONObject(k);
                    JSONObject o = byId.get(v.optString("id", ""));
                    if (o == null) continue;
                    JSONObject sn = v.optJSONObject("snippet");
                    if (sn != null) {
                        o.put("title", sn.optString("title", o.optString("title")));
                        o.put("uploader", sn.optString("videoOwnerChannelTitle", sn.optString("channelTitle", o.optString("uploader"))));
                        String l = sn.optString("liveBroadcastContent", "none");
                        o.put("live", "live".equals(l) || "upcoming".equals(l));
                    }
                    JSONObject cd = v.optJSONObject("contentDetails");
                    if (cd != null) o.put("duration", parseIsoDuration(cd.optString("duration", "")));
                    JSONObject st = v.optJSONObject("statistics");
                    if (st != null) {
                        try { o.put("views", Long.parseLong(st.optString("viewCount", "0"))); } catch (Throwable ignored) { }
                    }
                }
            } catch (Throwable ignored) {
                // si falla videos.list, los videos quedan con duración 0
            }
        }
        JSONArray arr = new JSONArray();
        for (JSONObject o : byId.values()) arr.put(o);
        return arr;
    }

    private static JSONArray fetchSubscriptions(String at) throws Exception {
        JSONArray arr = new JSONArray();
        Set<String> seen = new HashSet<>();
        String page = "";
        int pages = 0;
        do {
            Map<String, String> q = params("part", "snippet", "mine", "true", "maxResults", "50", "order", "alphabetical");
            if (!page.isEmpty()) q.put("pageToken", page);
            JSONObject j = apiGet("subscriptions", q, at);
            JSONArray items = j.optJSONArray("items");
            for (int i = 0; items != null && i < items.length(); i++) {
                JSONObject sn = items.getJSONObject(i).optJSONObject("snippet");
                if (sn == null) continue;
                JSONObject rid = sn.optJSONObject("resourceId");
                String cid = rid != null ? rid.optString("channelId", "") : "";
                if (cid.isEmpty() || seen.contains(cid)) continue;
                String name = sn.optString("title", "");
                if (name.isEmpty()) name = sn.optString("channelTitle", "Canal");
                seen.add(cid);
                JSONObject s = new JSONObject();
                s.put("id", cid);
                s.put("name", name);
                s.put("url", "https://www.youtube.com/channel/" + cid);
                s.put("thumbnail", thumb(sn));
                arr.put(s);
            }
            page = j.optString("nextPageToken", "");
            pages++;
        } while (!page.isEmpty() && pages < 30);
        return arr;
    }

    private static JSONObject apiGet(String path, Map<String, String> params, String at) throws Exception {
        StringBuilder url = new StringBuilder(API).append(path);
        boolean first = true;
        for (Map.Entry<String, String> e : params.entrySet()) {
            url.append(first ? '?' : '&');
            url.append(enc(e.getKey())).append('=').append(enc(e.getValue()));
            first = false;
        }
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Authorization", "Bearer " + at);
        HttpResult r = http("GET", url.toString(), null, headers);
        JSONObject j = parse(r.body);
        if (r.code >= 400) {
            if (r.code == 401) {
                prefs().edit().remove("googleAccessToken").remove("googleAccessExp").apply();
                throw new Exception("La sesión de Google expiró. Vuelve a iniciar sesión.");
            }
            JSONObject err = j != null ? j.optJSONObject("error") : null;
            String reason = "";
            if (err != null) {
                JSONArray errs = err.optJSONArray("errors");
                if (errs != null && errs.length() > 0) reason = errs.getJSONObject(0).optString("reason", "");
            }
            String msg;
            if ("quotaExceeded".equals(reason)) msg = "Se agotó la cuota diaria de YouTube Data API. Inténtalo mañana.";
            else if ("youtubeSignupRequired".equals(reason)) msg = "La cuenta de Google no tiene canal de YouTube.";
            else if ("insufficientPermissions".equals(reason) || "forbidden".equals(reason)) msg = "La cuenta no dio permiso para leer YouTube.";
            else if (err != null) msg = err.optString("message", apiError(j, r.code));
            else msg = apiError(j, r.code);
            throw new Exception(msg + " (HTTP " + r.code + ")");
        }
        if (j == null) throw new Exception("Respuesta inválida de Google (HTTP " + r.code + ")");
        return j;
    }

    // -------------------- utilidades --------------------

    private static final class HttpResult {
        final int code;
        final String body;
        HttpResult(int code, String body) { this.code = code; this.body = body; }
    }

    private static HttpResult http(String method, String url, String body, Map<String, String> headers) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(20000);
        c.setReadTimeout(30000);
        c.setRequestMethod(method);
        c.setRequestProperty("Accept", "application/json");
        c.setRequestProperty("Accept-Encoding", "identity");
        c.setRequestProperty("User-Agent", "MatTube/0.5.11 (Android)");
        if (headers != null) {
            for (Map.Entry<String, String> e : headers.entrySet()) c.setRequestProperty(e.getKey(), e.getValue());
        }
        if (body != null) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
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
        c.disconnect();
        return new HttpResult(code, out);
    }

    private static JSONObject parse(String s) {
        try { return new JSONObject(s); } catch (Throwable t) { return null; }
    }

    private static String apiError(JSONObject j, int code) {
        if (j == null) return "HTTP " + code;
        String d = j.optString("error_description", "");
        if (!d.isEmpty()) return d;
        Object e = j.opt("error");
        if (e instanceof JSONObject) {
            JSONObject eo = (JSONObject) e;
            String m = eo.optString("message", "");
            if (!m.isEmpty()) return m;
            String s = eo.optString("status", "");
            if (!s.isEmpty()) return s;
        } else if (e instanceof String && !((String) e).isEmpty()) {
            return (String) e;
        }
        return "HTTP " + code;
    }

    private static String enc(String s) {
        try { return URLEncoder.encode(s == null ? "" : s, "UTF-8"); }
        catch (UnsupportedEncodingException e) { return s == null ? "" : s; }
    }

    private static String form(String... kv) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            if (sb.length() > 0) sb.append('&');
            sb.append(enc(kv[i])).append('=').append(enc(kv[i + 1]));
        }
        return sb.toString();
    }

    private static Map<String, String> params(String... kv) {
        Map<String, String> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) m.put(kv[i], kv[i + 1]);
        return m;
    }

    private static String join(List<String> xs, String sep) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < xs.size(); i++) {
            if (i > 0) sb.append(sep);
            sb.append(xs.get(i));
        }
        return sb.toString();
    }

    private static String thumb(JSONObject snippet) {
        if (snippet == null) return "";
        JSONObject th = snippet.optJSONObject("thumbnails");
        if (th == null) return "";
        for (String k : new String[]{"medium", "high", "default"}) {
            JSONObject t = th.optJSONObject(k);
            if (t != null) {
                String u = t.optString("url", "");
                if (!u.isEmpty()) return u;
            }
        }
        return "";
    }

    private static long parseIsoDuration(String d) {
        if (d == null || d.isEmpty()) return 0;
        Matcher m = Pattern.compile("PT(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?").matcher(d);
        if (!m.find()) return 0;
        long h = num(m.group(1)), mi = num(m.group(2)), s = num(m.group(3));
        return h * 3600 + mi * 60 + s;
    }

    private static long num(String s) {
        if (s == null || s.isEmpty()) return 0;
        try { return Long.parseLong(s); } catch (Throwable t) { return 0; }
    }
}
