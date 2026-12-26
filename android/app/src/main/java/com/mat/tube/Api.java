package com.mat.tube;

import org.json.JSONArray;
import org.json.JSONObject;
import org.schabi.newpipe.extractor.InfoItem;
import org.schabi.newpipe.extractor.ListExtractor;
import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.Page;
import org.schabi.newpipe.extractor.StreamingService;
import org.schabi.newpipe.extractor.Image;
import org.schabi.newpipe.extractor.channel.ChannelExtractor;
import org.schabi.newpipe.extractor.channel.ChannelInfoItem;
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabExtractor;
import org.schabi.newpipe.extractor.linkhandler.ListLinkHandler;
import org.schabi.newpipe.extractor.localization.Localization;
import org.schabi.newpipe.extractor.playlist.PlaylistExtractor;
import org.schabi.newpipe.extractor.playlist.PlaylistInfoItem;
import org.schabi.newpipe.extractor.search.SearchExtractor;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.AudioTrackType;
import org.schabi.newpipe.extractor.stream.Description;
import org.schabi.newpipe.extractor.stream.StreamInfo;
import org.schabi.newpipe.extractor.stream.StreamInfoItem;
import org.schabi.newpipe.extractor.stream.SubtitlesStream;
import org.schabi.newpipe.extractor.stream.StreamType;
import org.schabi.newpipe.extractor.stream.VideoStream;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Puente entre la interfaz WebView y NewPipeExtractor (búsqueda, videos, canales y playlists).
 * Los métodos devuelven JSON en texto.
 */
public final class Api {
    private static boolean inited = false;
    private static StreamingService svc;
    private static int pageSeq = 0;

    private static final class Paged {
        final ListExtractor ex;
        Page page;
        Paged(ListExtractor ex, Page p) { this.ex = ex; this.page = p; }
    }

    private static final Map<String, Paged> PAGED = Collections.synchronizedMap(
            new LinkedHashMap<String, Paged>(16, 0.75f, true) {
                @Override protected boolean removeEldestEntry(Map.Entry<String, Paged> eldest) { return size() > 40; }
            });

    private Api() {}

    public static synchronized void init() throws Exception {
        if (inited) return;
        NewPipe.init(new AndroidDownloader(), new Localization("es", "US"));
        svc = NewPipe.getService(0);
        inited = true;
    }

    private static String nz(String s) { return s == null ? "" : s; }

    private static String msg(Throwable t) {
        String m = t.getMessage();
        return (m == null || m.trim().isEmpty()) ? t.getClass().getSimpleName() : m.trim();
    }

    // -------------------- utilidades --------------------

    private static String bestThumb(List<Image> imgs) {
        if (imgs == null || imgs.isEmpty()) return "";
        Image best = imgs.get(0);
        for (Image im : imgs) {
            if (im.getWidth() >= 320 && im.getWidth() <= 720) return im.getUrl();
            if (im.getWidth() > best.getWidth()) best = im;
        }
        return best.getUrl();
    }

    private static String videoId(String url) {
        if (url == null) return "";
        Matcher m = Pattern.compile("[?&]v=([\\w-]{11})").matcher(url);
        if (m.find()) return m.group(1);
        m = Pattern.compile("youtu\\.be/([\\w-]{11})").matcher(url);
        if (m.find()) return m.group(1);
        m = Pattern.compile("/(?:shorts|live|embed)/([\\w-]{11})").matcher(url);
        if (m.find()) return m.group(1);
        return "";
    }

    private static String channelId(String url) {
        if (url == null) return "";
        Matcher m = Pattern.compile("/channel/(UC[\\w-]{20,})").matcher(url);
        return m.find() ? m.group(1) : "";
    }

    private static String playlistId(String url) {
        if (url == null) return "";
        Matcher m = Pattern.compile("[?&]list=([\\w-]{10,})").matcher(url);
        return m.find() ? m.group(1) : "";
    }

