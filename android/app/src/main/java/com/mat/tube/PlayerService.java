package com.mat.tube;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.view.Surface;

import com.google.android.exoplayer2.C;
import com.google.android.exoplayer2.DefaultLoadControl;
import com.google.android.exoplayer2.ExoPlayer;
import com.google.android.exoplayer2.MediaItem;
import com.google.android.exoplayer2.PlaybackException;
import com.google.android.exoplayer2.Player;
import com.google.android.exoplayer2.Timeline;
import com.google.android.exoplayer2.Tracks;
import com.google.android.exoplayer2.audio.AudioAttributes;
import com.google.android.exoplayer2.source.MediaPeriodId;
import com.google.android.exoplayer2.trackselection.TrackSelectionOverride;
import com.google.android.exoplayer2.source.DefaultMediaSourceFactory;
import com.google.android.exoplayer2.source.MediaSource;
import com.google.android.exoplayer2.source.MergingMediaSource;
import com.google.android.exoplayer2.source.ProgressiveMediaSource;
import com.google.android.exoplayer2.source.SingleSampleMediaSource;
import com.google.android.exoplayer2.source.hls.HlsMediaSource;
import com.google.android.exoplayer2.text.Cue;
import com.google.android.exoplayer2.text.CueGroup;
import com.google.android.exoplayer2.upstream.DefaultAllocator;
import com.google.android.exoplayer2.upstream.DefaultBandwidthMeter;
import com.google.android.exoplayer2.upstream.DefaultHttpDataSource;
import com.google.android.exoplayer2.upstream.DefaultLoadErrorHandlingPolicy;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Reproductor en segundo plano: ExoPlayer + servicio en primer plano + MediaSession.
 * Reproduce video-only + audio-only (MergingMediaSource) o HLS para directos.
 * Mantiene la reproducción con la pantalla apagada y fuera de la app.
 */
public class PlayerService extends Service {
    public static PlayerService instance;

    public static final String ACTION_PLAY = "com.mat.tube.action.PLAY";
    public static final String ACTION_TOGGLE = "com.mat.tube.action.TOGGLE";
    public static final String ACTION_NEXT = "com.mat.tube.action.NEXT";
    public static final String ACTION_PREV = "com.mat.tube.action.PREV";
    public static final String ACTION_STOP = "com.mat.tube.action.STOP";
    public static final String ACTION_SEEK = "com.mat.tube.action.SEEK";
    public static final String EXTRA_QUEUE = "queue";
    public static final String EXTRA_INDEX = "index";
    public static final String EXTRA_MS = "ms";
    private static final String CHANNEL_ID = "mattube_playback";
    private static final int NOTIF_ID = 42;

    private ExoPlayer player;
    private MediaSession mediaSession;
    private final List<JSONObject> queue = new ArrayList<>();
    private int index = -1;
    private String status = "idle"; // idle | loading | playing | error
    private String errorMsg = "";
    private String curTitle = "", curChannel = "", curThumb = "", curId = "", curUrl = "";
    private boolean curLive = false;
    private long curDur = 0;
    private int playToken = 0;
    private int retryCount = 0;
    private int sourceAttempt = 0;         // intento de fuente: 0 preferida, 1 siguiente calidad, 2/3 muxed de respaldo
    private DefaultBandwidthMeter bandwidthMeter;
    private int curHeight = 0;             // altura de la pista de video actual
    private long resumePosMs = -1;         // posición a retomar al recargar con menor calidad
    private boolean freshPrepared = false; // true desde prepare() hasta el primer READY (no cuenta como corte)
    private boolean suppressRebuffer = false; // true tras un seek o al reactivar el video (no es corte de red)
    private int downgradesForItem = 0;
    private int lastPlaybackState = Player.STATE_IDLE;
    private Surface videoSurface;
    private boolean surfaceDetached = false; // true solo cuando la Activity soltó la superficie (pantalla apagada / segundo plano)
    private boolean foreground = false;

    // Selección de audio (doblaje/original) y subtítulos del video actual
    private JSONObject currentInfo = null;
    private JSONArray audioTracks = new JSONArray();     // pistas de audio únicas: {id,label,original}
    private JSONArray subtitleTracks = new JSONArray();  // subtítulos únicos: {key,label,lang,auto,url,ext}
    private String selectedAudioTrackId = "";            // vacío = pista original por defecto
    private String selectedSubtitleKey = "";             // vacío = subtítulos desactivados
    private boolean applyingTracks = false;

    public interface CueListener { void onCues(String text); }
    private static volatile CueListener cueListener;
    private static volatile String lastCueText = "";

    public static void setCueListener(CueListener l) {
        cueListener = l;
        if (l != null) {
            try { l.onCues(lastCueText); } catch (Throwable ignored) { }
        }
    }

    private void dispatchCues(String text) {
        lastCueText = text == null ? "" : text;
        final CueListener l = cueListener;
        if (l != null) main.post(() -> { CueListener cur = cueListener; if (cur != null) cur.onCues(lastCueText); });
    }
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    // Precarga del siguiente video (cambio de pista sin pausa): un segundo ExoPlayer bufferea
    // el siguiente mientras termina el actual. Se empieza ~30 s antes del final.
    private static final long PRELOAD_LEAD_MS = 30000L;
    private ExoPlayer preloadPlayer = null;
    private DefaultBandwidthMeter preloadBandwidthMeter = null;
    private int preloadedIndex = -1;
    private int preloadToken = -1;
    private int preloadHeight = 0;
    private boolean preloading = false;
    private int preloadGen = 0;

    private final Runnable preloadTicker = new Runnable() {
        @Override public void run() {
            try { checkPreload(); } catch (Throwable ignored) { }
            main.postDelayed(this, 1000);
        }
    };

