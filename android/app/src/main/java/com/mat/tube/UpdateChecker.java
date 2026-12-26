package com.mat.tube;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Consulta la ultima release publicada en GitHub para avisar de actualizaciones en la app. */
public final class UpdateChecker {
    private static final String API = "https://api.github.com/repos/mterreror/MatTube/releases/latest";
    private static final String LATEST_PAGE = "https://github.com/mterreror/MatTube/releases/latest";
    private static final String DIRECT_APK = "https://github.com/mterreror/MatTube/releases/latest/download/MatTube.apk";

    private UpdateChecker() { }

    public static String check() {
        String version = "";
        String downloadUrl = DIRECT_APK;
        String releaseUrl = LATEST_PAGE;

        try {
            HttpURLConnection c = (HttpURLConnection) new URL(API).openConnection();
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            c.setRequestMethod("GET");
            c.setRequestProperty("Accept", "application/vnd.github+json");
            c.setRequestProperty("Accept-Encoding", "identity");
            c.setRequestProperty("User-Agent", "MatTube-Android");
            int code = c.getResponseCode();
            String body = "";
            InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
            if (is != null) {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
                is.close();
                body = new String(bos.toByteArray(), StandardCharsets.UTF_8);
            }
            c.disconnect();
            if (code == 200 && !body.isEmpty()) {
                JSONObject j = new JSONObject(body);
                version = cleanVersion(j.optString("tag_name", ""));
                String html = j.optString("html_url", "");
                if (!html.isEmpty()) releaseUrl = html;
                JSONArray assets = j.optJSONArray("assets");
                if (assets != null) {
                    for (int i = 0; i < assets.length(); i++) {
                        JSONObject a = assets.optJSONObject(i);
                        if (a != null && "MatTube.apk".equals(a.optString("name", ""))) {
                            String u = a.optString("browser_download_url", "");
                            if (!u.isEmpty()) downloadUrl = u;
                            break;
                        }
                    }
                }
            }
        } catch (Throwable ignored) { }

        // Respaldo si la API de GitHub fallo o limito las peticiones: seguir la redireccion de /releases/latest
        if (version.isEmpty()) {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(LATEST_PAGE).openConnection();
                c.setInstanceFollowRedirects(true);
                c.setConnectTimeout(8000);
                c.setReadTimeout(8000);
                c.setRequestMethod("GET");
                c.setRequestProperty("Accept-Encoding", "identity");
                c.setRequestProperty("User-Agent", "MatTube-Android");
                c.getResponseCode();
                String finalUrl = c.getURL() != null ? c.getURL().toString() : "";
                c.disconnect();
                int idx = finalUrl.lastIndexOf("/tag/");
                if (idx >= 0) version = cleanVersion(finalUrl.substring(idx + 5));
            } catch (Throwable ignored) { }
        }

        try {
            JSONObject out = new JSONObject();
            if (!version.isEmpty()) out.put("version", version);
            out.put("downloadUrl", downloadUrl);
            out.put("releaseUrl", releaseUrl);
            return out.toString();
        } catch (Throwable t) {
            return "{}";
        }
    }

    private static String cleanVersion(String s) {
        if (s == null) return "";
        s = s.trim();
        if (s.startsWith("v") || s.startsWith("V")) s = s.substring(1);
        return s;
    }
}
