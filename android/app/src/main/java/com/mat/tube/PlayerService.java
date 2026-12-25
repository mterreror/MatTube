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
import com.google.android.exoplayer2.audio.AudioAttributes;
import com.google.android.exoplayer2.source.DefaultMediaSourceFactory;
import com.google.android.exoplayer2.source.MediaSource;
import com.google.android.exoplayer2.source.MergingMediaSource;
import com.google.android.exoplayer2.source.ProgressiveMediaSource;
import com.google.android.exoplayer2.source.hls.HlsMediaSource;
import com.google.android.exoplayer2.upstream.DefaultBandwidthMeter;
import com.google.android.exoplayer2.upstream.DefaultHttpDataSource;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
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
    private DefaultBandwidthMeter bandwidthMeter;
    private volatile int autoCap = 0;      // tope de altura en modo Automática tras un corte (0 = sin tope extra)
    private int curHeight = 0;             // altura de la pista de video actual
    private long resumePosMs = -1;         // posición a retomar al recargar con menor calidad
    private boolean freshPrepared = false; // true desde prepare() hasta el primer READY (no cuenta como corte)
    private boolean suppressRebuffer = false; // true tras un seek o al reactivar el video (no es corte de red)
    private int downgradesForItem = 0;
    private int lastPlaybackState = Player.STATE_IDLE;
    private Surface videoSurface;
    private boolean surfaceDetached = false; // true solo cuando la Activity soltó la superficie (pantalla apagada / segundo plano)
    private boolean foreground = false;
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
                status = "playing";
                long d = player.getDuration();
                if (curDur <= 0 && d > 0 && d != C.TIME_UNSET) curDur = d;
            } else if (state == Player.STATE_BUFFERING) {
                // READY -> BUFFERING: se quedó sin datos a mitad de reproducción.
                // Si tarda más de 1,5 s y la calidad es Automática, baja de resolución y recarga.
                if (prev == Player.STATE_READY && !freshPrepared && !suppressRebuffer) scheduleAutoDowngrade();
            } else if (state == Player.STATE_ENDED) {
                onEnded();
            }
            updateMediaSession();
            updateNotification();
        }

        @Override public void onIsPlayingChanged(boolean isPlaying) {
            updateMediaSession();
            updateNotification();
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
            if (retryCount < 2 && index >= 0 && !"idle".equals(status)) {
                retryCount++;
                status = "loading";
                errorMsg = "";
                updateNotification();
                updateMediaSession();
                final int at = index;
                final int token = playToken;
                main.postDelayed(() -> {
                    if (token == playToken && index == at && !"idle".equals(status)) playIndexInternal(at);
                }, 1000);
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

    /** Crea un ExoPlayer con el búfer de MatTube (8 s para arrancar, 16 s tras corte, 45-90 s de cola). */
    private ExoPlayer newPlayer(DefaultBandwidthMeter bm) {
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(45000, 90000, 8000, 16000)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();
        ExoPlayer p = new ExoPlayer.Builder(this)
                .setLoadControl(loadControl)
                .setBandwidthMeter(bm)
                .build();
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
                String q = intent.getStringExtra(EXTRA_QUEUE);
                int idx = intent.getIntExtra(EXTRA_INDEX, 0);
                loadQueue(q, idx);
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
        resumePosMs = -1;
        downgradesForItem = 0;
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
                JSONObject src = chooseSources(info);
                main.post(() -> {
                    if (token != playToken) return;
                    try {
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
                src = chooseSources(new JSONObject(infoJson));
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
        resumePosMs = -1;
        downgradesForItem = 0;
        playToken++;
        int pst = Player.STATE_IDLE;
        try { pst = np.getPlaybackState(); } catch (Throwable ignored) { }
        lastPlaybackState = pst;
        freshPrepared = (pst != Player.STATE_READY);
        suppressRebuffer = false;
        status = (pst == Player.STATE_READY) ? "playing" : "loading";
        np.addListener(playerListener);
        try { if (videoSurface != null && !surfaceDetached) np.setVideoSurface(videoSurface); } catch (Throwable ignored) { }
        applyVideoTrack();
        np.setPlayWhenReady(true);
        goForeground();
        updateMediaSession();
        updateNotification();
        return true;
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
     * Altura para calidad Automática. No usa la velocidad del enlace WiFi (siempre alta),
     * sino la velocidad real medida por ExoPlayer en reproducciones anteriores:
     * sin medición: 720p en WiFi y 480p en datos; con ≥14 Mbps medidos sube a 1080p.
     */
    private int autoHeight() {
        int base = 480;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            Network n = cm != null ? cm.getActiveNetwork() : null;
            NetworkCapabilities nc = n != null ? cm.getNetworkCapabilities(n) : null;
            if (nc != null) {
                boolean wifi = nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                        || nc.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
                if (wifi) {
                    int measured = getSharedPreferences("mattube", MODE_PRIVATE).getInt("measuredKbps", 0);
                    if (measured >= 14000) base = 1080;
                    else if (measured >= 4000) base = 720;
                    else if (measured >= 1600) base = 480;
                    else if (measured > 0) base = 360;
                    else base = 720; // sin medición todavía: valor seguro (antes se elegía 1080p)
                    int link = nc.getLinkDownstreamBandwidthKbps();
                    if (link > 0 && link < 900) base = Math.min(base, 360);
                    else if (link > 0 && link < 1500) base = Math.min(base, 480);
                } else {
                    base = 480; // datos móviles
                }
            }
        } catch (Throwable ignored) { }
        if (autoCap > 0) base = Math.min(base, autoCap);
        return base;
    }

    /**
     * Si a mitad de reproducción se queda sin búfer (READY -> BUFFERING) más de 1,5 s en calidad
     * Automática, baja un escalón la resolución (1080->720->480->360), guarda el tope para el resto
     * de la sesión y recarga el video desde la misma posición. No aplica si el usuario fijó calidad.
     */
    private void scheduleAutoDowngrade() {
        if (prefMaxHeight(this) > 0 || curHeight <= 360 || downgradesForItem >= 2) return;
        final int token = playToken;
        final int at = index;
        main.postDelayed(() -> {
            try {
                if (token != playToken || at != index || player == null) return;
                if (player.getPlaybackState() != Player.STATE_BUFFERING || !player.getPlayWhenReady()) return;
                if (freshPrepared || suppressRebuffer) return;
                if (curHeight <= 360 || downgradesForItem >= 2) return;
                downgradesForItem++;
                int next = curHeight > 720 ? 720 : (curHeight > 480 ? 480 : 360);
                autoCap = autoCap > 0 ? Math.min(autoCap, next) : next;
                resumePosMs = Math.max(0, player.getCurrentPosition());
                status = "loading";
                errorMsg = "";
                updateNotification();
                updateMediaSession();
                playIndexInternal(index);
            } catch (Throwable ignored) { }
        }, 1500);
    }

    private int effectiveMaxHeight() {
        int v = prefMaxHeight(this);
        return v > 0 ? v : autoHeight();
    }

    /** Elige las fuentes: HLS para directos; si no, mejor avc1 <= calidad + mejor audio m4a. */
    private JSONObject chooseSources(JSONObject info) throws Exception {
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
        JSONObject chosenVideo = null;
        JSONObject muxed = null;
        if (videos != null) {
            for (int i = 0; i < videos.length(); i++) {
                JSONObject v = videos.getJSONObject(i);
                if (v.optBoolean("muxed", false)) {
                    if (chosenVideo == null && v.optInt("height", 0) <= maxH) muxed = v;
                    continue;
                }
                int h = v.optInt("height", 0);
                if (h <= maxH) {
                    chosenVideo = v; // ya vienen ordenados: avc1 primero, altura descendente
                    break;
                }
            }
            if (chosenVideo == null && !videos.isNull(0)) {
                // si todos superan maxH, tomar el más bajo disponible
                int best = Integer.MAX_VALUE;
                for (int i = 0; i < videos.length(); i++) {
                    JSONObject v = videos.getJSONObject(i);
                    if (v.optBoolean("muxed", false)) continue;
                    int h = v.optInt("height", 0);
                    if (h > 0 && h < best) { best = h; chosenVideo = v; }
                }
            }
        }
        JSONObject chosenAudio = null;
        if (audios != null && audios.length() > 0) chosenAudio = audios.getJSONObject(0);
        if (muxed != null && chosenVideo == null) {
            out.put("muxed", true);
            out.put("videoUrl", muxed.getString("url"));
            out.put("height", muxed.optInt("height", 0));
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
        if (chosenAudio != null) out.put("audioUrl", chosenAudio.getString("url"));
        return out;
    }

    /** Construye la fuente (HLS, muxed o video+audio) con el User-Agent de navegador y el medidor de velocidad. */
    private MediaSource buildSource(JSONObject src, DefaultBandwidthMeter bm) throws Exception {
        DefaultHttpDataSource.Factory dsf = new DefaultHttpDataSource.Factory()
                .setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36")
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(15000)
                .setReadTimeoutMs(20000)
                .setTransferListener(bm);
        if (src.optBoolean("hls", false)) {
            return new HlsMediaSource.Factory(dsf).createMediaSource(MediaItem.fromUri(src.getString("hlsUrl")));
        }
        if (src.optBoolean("muxed", false)) {
            return new ProgressiveMediaSource.Factory(dsf).createMediaSource(MediaItem.fromUri(src.getString("videoUrl")));
        }
        MediaSource vs = new ProgressiveMediaSource.Factory(dsf).createMediaSource(MediaItem.fromUri(src.getString("videoUrl")));
        String au = src.optString("audioUrl", "");
        if (!au.isEmpty()) {
            MediaSource as = new ProgressiveMediaSource.Factory(dsf).createMediaSource(MediaItem.fromUri(au));
            return new MergingMediaSource(vs, as);
        }
        return vs;
    }

    private void startWithSources(JSONObject src) throws Exception {
        curHeight = src.optInt("height", 0);
        MediaSource ms = buildSource(src, bandwidthMeter);
        freshPrepared = true;
        suppressRebuffer = false;
        player.setMediaSource(ms);
        player.prepare();
        if (resumePosMs > 0) {
            // Recarga tras bajar la calidad: retomar donde iba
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
            playIndex(index + 1);
        }
    }

    void prev() {
        if (player != null && player.getCurrentPosition() > 4000) { player.seekTo(0); return; }
        if (index - 1 >= 0) playIndex(index - 1);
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