    /** Oyente del reproductor activo (se quita del viejo y se pone en el precargado al cambiar de pista). */
    private final Player.Listener playerListener = new Player.Listener() {
        @Override public void onPlaybackStateChanged(int state) {
            int prev = lastPlaybackState;
            lastPlaybackState = state;
            if (state == Player.STATE_READY) {
                freshPrepared = false;
                suppressRebuffer = false;
                if (player != null && player.isPlaying()) status = "playing";
                long d = player.getDuration();
                if (curDur <= 0 && d > 0 && d != C.TIME_UNSET) curDur = d;
            } else if (state == Player.STATE_BUFFERING) {
                // Sin cambio automático de resolución: se mantiene la calidad elegida (por defecto 720p)
                // para no recargar el video ni hacer pausas a mitad de la reproducción.
            } else if (state == Player.STATE_ENDED) {
                onEnded();
            }
            updateMediaSession();
            updateNotification();
        }

        @Override public void onIsPlayingChanged(boolean isPlaying) {
            if (isPlaying && !"error".equals(status) && !"idle".equals(status)) status = "playing";
            updateMediaSession();
            updateNotification();
        }

        @Override public void onTracksChanged(Tracks tracks) {
            if (!applyingTracks) applyTrackSelection();
        }

        @Override public void onCues(CueGroup cueGroup) {
            StringBuilder sb = new StringBuilder();
            if (cueGroup != null) {
                for (Cue cue : cueGroup.cues) {
                    if (cue != null && cue.text != null && cue.text.length() > 0) {
                        if (sb.length() > 0) sb.append('\n');
                        sb.append(cue.text);
                    }
                }
            }
            dispatchCues(sb.toString());
        }

        @Override public void onPlayerError(PlaybackException error) {
            if (error != null && error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) {
                try {
                    player.seekToDefaultPosition();
                    player.prepare();
                    return;
                } catch (Throwable ignored) { }
            }
            // Reintento automático: muchas veces el primer enlace de YouTube responde 403/HTTP
            // y al volver a resolver el video (URLs frescas) sí reproduce.
            if (retryCount < 3 && index >= 0 && !"idle".equals(status)) {
                retryCount++;
                sourceAttempt = retryCount;
                status = "loading";
                errorMsg = "";
                updateNotification();
                updateMediaSession();
                final int at = index;
                final int token = playToken;
                main.postDelayed(() -> {
                    if (token == playToken && index == at && !"idle".equals(status)) playIndexInternal(at);
                }, 800L * retryCount);
                return;
            }
            status = "error";
            String name = error != null ? error.getErrorCodeName() : "ERROR";
            if (name.contains("BAD_HTTP_STATUS") || name.startsWith("ERROR_CODE_IO")) {
                errorMsg = "No se pudo reproducir (error de red o HTTP del servidor de video). Prueba de nuevo o cambia la calidad en Ajustes.";
            } else {
                errorMsg = "No se pudo reproducir (" + name + "). Prueba de nuevo.";
            }
            updateNotification();
            updateMediaSession();
        }
    };

