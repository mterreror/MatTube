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
    private Surface videoSurface;
    private boolean foreground = false;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        createChannel();
        // Buffer amplio: 30 s mínimo, hasta 2 min; arranca con 3 s cargados y espera 5 s tras un corte.
        // Con video+audio separados esto evita las pausas al inicio y los micro-cortes.
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(30000, 120000, 3000, 5000)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();
        player = new ExoPlayer.Builder(this).setLoadControl(loadControl).build();
        AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build();
        player.setAudioAttributes(attrs, true);
        player.setHandleAudioBecomingNoisy(true);
        player.addListener(new Player.Listener() {
            @Override public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_READY) {
                    status = "playing";
                    long d = player.getDuration();
                    if (curDur <= 0 && d > 0 && d != C.TIME_UNSET) curDur = d;
                    updateNotification();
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
        });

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
        playIndexInternal(i);
    }

    private void playIndexInternal(int i) {
        if (i < 0 || i >= queue.size()) return;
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

    /** 0 (o ausente) = Automática: elige la altura según la conexión actual. */
    private static int prefMaxHeight(Context ctx) {
        return ctx.getSharedPreferences("mattube", MODE_PRIVATE).getInt("maxHeight", 0);
    }

    private int autoHeight() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                Network n = cm.getActiveNetwork();
                if (n != null) {
                    NetworkCapabilities nc = cm.getNetworkCapabilities(n);
                    if (nc != null) {
                        int kbps = nc.getLinkDownstreamBandwidthKbps();
                        boolean wifi = nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || nc.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
                        if (kbps > 0) {
                            if (kbps >= 5000) return 1080;
                            if (kbps >= 2500) return 720;
                            if (kbps >= 1100) return 480;
                            return 360;
                        }
                        return wifi ? 1080 : 720;
                    }
                }
            }
        } catch (Throwable ignored) { }
        return 720;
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

    private void startWithSources(JSONObject src) throws Exception {
        // User-Agent de navegador (los servidores de video de YouTube a veces rechazan el de ExoPlayer)
        DefaultHttpDataSource.Factory dsf = new DefaultHttpDataSource.Factory()
                .setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36")
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(15000)
                .setReadTimeoutMs(15000);
        MediaSource ms;
        if (src.optBoolean("hls", false)) {
            ms = new HlsMediaSource.Factory(dsf).createMediaSource(MediaItem.fromUri(src.getString("hlsUrl")));
        } else if (src.optBoolean("muxed", false)) {
            ms = new ProgressiveMediaSource.Factory(dsf).createMediaSource(MediaItem.fromUri(src.getString("videoUrl")));
        } else {
            MediaSource vs = new ProgressiveMediaSource.Factory(dsf).createMediaSource(MediaItem.fromUri(src.getString("videoUrl")));
            String au = src.optString("audioUrl", "");
            if (!au.isEmpty()) {
                MediaSource as = new ProgressiveMediaSource.Factory(dsf).createMediaSource(MediaItem.fromUri(au));
                ms = new MergingMediaSource(vs, as);
            } else {
                ms = vs;
            }
        }
        player.setMediaSource(ms);
        player.prepare();
        applyVideoTrack();
        player.setPlayWhenReady(true);
        if ("loading".equals(status)) status = "playing";
        updateMediaSession();
        updateNotification();
    }

    private void applyVideoTrack() {
        if (player == null) return;
        try {
            boolean audioOnly = (videoSurface == null);
            player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, audioOnly)
                    .build());
        } catch (Throwable ignored) { }
    }

    public void setSurface(Surface surface) {
        videoSurface = surface;
        if (player != null) {
            try { player.setVideoSurface(surface); } catch (Throwable ignored) { }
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
        if (index + 1 < queue.size()) playIndex(index + 1);
    }

    void prev() {
        if (player != null && player.getCurrentPosition() > 4000) { player.seekTo(0); return; }
        if (index - 1 >= 0) playIndex(index - 1);
    }

    void seekTo(long ms) {
        if (player != null && index >= 0) player.seekTo(Math.max(0, ms));
    }

    void seekBy(long deltaMs) {
        if (player == null || index < 0 || curLive) return;
        long dur = player.getDuration();
        long target = player.getCurrentPosition() + deltaMs;
        if (target < 0) target = 0;
        if (dur > 0 && dur != C.TIME_UNSET && target > dur - 1000) target = dur - 1000;
        player.seekTo(Math.max(0, target));
    }

    long getLastDuration() {
        return curDur;
    }

    /** Llamado cuando el video termina solo: pasa al siguiente de la cola. */
    private void onEnded() {
        if (index + 1 < queue.size()) {
            playIndex(index + 1);
        } else {
            status = "idle";
            if (player != null) { try { player.stop(); } catch (Throwable ignored) { } }
            leaveForegroundAndStop();
        }
    }

    void stopPlayback() {
        playToken++;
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
        try { if (player != null) player.release(); } catch (Throwable ignored) { }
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
            long pos = 0, dur = curDur;
            boolean playing = false, paused = false;
            if (player != null && index >= 0) {
                playing = player.isPlaying();
                paused = !playing && player.getPlaybackState() != Player.STATE_IDLE && player.getPlaybackState() != Player.STATE_ENDED && player.getPlayWhenReady();
                if (!paused && !playing) paused = (status != "idle" && player.getPlaybackState() != Player.STATE_ENDED && !"loading".equals(status) && !"error".equals(status));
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
            o.put("buffering", player != null && index >= 0 && player.getPlaybackState() == Player.STATE_BUFFERING);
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
