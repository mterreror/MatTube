package com.mat.tube;

import org.schabi.newpipe.extractor.downloader.Downloader;
import org.schabi.newpipe.extractor.downloader.Request;
import org.schabi.newpipe.extractor.downloader.Response;
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** Descargador HTTP para NewPipeExtractor (HttpURLConnection, sin dependencias extra). */
public class AndroidDownloader extends Downloader {
    @Override
    public Response execute(Request request) throws IOException, ReCaptchaException {
        String method = request.httpMethod();
        String url = request.url();
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(20000);
        c.setReadTimeout(30000);
        c.setRequestMethod(method);
        c.setRequestProperty("Accept-Encoding", "identity");
        if (request.headers() != null) {
            for (Map.Entry<String, List<String>> e : request.headers().entrySet()) {
                if (e.getKey() == null || e.getValue() == null) continue;
                if ("accept-encoding".equalsIgnoreCase(e.getKey())) continue;
                boolean first = true;
                for (String v : e.getValue()) {
                    if (first) c.setRequestProperty(e.getKey(), v);
                    else c.addRequestProperty(e.getKey(), v);
                    first = false;
                }
            }
        }
        // Cookies de la Cuenta de Google para leer playlists privadas / "Ver más tarde" como en escritorio
        try {
            String ytCookie = Google.youtubeCookieHeader();
            if (ytCookie != null && !ytCookie.isEmpty() && (url.contains("youtube.com") || url.contains("youtu.be"))) {
                String old = c.getRequestProperty("Cookie");
                c.setRequestProperty("Cookie", (old == null || old.isEmpty()) ? ytCookie : (old + "; " + ytCookie));
            }
        } catch (Throwable ignored) { }
        if (!"GET".equals(method) && !"HEAD".equals(method) && request.dataToSend() != null) {
            c.setDoOutput(true);
            try (OutputStream os = c.getOutputStream()) {
                os.write(request.dataToSend());
            }
        }
        int code = c.getResponseCode();
        String msg = c.getResponseMessage();
        Map<String, List<String>> headers = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
            if (e.getKey() != null) headers.put(e.getKey(), e.getValue());
        }
        InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
        String body = "";
        if (is != null) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
            is.close();
            body = bos.toString(StandardCharsets.UTF_8.name());
        }
        String latest = c.getURL() != null ? c.getURL().toString() : url;
        return new Response(code, msg, headers, body, latest);
    }
}