    /** Muestrea cada 10 s la velocidad real de descarga que mide ExoPlayer (no la del enlace WiFi). */
    private final Runnable bwSampler = new Runnable() {
        @Override public void run() {
            try {
                if (player != null && player.isPlaying() && player.getCurrentPosition() > 15000 && bandwidthMeter != null) {
                    long est = bandwidthMeter.getBitrateEstimate();
                    if (est > 0 && est < 200000000L) {
                        getSharedPreferences("mattube", MODE_PRIVATE).edit()
                                .putInt("measuredKbps", (int) (est / 1000)).apply();
                    }
                }
            } catch (Throwable ignored) { }
            main.postDelayed(this, 10000);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        createChannel();
        bandwidthMeter = new DefaultBandwidthMeter.Builder(this).build();
        player = newPlayer(bandwidthMeter);
        player.addListener(playerListener);
        main.postDelayed(bwSampler, 12000);
        main.postDelayed(preloadTicker, 1000);

        mediaSession = new MediaSession(this, "MatTube");
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { if (player.getPlaybackState() == Player.STATE_IDLE && index >= 0) playIndex(index); else player.play(); }
            @Override public void onPause() { player.pause(); }
            @Override public void onSkipToNext() { next(); }
            @Override public void onSkipToPrevious() { prev(); }
            @Override public void onStop() { stopPlayback(); }
            @Override public void onSeekTo(long pos) { player.seekTo(pos); }
        });
        mediaSession.setActive(true);
    }

    /**
     * Carga inicial estable (8 s antes de empezar) pero cambio de pista rapido: durante unos
     * segundos tras cambiar de audio usa un umbral pequeno (1,2 s) para reanudar casi al instante.
     */
    private static final class MatTubeLoadControl extends DefaultLoadControl {
        private static final long PLAYBACK_US = 15_000_000L;
        private static final long REBUFFER_US = 8_000_000L;
        private static final long FAST_SWITCH_US = 1_200_000L;
        private volatile boolean fastAfterSwitch = false;

        MatTubeLoadControl() {
            super(new DefaultAllocator(true, C.DEFAULT_BUFFER_SEGMENT_SIZE),
                    47000, 90000, 15000, 8000,
                    C.LENGTH_UNSET, true, 0, false);
        }

        void setFastAfterSwitch(boolean fast) {
            fastAfterSwitch = fast;
        }

        @Override
        public boolean shouldStartPlayback(Timeline timeline, MediaPeriodId mediaPeriodId,
                                           long bufferedDurationUs, float playbackSpeed,
                                           boolean rebuffering, long targetLiveOffsetUs) {
            long min = fastAfterSwitch
                    ? FAST_SWITCH_US
                    : (rebuffering ? REBUFFER_US : PLAYBACK_US);
            if (targetLiveOffsetUs != C.TIME_UNSET) {
                min = Math.min(targetLiveOffsetUs / 2, min);
            }
            return min <= 0 || bufferedDurationUs >= min;
        }
    }

    private final Map<ExoPlayer, MatTubeLoadControl> loadControls = new java.util.WeakHashMap<>();

    /** Crea un ExoPlayer con el búfer de MatTube (15 s para arrancar, 8 s tras corte, cola amplia). */
    private ExoPlayer newPlayer(DefaultBandwidthMeter bm) {
        MatTubeLoadControl loadControl = new MatTubeLoadControl();
        ExoPlayer p = new ExoPlayer.Builder(this)
                .setLoadControl(loadControl)
                .setBandwidthMeter(bm)
                .build();
        loadControls.put(p, loadControl);
        AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build();
        p.setAudioAttributes(attrs, true);
        p.setHandleAudioBecomingNoisy(true);
        return p;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String act = intent != null ? intent.getAction() : null;
        try {
            if (ACTION_PLAY.equals(act)) {
                boolean switchingFromActive = player != null && !"idle".equals(status) && index >= 0;
                String q = intent.getStringExtra(EXTRA_QUEUE);
                int idx = intent.getIntExtra(EXTRA_INDEX, 0);
                loadQueue(q, idx);
                if (switchingFromActive) markFastTrackSwitch();
                playIndex(idx);
            } else if (ACTION_TOGGLE.equals(act)) {
                toggle();
            } else if (ACTION_NEXT.equals(act)) {
                next();
            } else if (ACTION_PREV.equals(act)) {
                prev();
            } else if (ACTION_SEEK.equals(act)) {
                seekTo(intent.getLongExtra(EXTRA_MS, 0));
            } else if (ACTION_STOP.equals(act)) {
                stopPlayback();
            }
        } catch (Throwable t) {
            status = "error";
            errorMsg = "Error: " + t.getMessage();
            updateNotification();
        }
        return START_NOT_STICKY;
    }

    // -------------------- cola / reproducción --------------------

    private void loadQueue(String json, int idx) throws Exception {
        JSONArray arr = new JSONArray(json);
        queue.clear();
        for (int i = 0; i < arr.length(); i++) queue.add(arr.getJSONObject(i));
        index = Math.max(0, Math.min(idx, queue.size() - 1));
    }

    private void playIndex(int i) {
        retryCount = 0;
        sourceAttempt = 0;
        resumePosMs = -1;
        downgradesForItem = 0;
        selectedAudioTrackId = "";
        selectedSubtitleKey = "";
        playIndexInternal(i);
    }

    private void playIndexInternal(int i) {
        if (i < 0 || i >= queue.size()) return;
        cancelPreload();
        index = i;
        JSONObject it = queue.get(i);
        curId = it.optString("id");
        curTitle = it.optString("title");
        curChannel = it.optString("channel");
        curThumb = it.optString("thumbnail");
        curUrl = it.optString("url");
        curLive = it.optBoolean("live", false);
        curDur = it.optLong("duration", 0) * 1000L;
        status = "loading";
        errorMsg = "";
        final int token = ++playToken;
        goForeground();
        updateNotification();
        updateMediaSession();
        final String url = curUrl;
        executor.execute(() -> {
            try {
                String infoJson = Api.handle("video", new JSONObject().put("url", url).toString());
                JSONObject info = new JSONObject(infoJson);
                JSONObject src = chooseSources(info, sourceAttempt);
                main.post(() -> {
                    if (token != playToken) return;
                    try {
                        setTrackInfo(info);
                        startWithSources(src);
                    } catch (Throwable t) {
                        status = "error";
                        errorMsg = "Error preparando el reproductor: " + t.getMessage();
                        updateNotification();
                    }
                });
            } catch (Throwable t) {
                main.post(() -> {
                    if (token != playToken) return;
                    status = "error";
                    String m = t.getMessage();
                    errorMsg = "No se pudo obtener el video" + (m != null && !m.isEmpty() ? ": " + m : ".");
                    updateNotification();
                });
            }
        });
    }

    // -------------------- precarga del siguiente video (cambio de pista sin pausa) --------------------

    private void checkPreload() {
        if (player == null || index < 0 || queue.isEmpty()) return;
        if (!isAutoplayEnabled(this)) {
            if (preloadPlayer != null || preloading) cancelPreload();
            return;
        }
        if (curLive) return;
        if (player.getPlaybackState() != Player.STATE_READY || !player.getPlayWhenReady()) return;
        if (player.getCurrentPosition() < 15000) return; // no precargar en los primeros segundos
        long dur = player.getDuration();
        if (dur <= 0 || dur == C.TIME_UNSET) return;
        long rem = dur - player.getCurrentPosition();
        if (rem > PRELOAD_LEAD_MS || rem < 0) return;
        int nextIdx = (index + 1 < queue.size()) ? index + 1 : 0;
        if (preloadedIndex == nextIdx && preloadToken == playToken) return; // ya preparado o intentado
        startPreload(nextIdx);
    }

    private void startPreload(final int nextIdx) {
        final int myGen = ++preloadGen;
        final int token = playToken;
        preloading = true;
        preloadedIndex = nextIdx;
        preloadToken = token;
        final String url = queue.get(nextIdx).optString("url");
        executor.execute(() -> {
            JSONObject src = null;
            try {
                String infoJson = Api.handle("video", new JSONObject().put("url", url).toString());
                src = chooseSources(new JSONObject(infoJson), 0);
            } catch (Throwable ignored) { }
            final JSONObject fsrc = src;
            main.post(() -> {
                if (myGen != preloadGen || token != playToken) return;
                preloading = false;
                if (fsrc == null || !isAutoplayEnabled(PlayerService.this)) return;
                try {
                    DefaultBandwidthMeter pbm = new DefaultBandwidthMeter.Builder(PlayerService.this).build();
                    MediaSource ms = buildSource(fsrc, pbm);
                    ExoPlayer pp = newPlayer(pbm);
                    pp.setMediaSource(ms);
                    pp.setPlayWhenReady(false);
                    pp.prepare(); // bufferea el siguiente mientras termina el actual
                    preloadPlayer = pp;
                    preloadBandwidthMeter = pbm;
                    preloadHeight = fsrc.optInt("height", 0);
                } catch (Throwable ignored) { }
            });
        });
    }

    private void cancelPreload() {
        preloadGen++;
        preloading = false;
        preloadedIndex = -1;
        preloadToken = -1;
        preloadHeight = 0;
        preloadBandwidthMeter = null;
        final ExoPlayer pp = preloadPlayer;
        preloadPlayer = null;
        if (pp != null) {
            try { pp.setPlayWhenReady(false); pp.stop(); pp.release(); } catch (Throwable ignored) { }
        }
    }

    /** Si el siguiente ya está precargado, lo convierte en el reproductor activo al instante. */
    private boolean promotePreloaded(int idx) {
        final ExoPlayer np = preloadPlayer;
        if (np == null || preloadedIndex != idx || preloadToken != playToken) return false;
        try {
            if (np.getPlayerError() != null || np.getPlaybackState() == Player.STATE_IDLE) {
                cancelPreload();
                return false;
            }
        } catch (Throwable t) {
            cancelPreload();
            return false;
        }
        DefaultBandwidthMeter nbm = preloadBandwidthMeter;
        int nh = preloadHeight;
        preloadPlayer = null;
        preloadBandwidthMeter = null;
        preloadedIndex = -1;
        preloadToken = -1;
        preloadHeight = 0;
        preloading = false;
        preloadGen++;

        final ExoPlayer old = player;
        if (old != null) {
            // Soltar el reproductor anterior (estamos dentro de su callback: se libera después)
            try { old.removeListener(playerListener); old.setPlayWhenReady(false); old.stop(); } catch (Throwable ignored) { }
            main.post(() -> { try { old.release(); } catch (Throwable ignored) { } });
        }
        player = np;
        if (nbm != null) bandwidthMeter = nbm;
        index = idx;
        JSONObject it = queue.get(idx);
        curId = it.optString("id");
        curTitle = it.optString("title");
        curChannel = it.optString("channel");
        curThumb = it.optString("thumbnail");
        curUrl = it.optString("url");
        curLive = it.optBoolean("live", false);
        curDur = it.optLong("duration", 0) * 1000L;
        curHeight = nh;
        errorMsg = "";
        retryCount = 0;
        sourceAttempt = 0;
        resumePosMs = -1;
        downgradesForItem = 0;
        selectedAudioTrackId = "";
        selectedSubtitleKey = "";
        currentInfo = null;
        audioTracks = new JSONArray();
        subtitleTracks = new JSONArray();
        dispatchCues("");
        playToken++;
        int pst = Player.STATE_IDLE;
        try { pst = np.getPlaybackState(); } catch (Throwable ignored) { }
        lastPlaybackState = pst;
        freshPrepared = (pst != Player.STATE_READY);
        suppressRebuffer = false;
        status = "loading";
        np.addListener(playerListener);
        try { if (videoSurface != null && !surfaceDetached) np.setVideoSurface(videoSurface); } catch (Throwable ignored) { }
        applyVideoTrack();
        np.setPlayWhenReady(true);
        if (pst == Player.STATE_READY && np.isPlaying()) status = "playing";
        goForeground();
        updateMediaSession();
        updateNotification();
        return true;
    }

    // -------------------- pistas de audio y subtítulos --------------------

    private static String audioTrackKey(JSONObject a) {
        String id = a.optString("trackId", "");
        if (!id.isEmpty()) return id;
        return a.optString("lang", "") + "|" + a.optString("trackType", "");
    }

    private static String subtitleKey(JSONObject s) {
        return s.optString("lang", "") + "|" + (s.optBoolean("auto", false) ? "auto" : "manual")
                + "|" + s.optString("ext", "");
    }

    private List<JSONObject> collectAudioTracks(JSONArray auds) {
        java.util.LinkedHashMap<String, JSONObject> map = new java.util.LinkedHashMap<>();
        java.util.LinkedHashMap<String, Integer> scores = new java.util.LinkedHashMap<>();
        if (auds != null) {
            for (int i = 0; i < auds.length(); i++) {
                JSONObject a = auds.optJSONObject(i);
                if (a == null) continue;
                String id = audioTrackKey(a);
                String label = a.optString("langName", "");
                if (label.isEmpty()) label = a.optString("trackName", "");
                if (label.isEmpty()) label = a.optString("lang", "");
                if (label.isEmpty()) label = "Audio";
                String lang = a.optString("lang", "");
                if (!lang.isEmpty() && !label.contains(lang)) label += " (" + lang + ")";
                boolean orig = a.optBoolean("original", false);
                int score = (isM4aJson(a) ? 100000000 : 0) + Math.max(0, a.optInt("bitrate", 0));
                if (!map.containsKey(id)) {
                    try {
                        JSONObject t = new JSONObject();
                        t.put("id", id);
                        t.put("label", label);
                        t.put("original", orig);
                        t.put("url", a.optString("url", ""));
                        map.put(id, t);
                        scores.put(id, score);
                    } catch (Throwable ignored) { }
                } else if (score > scores.get(id)) {
                    JSONObject t = map.get(id);
                    try {
                        t.put("url", a.optString("url", ""));
                        if (orig) t.put("original", true);
                    } catch (Throwable ignored) { }
                    scores.put(id, score);
                }
            }
        }
        List<JSONObject> list = new ArrayList<>(map.values());
        if (list.size() == 1) {
            JSONObject t = list.get(0);
            if (t.optBoolean("original", false)) {
                try { t.put("label", t.optString("label", "Audio") + " \u00b7 Original"); } catch (Throwable ignored) { }
            }
        } else {
            for (JSONObject t : list) {
                try { t.put("label", t.optString("label", "Audio") + (t.optBoolean("original", false) ? " \u00b7 Original" : " \u00b7 Doblaje")); } catch (Throwable ignored) { }
            }
        }
        Collections.sort(list, (x, y) -> Boolean.compare(y.optBoolean("original", false), x.optBoolean("original", false)));
        return list;
    }

    private List<JSONObject> collectSubtitleTracks(JSONArray subs) {
        Set<String> seen = new LinkedHashSet<>();
        List<JSONObject> list = new ArrayList<>();
        if (subs != null) {
            for (int i = 0; i < subs.length(); i++) {
                JSONObject s = subs.optJSONObject(i);
                if (s == null) continue;
                String key = subtitleKey(s);
                if (!seen.add(key)) continue;
                boolean auto = s.optBoolean("auto", false);
                String name = s.optString("name", "");
                if (name.isEmpty()) name = s.optString("lang", "");
                try {
                    JSONObject t = new JSONObject();
                    t.put("key", key);
                    t.put("label", name + (auto ? " (autom\u00e1tico)" : ""));
                    t.put("lang", s.optString("lang", ""));
                    t.put("auto", auto);
                    t.put("url", s.optString("url", ""));
                    t.put("ext", s.optString("ext", ""));
                    list.add(t);
                } catch (Throwable ignored) { }
            }
        }
        Collections.sort(list, (x, y) -> Boolean.compare(x.optBoolean("auto", false), y.optBoolean("auto", false)));
        return list;
    }

    private void setTrackInfo(JSONObject info) {
        currentInfo = info;
        JSONArray outAudio = new JSONArray();
        for (JSONObject t : collectAudioTracks(info.optJSONArray("audio"))) {
            try {
                JSONObject o = new JSONObject();
                o.put("id", t.optString("id", ""));
                o.put("label", t.optString("label", "Audio"));
                o.put("original", t.optBoolean("original", false));
                outAudio.put(o);
            } catch (Throwable ignored) { }
        }
        audioTracks = outAudio;
        JSONArray outSubs = new JSONArray();
        for (JSONObject t : collectSubtitleTracks(info.optJSONArray("subtitles"))) outSubs.put(t);
        subtitleTracks = outSubs;
        if (!selectedAudioTrackId.isEmpty()) {
            boolean found = false;
            for (int i = 0; i < audioTracks.length(); i++) {
                JSONObject t = audioTracks.optJSONObject(i);
                if (t != null && selectedAudioTrackId.equals(t.optString("id", ""))) { found = true; break; }
            }
            if (!found) selectedAudioTrackId = "";
        }
        if (!selectedSubtitleKey.isEmpty()) {
            boolean found = false;
            for (int i = 0; i < subtitleTracks.length(); i++) {
                JSONObject t = subtitleTracks.optJSONObject(i);
                if (t != null && selectedSubtitleKey.equals(t.optString("key", ""))) { found = true; break; }
            }
            if (!found) selectedSubtitleKey = "";
        }
    }

    public JSONArray getAudioTracks() { return audioTracks; }
    public String getSelectedAudioTrackId() { return selectedAudioTrackId; }
    public JSONArray getSubtitles() { return subtitleTracks; }
    public String getSelectedSubtitleKey() { return selectedSubtitleKey; }

    public String getEffectiveAudioTrackId() {
        if (!selectedAudioTrackId.isEmpty()) return selectedAudioTrackId;
        for (int i = 0; i < audioTracks.length(); i++) {
            JSONObject t = audioTracks.optJSONObject(i);
            if (t != null && t.optBoolean("original", false)) return t.optString("id", "");
        }
        if (audioTracks.length() > 0) {
            JSONObject t = audioTracks.optJSONObject(0);
            if (t != null) return t.optString("id", "");
        }
        return "";
    }

    private void markFastTrackSwitch() {
        final MatTubeLoadControl lc = loadControls.get(player);
        if (lc == null) return;
        lc.setFastAfterSwitch(true);
        main.postDelayed(() -> {
            MatTubeLoadControl cur = loadControls.get(player);
            if (cur != null) cur.setFastAfterSwitch(false);
        }, 4000);
    }

    public void setAudioTrack(String id) {
        String next = id == null ? "" : id;
        if (!next.equals(selectedAudioTrackId)) markFastTrackSwitch();
        selectedAudioTrackId = next;
        applyTrackSelection();
    }

    public void setSubtitle(String key) {
        selectedSubtitleKey = key == null ? "" : key;
        dispatchCues("");
        applyTrackSelection();
    }

    /** Cambia audio/subtitulo sin recargar: selecciona otro grupo de pistas ya cargado en ExoPlayer. */
    private void applyTrackSelection() {
        if (player == null || applyingTracks) return;
        try {
            Tracks tracks = player.getCurrentTracks();
            if (tracks == null) return;
            List<Tracks.Group> audioGroups = new ArrayList<>();
            List<Tracks.Group> textGroups = new ArrayList<>();
            for (Tracks.Group g : tracks.getGroups()) {
                if (g.getType() == C.TRACK_TYPE_AUDIO) audioGroups.add(g);
                else if (g.getType() == C.TRACK_TYPE_TEXT) textGroups.add(g);
            }
            if (audioGroups.isEmpty() && textGroups.isEmpty()) return;
            com.google.android.exoplayer2.trackselection.TrackSelectionParameters.Builder b = player.getTrackSelectionParameters().buildUpon();
            boolean change = false;
            if (!audioGroups.isEmpty()) {
                String wanted = getEffectiveAudioTrackId();
                int idx = 0;
                boolean found = false;
                for (int i = 0; i < audioTracks.length(); i++) {
                    JSONObject t = audioTracks.optJSONObject(i);
                    if (t != null && wanted.equals(t.optString("id", ""))) { idx = i; found = true; break; }
                }
                if (!found) idx = 0;
                if (idx >= audioGroups.size()) idx = 0;
                Tracks.Group g = audioGroups.get(idx);
                if (!g.isSelected()) {
                    b.clearOverridesOfType(C.TRACK_TYPE_AUDIO);
                    b.setOverrideForType(new TrackSelectionOverride(g.getMediaTrackGroup(), 0));
                    change = true;
                }
            }
            if (selectedSubtitleKey.isEmpty()) {
                boolean anySelected = false;
                for (Tracks.Group g : textGroups) if (g.isSelected()) { anySelected = true; break; }
                if (anySelected) {
                    b.clearOverridesOfType(C.TRACK_TYPE_TEXT);
                    b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true);
                    change = true;
                }
            } else {
                int idx = -1;
                for (int i = 0; i < subtitleTracks.length(); i++) {
                    JSONObject t = subtitleTracks.optJSONObject(i);
                    if (t != null && selectedSubtitleKey.equals(t.optString("key", ""))) { idx = i; break; }
                }
                if (idx >= 0 && idx < textGroups.size()) {
                    Tracks.Group g = textGroups.get(idx);
                    if (!g.isSelected()) {
                        b.clearOverridesOfType(C.TRACK_TYPE_TEXT);
                        b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false);
                        b.setOverrideForType(new TrackSelectionOverride(g.getMediaTrackGroup(), 0));
                        change = true;
                    }
                } else {
                    boolean anySelected = false;
                    for (Tracks.Group g : textGroups) if (g.isSelected()) { anySelected = true; break; }
                    if (anySelected) {
                        b.clearOverridesOfType(C.TRACK_TYPE_TEXT);
                        b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true);
                        change = true;
                    }
                }
            }
            if (change) {
                applyingTracks = true;
                try { player.setTrackSelectionParameters(b.build()); } finally { applyingTracks = false; }
            }
        } catch (Throwable ignored) { }
    }

    /** 0 (o ausente) = Automática. */
    private static int prefMaxHeight(Context ctx) {
        return ctx.getSharedPreferences("mattube", MODE_PRIVATE).getInt("maxHeight", 0);
    }

    /** Reproducción automática: al terminar pasa al siguiente y, al final de la cola, vuelve a empezar. */
    static boolean isAutoplayEnabled(Context ctx) {
        return ctx.getSharedPreferences("mattube", MODE_PRIVATE).getBoolean("autoplay", true);
    }

    static void setAutoplayEnabled(Context ctx, boolean on) {
        ctx.getSharedPreferences("mattube", MODE_PRIVATE).edit().putBoolean("autoplay", on).apply();
    }

    /**
     * Calidad por defecto: 720p estable. No cambia de resolución durante la reproducción para
     * evitar recargas y pausas al inicio. El usuario puede fijar otra en Ajustes.
     */
    private int autoHeight() {
        return 720;
    }

    private int effectiveMaxHeight() {
        int v = prefMaxHeight(this);
        return v > 0 ? v : autoHeight();
    }

    private static boolean isM4aJson(JSONObject a) {
        String mime = a.optString("mime", "");
        String codec = a.optString("codec", "").toLowerCase();
        return mime.contains("audio/mp4") || codec.startsWith("mp4a");
    }

    /**
     * Elige el video (calidad preferida, o menor calidad / muxed como respaldo) e incluye todas
     * las pistas de audio y subtitulos en la misma fuente para cambiar de pista sin recargar.
     */
    private JSONObject chooseSources(JSONObject info, int attempt) throws Exception {
        JSONObject out = new JSONObject();
        String hls = info.optString("hls", "");
        if (info.optBoolean("live", false) && !hls.isEmpty()) {
            out.put("hls", true);
            out.put("hlsUrl", hls);
            return out;
        }
        int maxH = effectiveMaxHeight();
        JSONArray videos = info.optJSONArray("video");
        JSONArray audios = info.optJSONArray("audio");
        List<JSONObject> adaptive = new ArrayList<>();
        List<JSONObject> muxedAll = new ArrayList<>();
        if (videos != null) {
            for (int i = 0; i < videos.length(); i++) {
                JSONObject v = videos.getJSONObject(i);
                if (v.optBoolean("muxed", false)) muxedAll.add(v);
                else adaptive.add(v);
            }
        }
        List<JSONObject> fit = new ArrayList<>();
        for (JSONObject v : adaptive) {
            if (v.optInt("height", 0) <= maxH) fit.add(v);
        }
        if (fit.isEmpty()) {
            JSONObject lowest = null;
            for (JSONObject v : adaptive) {
                int h = v.optInt("height", 0);
                if (h > 0 && (lowest == null || h < lowest.optInt("height", 0))) lowest = v;
            }
            if (lowest != null) fit.add(lowest);
        }
        Collections.sort(muxedAll, (a, b) -> Integer.compare(b.optInt("height", 0), a.optInt("height", 0)));
        List<JSONObject> muxedFit = new ArrayList<>();
        for (JSONObject v : muxedAll) {
            if (v.optInt("height", 0) <= maxH) muxedFit.add(v);
        }
        JSONObject chosenVideo = null;
        JSONObject chosenMuxed = null;
        if (attempt <= 0) {
            if (!fit.isEmpty()) chosenVideo = fit.get(0);
            else if (!muxedFit.isEmpty()) chosenMuxed = muxedFit.get(0);
        } else if (attempt == 1) {
            if (fit.size() > 1) chosenVideo = fit.get(1);
            else if (!muxedFit.isEmpty()) chosenMuxed = muxedFit.get(0);
            else if (!fit.isEmpty()) chosenVideo = fit.get(0);
        } else if (attempt == 2) {
            if (!muxedFit.isEmpty()) chosenMuxed = muxedFit.get(0);
            else if (!fit.isEmpty()) chosenVideo = fit.get(fit.size() - 1);
        } else {
            if (!muxedAll.isEmpty()) chosenMuxed = muxedAll.get(muxedAll.size() - 1);
            else if (!fit.isEmpty()) chosenVideo = fit.get(fit.size() - 1);
        }
        if (chosenVideo == null && chosenMuxed == null) {
            if (!muxedAll.isEmpty()) chosenMuxed = muxedAll.get(0);
            else if (!fit.isEmpty()) chosenVideo = fit.get(0);
        }

        JSONArray subsJson = new JSONArray();
        for (JSONObject sub : collectSubtitleTracks(info.optJSONArray("subtitles"))) subsJson.put(sub);
        out.put("subtitleList", subsJson);

        if (chosenMuxed != null && chosenVideo == null) {
            out.put("muxed", true);
            out.put("videoUrl", chosenMuxed.getString("url"));
            out.put("height", chosenMuxed.optInt("height", 0));
            out.put("audioList", new JSONArray());
            return out;
        }
        if (chosenVideo == null) {
            if (!hls.isEmpty()) {
                out.put("hls", true);
                out.put("hlsUrl", hls);
                return out;
            }
            throw new Exception("El video no tiene formatos disponibles.");
        }
        out.put("videoUrl", chosenVideo.getString("url"));
        out.put("height", chosenVideo.optInt("height", 0));
        JSONArray audioJson = new JSONArray();
        for (JSONObject a : collectAudioTracks(audios)) audioJson.put(a);
        out.put("audioList", audioJson);
        return out;
    }

    private MediaSource buildSubtitleSource(JSONObject subtitle, DefaultHttpDataSource.Factory dsf) {
        if (subtitle == null) return null;
        String su = subtitle.optString("url", "");
        if (su.isEmpty()) return null;
        String ext = subtitle.optString("ext", "").toLowerCase();
        String mime;
        if (ext.equals("vtt")) mime = "text/vtt";
        else if (ext.equals("srt")) mime = "application/x-subrip";
        else if (ext.equals("ssa") || ext.equals("ass")) mime = "text/x-ssa";
        else mime = "application/ttml+xml";
        MediaItem.SubtitleConfiguration sc = new MediaItem.SubtitleConfiguration.Builder(android.net.Uri.parse(su))
                .setMimeType(mime)
                .setLanguage(subtitle.optString("lang", ""))
                .setLabel(subtitle.optString("label", ""))
                .setSelectionFlags(0)
                .setId(subtitle.optString("key", "mat-tube-sub"))
                .build();
        return new SingleSampleMediaSource.Factory(dsf).createMediaSource(sc, C.TIME_UNSET);
    }

    private ProgressiveMediaSource.Factory progressiveFactory(DefaultHttpDataSource.Factory dsf) {
        return new ProgressiveMediaSource.Factory(dsf)
                .setLoadErrorHandlingPolicy(new DefaultLoadErrorHandlingPolicy(8));
    }

    /** Construye la fuente con video + todas las pistas de audio + todos los subtitulos. */
    private MediaSource buildSource(JSONObject src, DefaultBandwidthMeter bm) throws Exception {
        DefaultHttpDataSource.Factory dsf = new DefaultHttpDataSource.Factory()
                .setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36")
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(15000)
                .setReadTimeoutMs(20000)
                .setTransferListener(bm);
        List<MediaSource> parts = new ArrayList<>();
        if (src.optBoolean("hls", false)) {
            parts.add(new HlsMediaSource.Factory(dsf)
                    .setLoadErrorHandlingPolicy(new DefaultLoadErrorHandlingPolicy(8))
                    .createMediaSource(MediaItem.fromUri(src.getString("hlsUrl"))));
        } else if (src.optBoolean("muxed", false)) {
            parts.add(progressiveFactory(dsf).createMediaSource(MediaItem.fromUri(src.getString("videoUrl"))));
        } else {
            parts.add(progressiveFactory(dsf).createMediaSource(MediaItem.fromUri(src.getString("videoUrl"))));
            JSONArray audioList = src.optJSONArray("audioList");
            if (audioList != null) {
                for (int i = 0; i < audioList.length(); i++) {
                    JSONObject a = audioList.optJSONObject(i);
                    if (a == null) continue;
                    String au = a.optString("url", "");
                    if (!au.isEmpty()) {
                        parts.add(progressiveFactory(dsf).createMediaSource(MediaItem.fromUri(au)));
                    }
                }
            }
        }
        JSONArray subList = src.optJSONArray("subtitleList");
        if (subList != null) {
            for (int i = 0; i < subList.length(); i++) {
                MediaSource sub = buildSubtitleSource(subList.optJSONObject(i), dsf);
                if (sub != null) parts.add(sub);
            }
        }
        if (parts.size() == 1) return parts.get(0);
        return new MergingMediaSource(parts.toArray(new MediaSource[0]));
    }

    private void startWithSources(JSONObject src) throws Exception {
        curHeight = src.optInt("height", 0);
        MediaSource ms = buildSource(src, bandwidthMeter);
        freshPrepared = true;
        suppressRebuffer = false;
        dispatchCues("");
        player.setMediaSource(ms);
        player.prepare();
        if (resumePosMs > 0) {
            // Recarga tras reintento de red: retomar donde iba
            player.seekTo(resumePosMs);
        }
        resumePosMs = -1;
        applyVideoTrack();
        player.setPlayWhenReady(true);
        // El estado pasa a "playing" cuando ExoPlayer avisa STATE_READY (tras llenar el búfer inicial).
        updateMediaSession();
        updateNotification();
    }

    private void applyVideoTrack() {
        if (player == null) return;
        try {
            // Solo se desactiva el video cuando la Activity soltó la superficie (pantalla apagada /
            // segundo plano). Al inicio NO se desactiva aunque el Surface aún no esté listo, para no
            // tener que reactivar la pista de video (y volver a buffear) a los pocos segundos.
            player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, surfaceDetached)
                    .build());
        } catch (Throwable ignored) { }
    }

    public void setSurface(Surface surface) {
        boolean wasDetached = surfaceDetached;
        surfaceDetached = (surface == null);
        videoSurface = surface;
        if (player != null) {
            try { player.setVideoSurface(surface); } catch (Throwable ignored) { }
            // Al volver de pantalla apagada, reactivar el video provoca un buffering que no es un
            // corte de red: que no dispare la bajada automática de calidad.
            if (surface != null && wasDetached) suppressRebuffer = true;
            applyVideoTrack();
        }
    }

    void toggle() {
        if (player == null || index < 0) return;
        if (player.isPlaying()) {
            player.pause();
        } else if (player.getPlaybackState() == Player.STATE_IDLE || "error".equals(status)) {
            // tras un error o al volver a pulsar Play, re-resolver con URLs frescas
            playIndex(index);
        } else {
            if (player.getPlaybackState() == Player.STATE_ENDED) player.seekTo(0);
            player.play();
        }
        updateNotification();
        updateMediaSession();
    }

    void next() {
        if (index + 1 < queue.size()) {
            if (promotePreloaded(index + 1)) return; // el siguiente ya estaba precargado: cambio instantáneo
            markFastTrackSwitch();
            playIndex(index + 1);
        }
    }

    void prev() {
        if (player != null && player.getCurrentPosition() > 4000) { player.seekTo(0); return; }
        if (index - 1 >= 0) {
            markFastTrackSwitch();
            playIndex(index - 1);
        }
    }

    void seekTo(long ms) {
        if (player != null && index >= 0) {
            suppressRebuffer = true; // el buffering tras un seek no es un corte de red
            player.seekTo(Math.max(0, ms));
        }
    }

    void seekBy(long deltaMs) {
        if (player == null || index < 0 || curLive) return;
        long dur = player.getDuration();
        long target = player.getCurrentPosition() + deltaMs;
        if (target < 0) target = 0;
        if (dur > 0 && dur != C.TIME_UNSET && target > dur - 1000) target = dur - 1000;
        suppressRebuffer = true;
        player.seekTo(Math.max(0, target));
    }

    long getLastDuration() {
        return curDur;
    }

    /**
     * Llamado cuando el video termina solo.
     * Con Reproducción automática activada: pasa al siguiente de la cola y, si era el último,
     * vuelve a empezar por el primero (repite la pista/lista y continúa).
     * Desactivada: se detiene al terminar el video actual.
     */
    private void onEnded() {
        if (isAutoplayEnabled(this) && !queue.isEmpty() && index >= 0) {
            int nextIdx = (index + 1 < queue.size()) ? index + 1 : 0;
            if (promotePreloaded(nextIdx)) return; // siguiente ya precargado: arranca sin pausa
            playIndex(nextIdx);
            return;
        }
        cancelPreload();
        status = "idle";
        if (player != null) { try { player.stop(); } catch (Throwable ignored) { } }
        leaveForegroundAndStop();
    }

    void stopPlayback() {
        playToken++;
        cancelPreload();
        if (player != null) { try { player.stop(); } catch (Throwable ignored) { } }
        status = "idle";
        errorMsg = "";
        index = -1;
        queue.clear();
        leaveForegroundAndStop();
    }

    private void leaveForegroundAndStop() {
        updateMediaSession();
        try {
            if (foreground) {
                if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
                else stopForeground(true);
                foreground = false;
            }
        } catch (Throwable ignored) { }
        try { stopSelf(); } catch (Throwable ignored) { }
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Al cerrar la app desde recientes, si está sonando seguimos en segundo plano (servicio en primer plano).
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        playToken++;
        main.removeCallbacks(bwSampler);
        main.removeCallbacks(preloadTicker);
        cancelPreload();
        try { if (player != null) { player.removeListener(playerListener); player.release(); } } catch (Throwable ignored) { }
        try { if (mediaSession != null) { mediaSession.setActive(false); mediaSession.release(); } } catch (Throwable ignored) { }
        executor.shutdownNow();
        if (instance == this) instance = null;
        super.onDestroy();
    }

    // -------------------- estado para la interfaz --------------------

    public String getStateJson() {
        JSONObject o = new JSONObject();
        try {
            o.put("status", instance == null ? "idle" : status);
            o.put("error", nz(errorMsg));
            o.put("id", nz(curId));
            o.put("title", nz(curTitle));
            o.put("channel", nz(curChannel));
            o.put("thumbnail", nz(curThumb));
            o.put("index", index);
            o.put("total", queue.size());
            o.put("hasNext", index >= 0 && index + 1 < queue.size());
            o.put("hasPrev", index > 0);
            o.put("live", curLive);
            o.put("autoplay", isAutoplayEnabled(this));
            long pos = 0, dur = curDur;
            boolean playing = false, paused = false, buffering = false;
            if (player != null && index >= 0) {
                int pst = player.getPlaybackState();
                playing = player.isPlaying();
                buffering = (pst == Player.STATE_BUFFERING);
                paused = !playing && !buffering && pst != Player.STATE_IDLE && pst != Player.STATE_ENDED
                        && !"idle".equals(status) && !"loading".equals(status) && !"error".equals(status);
                pos = player.getCurrentPosition();
                long d = player.getDuration();
                if (d > 0 && d != C.TIME_UNSET) dur = d;
            } else {
                paused = false;
            }
            if (pos < 0) pos = 0;
            o.put("position", pos);
            o.put("duration", dur);
            o.put("playing", playing);
            o.put("paused", paused);
            o.put("buffering", buffering);
            JSONArray q = new JSONArray();
            for (JSONObject it : queue) {
                JSONObject x = new JSONObject();
                x.put("id", it.optString("id"));
                x.put("title", it.optString("title"));
                q.put(x);
            }
            o.put("queue", q);
        } catch (Throwable ignored) { }
        return o.toString();
    }

    private static String nz(String s) { return s == null ? "" : s; }

    // -------------------- notificación / MediaSession --------------------

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Reproducción", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
    }

    private int piFlags() {
        int f = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) f |= PendingIntent.FLAG_IMMUTABLE;
        return f;
    }

    private PendingIntent servicePi(String action) {
        Intent i = new Intent(this, PlayerService.class).setAction(action);
        return PendingIntent.getService(this, action.hashCode(), i, piFlags());
    }

    private PendingIntent openPlayerPi() {
        Intent i = new Intent(this, PlayerActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, 1, i, piFlags());
    }

    private PendingIntent openMainPi() {
        Intent i = new Intent(this, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, 2, i, piFlags());
    }

    @SuppressWarnings("deprecation")
    private Notification buildNotification() {
        boolean isPlaying = player != null && player.isPlaying();
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) b = new Notification.Builder(this, CHANNEL_ID);
        else b = new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_notif)
                .setContentTitle(curTitle.isEmpty() ? "MatTube" : curTitle)
                .setContentText("loading".equals(status) ? "Cargando…" : (curChannel.isEmpty() ? "MatTube" : curChannel))
                .setContentIntent(openPlayerPi())
                .setDeleteIntent(servicePi(ACTION_STOP))
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setOngoing("playing".equals(status) || "loading".equals(status))
                .setVisibility(Notification.VISIBILITY_PUBLIC);
        if (Build.VERSION.SDK_INT >= 21) b.setColor(Color.parseColor("#FF5D4D"));
        Icon prevIcon = Icon.createWithResource(this, android.R.drawable.ic_media_previous);
        Icon nextIcon = Icon.createWithResource(this, android.R.drawable.ic_media_next);
        Icon ppIcon = Icon.createWithResource(this, isPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play);
        Notification.Action prevA = new Notification.Action.Builder(prevIcon, "Anterior", servicePi(ACTION_PREV)).build();
        Notification.Action ppA = new Notification.Action.Builder(ppIcon, isPlaying ? "Pausar" : "Reproducir", servicePi(ACTION_TOGGLE)).build();
        Notification.Action nextA = new Notification.Action.Builder(nextIcon, "Siguiente", servicePi(ACTION_NEXT)).build();
        b.addAction(prevA).addAction(ppA).addAction(nextA);
        if (Build.VERSION.SDK_INT >= 21) {
            b.setStyle(new Notification.MediaStyle()
                    .setMediaSession(mediaSession.getSessionToken())
                    .setShowActionsInCompactView(0, 1, 2));
        }
        return b.build();
    }

    private void goForeground() {
        try {
            Notification n = buildNotification();
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIF_ID, n);
            }
            foreground = true;
        } catch (Throwable t) {
            // si falla (p. ej. sin permiso de notificaciones en Android 13), seguimos sin notificación
        }
    }

    private void updateNotification() {
        try {
            if (!foreground) return;
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            nm.notify(NOTIF_ID, buildNotification());
        } catch (Throwable ignored) { }
    }

    private void updateMediaSession() {
        try {
            if (mediaSession == null) return;
            boolean isPlaying = player != null && player.isPlaying();
            long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
                    | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                    | PlaybackState.ACTION_STOP | PlaybackState.ACTION_SEEK_TO;
            int st = isPlaying ? PlaybackState.STATE_PLAYING : ("loading".equals(status) ? PlaybackState.STATE_BUFFERING : PlaybackState.STATE_PAUSED);
            long pos = player != null ? player.getCurrentPosition() : 0;
            PlaybackState.Builder pb = new PlaybackState.Builder().setActions(actions).setState(st, Math.max(0, pos), isPlaying ? 1f : 0f);
            mediaSession.setPlaybackState(pb.build());
            MediaMetadata.Builder md = new MediaMetadata.Builder()
                    .putString(MediaMetadata.METADATA_KEY_TITLE, curTitle)
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, curChannel)
                    .putLong(MediaMetadata.METADATA_KEY_DURATION, curDur);
            mediaSession.setMetadata(md.build());
        } catch (Throwable ignored) { }
    }
}