    private static JSONObject itemJson(InfoItem it) throws Exception {
        JSONObject o = new JSONObject();
        o.put("url", nz(it.getUrl()));
        o.put("title", nz(it.getName()));
        o.put("thumbnail", bestThumb(it.getThumbnails()));
        if (it instanceof StreamInfoItem) {
            StreamInfoItem s = (StreamInfoItem) it;
            o.put("type", "video");
            o.put("id", videoId(s.getUrl()));
            o.put("uploader", nz(s.getUploaderName()));
            o.put("channelUrl", nz(s.getUploaderUrl()));
            long d = s.getDuration();
            o.put("duration", d < 0 ? 0 : d);
            o.put("views", Math.max(0, s.getViewCount()));
            StreamType st = s.getStreamType();
            o.put("live", st == StreamType.LIVE_STREAM || st == StreamType.AUDIO_LIVE_STREAM);
        } else if (it instanceof ChannelInfoItem) {
            ChannelInfoItem c = (ChannelInfoItem) it;
            o.put("type", "channel");
            o.put("id", channelId(c.getUrl()));
            o.put("subs", Math.max(0, c.getSubscriberCount()));
            o.put("videos", Math.max(0, c.getStreamCount()));
        } else if (it instanceof PlaylistInfoItem) {
            PlaylistInfoItem p = (PlaylistInfoItem) it;
            o.put("type", "playlist");
            o.put("id", playlistId(p.getUrl()));
            o.put("uploader", nz(p.getUploaderName()));
            o.put("count", Math.max(0, p.getStreamCount()));
        } else {
            o.put("type", "other");
        }
        return o;
    }

    private static JSONObject pageJson(ListExtractor ex, ListExtractor.InfoItemsPage pg) throws Exception {
        JSONArray arr = new JSONArray();
        for (Object o : pg.getItems()) {
            if (o instanceof InfoItem) {
                JSONObject j = itemJson((InfoItem) o);
                if (!"other".equals(j.optString("type"))) arr.put(j);
            }
        }
        JSONObject out = new JSONObject();
        out.put("items", arr);
        if (pg.hasNextPage() && pg.getNextPage() != null) {
            String key = "pg" + (++pageSeq);
            PAGED.put(key, new Paged(ex, pg.getNextPage()));
            out.put("next", key);
        } else {
            out.put("next", "");
        }
        return out;
    }

    // -------------------- métodos --------------------

    public static String handle(String method, String argsJson) throws Exception {
        JSONObject a = (argsJson == null || argsJson.trim().isEmpty()) ? new JSONObject() : new JSONObject(argsJson);
        // Aviso de nueva version (consulta GitHub): no necesita inicializar NewPipeExtractor
        if ("updateCheck".equals(method)) return UpdateChecker.check();
        // Cuenta de Google (OAuth + YouTube Data API): no necesita inicializar NewPipeExtractor
        if (method != null && method.startsWith("google")) return Google.handle(method, a);
        init();
        switch (method) {
            case "search": return search(a.optString("q"), a.optString("page", ""));
            case "next": return next(a.optString("key"));
            case "video": return video(a.optString("url"));
            case "playlist": return playlist(a.optString("url"), a.optString("page", ""));
            case "channel": return channel(a.optString("url"), a.optString("page", ""));
            case "resolve": return resolve(a.optString("url"));
            default: throw new IllegalArgumentException("Método desconocido: " + method);
        }
    }

    private static String search(String q, String pageKey) throws Exception {
        if (pageKey != null && !pageKey.isEmpty()) return next(pageKey);
        SearchExtractor ex = svc.getSearchExtractor(q);
        ex.fetchPage();
        return pageJson(ex, ex.getInitialPage()).toString();
    }

    private static String next(String key) throws Exception {
        Paged p = PAGED.remove(key);
        if (p == null) throw new Exception("La página expiró. Vuelve a cargar.");
        ListExtractor.InfoItemsPage pg = p.ex.getPage(p.page);
        return pageJson(p.ex, pg).toString();
    }

    private static boolean isAvc(VideoStream v) {
        return v.getCodec() != null && v.getCodec().toLowerCase().startsWith("avc1");
    }

    private static boolean isM4a(AudioStream a) {
        String codec = a.getCodec() == null ? "" : a.getCodec().toLowerCase();
        String mime = a.getItagItem() != null ? a.getItagItem().getMediaFormat().getMimeType() : "";
        return codec.startsWith("mp4a") || mime.contains("audio/mp4");
    }

    private static String video(String url) throws Exception {
        StreamInfo info = StreamInfo.getInfo(url);
        JSONObject o = new JSONObject();
        o.put("id", videoId(url));
        o.put("title", nz(info.getName()));
        o.put("uploader", nz(info.getUploaderName()));
        o.put("uploaderUrl", nz(info.getUploaderUrl()));
        o.put("channelId", channelId(info.getUploaderUrl()));
        o.put("duration", Math.max(0, info.getDuration()));
        o.put("views", Math.max(0, info.getViewCount()));
        o.put("likes", Math.max(0, info.getLikeCount()));
        Description d = info.getDescription();
        o.put("description", d != null ? nz(d.content()) : "");
        String thumb = bestThumb(info.getThumbnails());
        if (thumb.isEmpty()) thumb = "https://i.ytimg.com/vi/" + videoId(url) + "/hqdefault.jpg";
        o.put("thumbnail", thumb);
        StreamType st = info.getStreamType();
        boolean live = st == StreamType.LIVE_STREAM || st == StreamType.AUDIO_LIVE_STREAM;
        o.put("live", live);

        JSONArray vids = new JSONArray();
        List<VideoStream> vo = new ArrayList<>(info.getVideoOnlyStreams());
        Collections.sort(vo, (a, b) -> {
            boolean aa = isAvc(a), bb = isAvc(b);
            if (aa != bb) return aa ? -1 : 1;
            return Integer.compare(b.getHeight(), a.getHeight());
        });
        for (VideoStream v : vo) {
            JSONObject j = new JSONObject();
            j.put("url", v.getContent());
            j.put("mime", v.getItagItem() != null ? v.getItagItem().getMediaFormat().getMimeType() : "video/mp4");
            j.put("codec", nz(v.getCodec()));
            j.put("height", v.getHeight());
            j.put("fps", v.getFps());
            j.put("itag", v.getItag());
            vids.put(j);
        }
        for (VideoStream v : info.getVideoStreams()) {
            if (v.isVideoOnly()) continue;
            JSONObject j = new JSONObject();
            j.put("url", v.getContent());
            j.put("mime", v.getItagItem() != null ? v.getItagItem().getMediaFormat().getMimeType() : "video/mp4");
            j.put("codec", nz(v.getCodec()));
            j.put("height", v.getHeight());
            j.put("fps", v.getFps());
            j.put("itag", v.getItag());
            j.put("muxed", true);
            vids.put(j);
        }
        o.put("video", vids);

        JSONArray auds = new JSONArray();
        List<AudioStream> as = new ArrayList<>(info.getAudioStreams());
        Collections.sort(as, (a, b) -> {
            boolean am = isM4a(a), bm = isM4a(b);
            if (am != bm) return am ? -1 : 1;
            return Integer.compare(b.getAverageBitrate(), a.getAverageBitrate());
        });
        for (AudioStream a : as) {
            JSONObject j = new JSONObject();
            j.put("url", a.getContent());
            j.put("mime", a.getItagItem() != null ? a.getItagItem().getMediaFormat().getMimeType() : "audio/mp4");
            j.put("codec", nz(a.getCodec()));
            j.put("bitrate", a.getAverageBitrate());
            j.put("itag", a.getItag());
            String trackId = nz(a.getAudioTrackId());
            String trackName = nz(a.getAudioTrackName());
            Locale loc = a.getAudioLocale();
            String lang = loc != null ? loc.toLanguageTag() : "";
            String langName = "";
            if (loc != null) {
                try {
                    langName = loc.getDisplayLanguage(new Locale("es"));
                    if (!langName.isEmpty()) langName = Character.toUpperCase(langName.charAt(0)) + langName.substring(1);
                } catch (Throwable ignored) { }
            }
            AudioTrackType tt = a.getAudioTrackType();
            boolean original = tt == AudioTrackType.ORIGINAL;
            j.put("trackId", trackId);
            j.put("trackName", trackName);
            j.put("lang", lang);
            j.put("langName", langName);
            j.put("original", original);
            j.put("trackType", tt != null ? tt.name() : "");
            auds.put(j);
        }
        o.put("audio", auds);

        JSONArray subs = new JSONArray();
        List<SubtitlesStream> sl = info.getSubtitles();
        if (sl != null) {
            for (SubtitlesStream sub : sl) {
                if (sub == null || nz(sub.getContent()).isEmpty()) continue;
                JSONObject j = new JSONObject();
                j.put("url", sub.getContent());
                j.put("lang", nz(sub.getLanguageTag()));
                String name = nz(sub.getDisplayLanguageName());
                if (name.isEmpty()) name = nz(sub.getLocale() != null ? sub.getLocale().getDisplayLanguage() : sub.getName());
                j.put("name", name);
                j.put("auto", sub.isAutoGenerated());
                j.put("ext", nz(sub.getExtension()));
                subs.put(j);
            }
        }
        o.put("subtitles", subs);
        o.put("hls", nz(info.getHlsUrl()));

        JSONArray rel = new JSONArray();
        List<InfoItem> ri = info.getRelatedItems();
        if (ri != null) {
            for (InfoItem it : ri) {
                if (it instanceof StreamInfoItem) rel.put(itemJson(it));
            }
        }
        o.put("related", rel);
        return o.toString();
    }

    private static String playlist(String url, String pageKey) throws Exception {
        if (pageKey != null && !pageKey.isEmpty()) return next(pageKey);
        PlaylistExtractor pe = svc.getPlaylistExtractor(url);
        pe.fetchPage();
        JSONObject pg = pageJson(pe, pe.getInitialPage());
        JSONObject out = new JSONObject();
        out.put("id", playlistId(url));
        out.put("name", nz(pe.getName()));
        out.put("uploader", nz(pe.getUploaderName()));
        out.put("count", Math.max(0, pe.getStreamCount()));
        out.put("thumbnail", bestThumb(pe.getThumbnails()));
        out.put("items", pg.getJSONArray("items"));
        out.put("next", pg.getString("next"));
        return out.toString();
    }

    private static String channel(String url, String pageKey) throws Exception {
        if (pageKey != null && !pageKey.isEmpty()) return next(pageKey);
        ChannelExtractor ce = svc.getChannelExtractor(url);
        ce.fetchPage();
        // En la API nueva el contenido del canal vive en "tabs" (Videos, Shorts, Playlists…)
        ChannelTabExtractor te = null;
        List<ListLinkHandler> tabs = ce.getTabs();
        if (tabs != null && !tabs.isEmpty()) {
            ListLinkHandler chosen = tabs.get(0);
            for (ListLinkHandler t : tabs) {
                String tu = t.getUrl() == null ? "" : t.getUrl();
                if (tu.contains("/videos")) { chosen = t; break; }
            }
            te = svc.getChannelTabExtractor(chosen);
            te.fetchPage();
        }
        JSONObject pg = te != null ? pageJson(te, te.getInitialPage()) : new JSONObject().put("items", new JSONArray()).put("next", "");
        JSONObject out = new JSONObject();
        out.put("id", channelId(ce.getUrl()));
        out.put("name", nz(ce.getName()));
        out.put("url", nz(ce.getUrl()));
        out.put("avatar", bestThumb(ce.getAvatars()));
        out.put("description", nz(ce.getDescription()));
        out.put("subs", Math.max(0, ce.getSubscriberCount()));
        out.put("items", pg.getJSONArray("items"));
        out.put("next", pg.getString("next"));
        return out.toString();
    }

    private static String resolve(String input) throws Exception {
        String u = input == null ? "" : input.trim();
        if (u.isEmpty()) throw new Exception("Pega un enlace de YouTube.");
        if (!u.startsWith("http")) {
            if (u.startsWith("@")) u = "https://www.youtube.com/" + u;
            else if (u.matches("[\\w-]{11}")) u = "https://www.youtube.com/watch?v=" + u;
            else u = "https://" + u;
        }
        String type = "unknown";
        String out = u;
        if (u.contains("youtu.be/") || u.contains("/watch") || u.contains("/shorts/") || u.contains("/live/") || u.contains("/embed/")) {
            String id = videoId(u);
            if (!id.isEmpty()) { type = "video"; out = "https://www.youtube.com/watch?v=" + id; }
        } else if (u.contains("/playlist")) {
            String id = playlistId(u);
            if (!id.isEmpty()) { type = "playlist"; out = "https://www.youtube.com/playlist?list=" + id; }
        } else if (u.contains("/channel/") || u.contains("/@") || u.contains("/c/") || u.contains("/user/")) {
            type = "channel";
            int q = u.indexOf('?');
            if (q > 0) u = u.substring(0, q);
            out = u;
        }
        if ("unknown".equals(type)) {
            try {
                StreamingService.LinkType lt = svc.getLinkTypeByUrl(u);
                if (lt == StreamingService.LinkType.STREAM) type = "video";
                else if (lt == StreamingService.LinkType.PLAYLIST) type = "playlist";
                else if (lt == StreamingService.LinkType.CHANNEL) type = "channel";
            } catch (Throwable ignored) { }
        }
        JSONObject o = new JSONObject();
        o.put("type", type);
        o.put("url", out);
        return o.toString();
    }
}
