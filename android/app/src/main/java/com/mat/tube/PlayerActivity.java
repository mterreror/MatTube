package com.mat.tube;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

/** Pantalla de reproducción: video (ExoPlayer del servicio) + controles nativos (táctil y D-pad). */
public class PlayerActivity extends Activity {
    private SurfaceView surfaceView;
    private LinearLayout topBar, bottomBar, loadingBox;
    private TextView titleView, timeView, errorView, subtitleView, audioBtn, subBtn;
    private FrameLayout.LayoutParams subtitleLp;
    private SeekBar seekBar;
    private ImageButton playBtn, autoBtn, prevBtn, nextBtn, stopBtn;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private boolean dragging = false;
    private boolean controlsVisible = true;
    private int lastIndex = -2;
    private String lastTitle = "";

    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            refresh();
            ui.postDelayed(this, 500);
        }
    };

    private final Runnable hider = new Runnable() {
        @Override public void run() {
            // Ocultar siempre tras la inactividad, tambien en pausa (p. ej. tras pulsar Enter)
            setControlsVisible(false);
        }
    };

    private int dp(int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    private ImageButton iconBtn(int res, int sizeDp, View.OnClickListener l) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(res);
        b.setBackgroundColor(Color.TRANSPARENT);
        b.setScaleType(ImageButton.ScaleType.CENTER);
        b.setPadding(dp(8), dp(8), dp(8), dp(8));
        b.setFocusable(true);
        b.setFocusableInTouchMode(false);
        ViewGroup.MarginLayoutParams lp = new LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp));
        ((LinearLayout.LayoutParams) lp).setMargins(dp(6), 0, dp(6), 0);
        b.setLayoutParams(lp);
        b.setOnClickListener(l);
        b.setOnFocusChangeListener((v, has) -> {
            v.setBackgroundColor(has ? Color.parseColor("#33FFFFFF") : Color.TRANSPARENT);
            if (has) showControlsTemporarily();
        });
        return b;
    }

    private TextView textBtn(String text, View.OnClickListener l) {
        TextView b = new TextView(this);
        b.setText(text);
        b.setTextColor(Color.WHITE);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        b.setGravity(Gravity.CENTER);
        b.setPadding(dp(10), dp(7), dp(10), dp(7));
        b.setBackgroundColor(Color.parseColor("#22FFFFFF"));
        b.setFocusable(true);
        b.setFocusableInTouchMode(false);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(dp(4), 0, dp(4), 0);
        b.setLayoutParams(lp);
        b.setOnClickListener(l);
        b.setOnFocusChangeListener((v, has) -> {
            v.setBackgroundColor(has ? Color.parseColor("#55FFFFFF") : Color.parseColor("#22FFFFFF"));
            if (has) showControlsTemporarily();
        });
        return b;
    }

    @SuppressWarnings("deprecation")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_FULLSCREEN);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        surfaceView = new SurfaceView(this);
        surfaceView.setFocusable(true);
        surfaceView.setFocusableInTouchMode(true);
        root.addView(surfaceView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER));
        surfaceView.getHolder().addCallback(new SurfaceHolder.Callback() {
            @Override public void surfaceCreated(SurfaceHolder holder) {
                PlayerService s = PlayerService.instance;
                if (s != null) s.setSurface(holder.getSurface());
            }
            @Override public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) { }
            @Override public void surfaceDestroyed(SurfaceHolder holder) {
                PlayerService s = PlayerService.instance;
                if (s != null) s.setSurface(null);
            }
        });
        surfaceView.setOnClickListener(v -> setControlsVisible(!controlsVisible));
        root.setOnClickListener(v -> setControlsVisible(!controlsVisible));

        // Mensaje de error / estado centrado sobre el video
        errorView = new TextView(this);
        errorView.setTextColor(Color.parseColor("#FFB4A8"));
        errorView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        errorView.setGravity(Gravity.CENTER);
        errorView.setPadding(dp(18), dp(14), dp(18), dp(14));
        errorView.setBackgroundColor(Color.parseColor("#B3000000"));
        errorView.setVisibility(View.GONE);
        root.addView(errorView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        // Indicador animado centrado mientras carga o almacena buffer
        loadingBox = new LinearLayout(this);
        loadingBox.setOrientation(LinearLayout.VERTICAL);
        loadingBox.setGravity(Gravity.CENTER);
        loadingBox.setPadding(dp(28), dp(22), dp(28), dp(18));
        GradientDrawable loadingBg = new GradientDrawable();
        loadingBg.setColor(Color.parseColor("#990A0D14"));
        loadingBg.setCornerRadius(dp(18));
        loadingBox.setBackground(loadingBg);
        loadingBox.setFocusable(false);
        loadingBox.setClickable(false);
        ProgressBar loadingSpinner = new ProgressBar(this);
        loadingSpinner.setIndeterminate(true);
        loadingSpinner.setIndeterminateTintList(ColorStateList.valueOf(Color.parseColor("#FF8A3D")));
        loadingBox.addView(loadingSpinner, new LinearLayout.LayoutParams(dp(52), dp(52)));
        TextView loadingText = new TextView(this);
        loadingText.setText("Cargando…");
        loadingText.setTextColor(Color.WHITE);
        loadingText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        loadingText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams ltlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ltlp.topMargin = dp(10);
        loadingBox.addView(loadingText, ltlp);
        loadingBox.setVisibility(View.GONE);
        root.addView(loadingBox, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        // Subtítulos sobre el video
        subtitleView = new TextView(this);
        subtitleView.setTextColor(Color.WHITE);
        subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        subtitleView.setGravity(Gravity.CENTER);
        subtitleView.setShadowLayer(5, 0, 1, Color.BLACK);
        subtitleView.setBackgroundColor(Color.parseColor("#99000000"));
        subtitleView.setPadding(dp(12), dp(5), dp(12), dp(5));
        subtitleView.setVisibility(View.GONE);
        subtitleView.setFocusable(false);
        subtitleView.setClickable(false);
        subtitleLp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
        subtitleLp.setMargins(dp(24), 0, dp(24), dp(122));
        root.addView(subtitleView, subtitleLp);

        // Barra superior: título + Audio + Subtítulos + Reproducción automática
        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#66000000"));
        topBar.setPadding(dp(6), 0, dp(6), 0);

        titleView = new TextView(this);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        titleView.setShadowLayer(6, 0, 1, Color.BLACK);
        titleView.setPadding(dp(12), dp(14), dp(6), dp(14));
        titleView.setSingleLine(true);
        titleView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        topBar.addView(titleView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        autoBtn = iconBtn(R.drawable.ic_autoplay, 42, v -> {
            boolean on = !PlayerService.isAutoplayEnabled(this);
            PlayerService.setAutoplayEnabled(this, on);
            Toast.makeText(this, on ? "Reproducción automática activada" : "Reproducción automática desactivada", Toast.LENGTH_SHORT).show();
            refresh();
            showControlsTemporarily();
        });
        autoBtn.setContentDescription("Reproducción automática");
        topBar.addView(autoBtn);

        audioBtn = textBtn("Audio", v -> showAudioDialog());
        audioBtn.setContentDescription("Seleccionar pista de audio");
        topBar.addView(audioBtn);

        subBtn = textBtn("Subtítulos", v -> showSubtitlesDialog());
        subBtn.setContentDescription("Seleccionar subtítulos");
        topBar.addView(subBtn);

        root.addView(topBar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));

        // Controles abajo
        bottomBar = new LinearLayout(this);
        bottomBar.setOrientation(LinearLayout.VERTICAL);
        bottomBar.setBackgroundColor(Color.parseColor("#CC0E1219"));
        bottomBar.setPadding(dp(12), dp(8), dp(12), dp(8));

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);

        prevBtn = iconBtn(android.R.drawable.ic_media_previous, 48, v -> {
            PlayerService s = PlayerService.instance;
            if (s != null) s.prev();
            showControlsTemporarily();
        });
        playBtn = iconBtn(android.R.drawable.ic_media_play, 56, v -> {
            PlayerService s = PlayerService.instance;
            if (s != null) s.toggle();
            refresh();
            showControlsTemporarily();
        });
        nextBtn = iconBtn(android.R.drawable.ic_media_next, 48, v -> {
            PlayerService s = PlayerService.instance;
            if (s != null) s.next();
            showControlsTemporarily();
        });
        stopBtn = iconBtn(android.R.drawable.ic_menu_close_clear_cancel, 44, v -> {
            PlayerService s = PlayerService.instance;
            if (s != null) s.stopPlayback();
            finish();
        });

        timeView = new TextView(this);
        timeView.setTextColor(Color.parseColor("#CFD6E3"));
        timeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        timeView.setPadding(dp(10), 0, 0, 0);
        LinearLayout.LayoutParams tvlp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        timeView.setLayoutParams(tvlp);

        row.addView(prevBtn);
        row.addView(playBtn);
        row.addView(nextBtn);
        row.addView(stopBtn);
        row.addView(timeView);
        bottomBar.addView(row);

        seekBar = new SeekBar(this);
        seekBar.setMax(1000);
        seekBar.setFocusable(false);
        seekBar.setFocusableInTouchMode(false);
        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar sb, int progress, boolean fromUser) { }
            @Override public void onStartTrackingTouch(SeekBar sb) { dragging = true; }
            @Override public void onStopTrackingTouch(SeekBar sb) {
                dragging = false;
                PlayerService s = PlayerService.instance;
                if (s != null) {
                    long dur = currentDuration();
                    if (dur > 0) s.seekTo((long) (dur * (sb.getProgress() / 1000.0)));
                }
            }
        });
        bottomBar.addView(seekBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        FrameLayout.LayoutParams bp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
        root.addView(bottomBar, bp);

        setContentView(root);
        surfaceView.requestFocus();
        setControlsVisible(true);
        showControlsTemporarily();
    }

    private JSONObject currentState() {
        PlayerService s = PlayerService.instance;
        if (s == null) return null;
        try { return new JSONObject(s.getStateJson()); } catch (Throwable t) { return null; }
    }

    private long currentDuration() {
        JSONObject st = currentState();
        long d = st == null ? 0 : st.optLong("duration", 0);
        if (d <= 0 && PlayerService.instance != null && PlayerService.instance.getLastDuration() > 0) d = PlayerService.instance.getLastDuration();
        return d;
    }

    private static String fmt(long ms) {
        long s = Math.max(0, ms / 1000);
        long h = s / 3600, m = (s % 3600) / 60, ss = s % 60;
        if (h > 0) return String.format("%d:%02d:%02d", h, m, ss);
        return String.format("%d:%02d", m, ss);
    }

    private void refresh() {
        JSONObject st = currentState();
        if (st == null) { finish(); return; }
        String status = st.optString("status", "idle");
        if ("idle".equals(status) && PlayerService.instance == null) { finish(); return; }
        String err = st.optString("error", "");
        String title = st.optString("title", "");
        int index = st.optInt("index", -1), total = st.optInt("total", 0);
        boolean live = st.optBoolean("live", false);
        boolean playing = st.optBoolean("playing", false);
        if (index != lastIndex || !title.equals(lastTitle)) {
            lastIndex = index;
            lastTitle = title;
            String t = title.isEmpty() ? "MatTube" : title;
            if (total > 1 && index >= 0) t = t + "   (" + (index + 1) + "/" + total + ")";
            titleView.setText(t);
        }
        playBtn.setImageResource(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play);
        boolean auto = st.optBoolean("autoplay", true);
        if (autoBtn != null) {
            autoBtn.setColorFilter(auto ? Color.parseColor("#FF8A3D") : Color.parseColor("#8D97A9"));
            autoBtn.setContentDescription(auto ? "Reproducción automática activada" : "Reproducción automática desactivada");
        }
        long pos = st.optLong("position", 0), dur = st.optLong("duration", 0);
        if (dur <= 0) dur = currentDuration();
        boolean loadingNow = "loading".equals(status) || st.optBoolean("buffering", false);
        if ("error".equals(status) && !err.isEmpty()) {
            loadingBox.setVisibility(View.GONE);
            errorView.setText(err);
            errorView.setVisibility(View.VISIBLE);
            if (!controlsVisible) showControlsTemporarily();
            timeView.setText(fmt(pos) + " / " + fmt(dur));
        } else {
            errorView.setVisibility(View.GONE);
            loadingBox.setVisibility(loadingNow ? View.VISIBLE : View.GONE);
            if (loadingNow) timeView.setText("Cargando…");
            else if (live) timeView.setText("● EN VIVO");
            else timeView.setText(fmt(pos) + " / " + fmt(dur));
        }
        if (live) {
            seekBar.setVisibility(View.GONE);
        } else {
            seekBar.setVisibility(View.VISIBLE);
            if (!dragging && dur > 0) seekBar.setProgress((int) Math.min(1000, Math.max(0, pos * 1000 / dur)));
        }
    }

    private boolean isInside(View v, View parent) {
        while (v != null) {
            if (v == parent) return true;
            android.view.ViewParent p = v.getParent();
            v = p instanceof View ? (View) p : null;
        }
        return false;
    }

    private boolean isControlFocused() {
        View f = getCurrentFocus();
        if (f == null) return false;
        return isInside(f, topBar) || isInside(f, bottomBar);
    }

    private void setControlsVisible(boolean visible) {
        controlsVisible = visible;
        topBar.setVisibility(visible ? View.VISIBLE : View.GONE);
        bottomBar.setVisibility(visible ? View.VISIBLE : View.GONE);
        if (subtitleView != null && subtitleLp != null) {
            subtitleLp.bottomMargin = dp(visible ? 122 : 28);
            subtitleView.setLayoutParams(subtitleLp);
        }
        if (!visible) {
            View f = getCurrentFocus();
            if (isControlFocused() && f != null) f.clearFocus();
            if (surfaceView != null) surfaceView.requestFocus();
        }
    }

    private void showControlsTemporarily() {
        setControlsVisible(true);
        ui.removeCallbacks(hider);
        ui.postDelayed(hider, 10000);
    }

    private void showControlsAndFocus() {
        setControlsVisible(true);
        if (playBtn != null) playBtn.requestFocus();
        showControlsTemporarily();
    }

    private void showAudioDialog() {
        final PlayerService s = PlayerService.instance;
        if (s == null) return;
        final JSONArray tracks = s.getAudioTracks();
        if (tracks == null || tracks.length() == 0) {
            Toast.makeText(this, "Este video no tiene pistas de audio seleccionables.", Toast.LENGTH_SHORT).show();
            return;
        }
        final String[] ids = new String[tracks.length()];
        final String[] labels = new String[tracks.length()];
        String selected = s.getEffectiveAudioTrackId();
        int checked = 0;
        for (int i = 0; i < tracks.length(); i++) {
            JSONObject t = tracks.optJSONObject(i);
            ids[i] = t != null ? t.optString("id", "") : "";
            labels[i] = t != null ? t.optString("label", "Audio") : "Audio";
            if (ids[i].equals(selected)) checked = i;
        }
        new AlertDialog.Builder(this)
                .setTitle("Pista de audio")
                .setSingleChoiceItems(labels, checked, (dialog, which) -> {
                    dialog.dismiss();
                    PlayerService svc = PlayerService.instance;
                    if (svc != null) svc.setAudioTrack(ids[which]);
                    showControlsTemporarily();
                })
                .setNegativeButton("Cancelar", null)
                .setOnDismissListener(d -> showControlsTemporarily())
                .show();
    }

    private void showSubtitlesDialog() {
        final PlayerService s = PlayerService.instance;
        if (s == null) return;
        final JSONArray subs = s.getSubtitles();
        if (subs == null || subs.length() == 0) {
            Toast.makeText(this, "Este video no tiene subtítulos disponibles.", Toast.LENGTH_SHORT).show();
            return;
        }
        final String[] keys = new String[subs.length() + 1];
        final String[] labels = new String[subs.length() + 1];
        keys[0] = "";
        labels[0] = "Desactivados";
        String selected = s.getSelectedSubtitleKey();
        int checked = 0;
        for (int i = 0; i < subs.length(); i++) {
            JSONObject t = subs.optJSONObject(i);
            keys[i + 1] = t != null ? t.optString("key", "") : "";
            labels[i + 1] = t != null ? t.optString("label", "Subtítulos") : "Subtítulos";
            if (!selected.isEmpty() && keys[i + 1].equals(selected)) checked = i + 1;
        }
        new AlertDialog.Builder(this)
                .setTitle("Subtítulos")
                .setSingleChoiceItems(labels, checked, (dialog, which) -> {
                    dialog.dismiss();
                    PlayerService svc = PlayerService.instance;
                    if (svc != null) svc.setSubtitle(keys[which]);
                    showControlsTemporarily();
                })
                .setNegativeButton("Cancelar", null)
                .setOnDismissListener(d -> showControlsTemporarily())
                .show();
    }

    private void showCueText(String text) {
        if (subtitleView == null) return;
        if (text == null || text.trim().isEmpty()) {
            subtitleView.setText("");
            subtitleView.setVisibility(View.GONE);
        } else {
            subtitleView.setText(text);
            subtitleView.setVisibility(View.VISIBLE);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        ui.post(ticker);
        PlayerService.setCueListener(this::showCueText);
        PlayerService s = PlayerService.instance;
        if (s != null) {
            try { if (surfaceView.getHolder().getSurface() != null && surfaceView.getHolder().getSurface().isValid()) s.setSurface(surfaceView.getHolder().getSurface()); } catch (Throwable ignored) { }
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        ui.removeCallbacks(ticker);
        ui.removeCallbacks(hider);
        PlayerService.setCueListener(null);
        // Soltar la superficie: el audio sigue en segundo plano (pantalla apagada / otra app)
        PlayerService s = PlayerService.instance;
        if (s != null) s.setSurface(null);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        PlayerService s = PlayerService.instance;
        if (s == null) return super.onKeyDown(keyCode, event);
        final boolean onControls = controlsVisible && isControlFocused();
        switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_SPACE:
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_PLAY:
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
                if (onControls) return super.onKeyDown(keyCode, event);
                s.toggle();
                refresh();
                showControlsTemporarily();
                return true;
            case KeyEvent.KEYCODE_DPAD_LEFT:
                if (onControls) return super.onKeyDown(keyCode, event);
                s.seekBy(-10000);
                showControlsTemporarily();
                return true;
            case KeyEvent.KEYCODE_MEDIA_REWIND:
                s.seekBy(-10000);
                showControlsTemporarily();
                return true;
            case KeyEvent.KEYCODE_DPAD_RIGHT:
                if (onControls) return super.onKeyDown(keyCode, event);
                s.seekBy(10000);
                showControlsTemporarily();
                return true;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                s.seekBy(10000);
                showControlsTemporarily();
                return true;
            case KeyEvent.KEYCODE_DPAD_UP:
                if (!controlsVisible) return true;
                if (!isControlFocused()) {
                    playBtn.requestFocus();
                    showControlsTemporarily();
                    return true;
                }
                if (getCurrentFocus() != autoBtn) {
                    autoBtn.requestFocus();
                    showControlsTemporarily();
                }
                return true;
            case KeyEvent.KEYCODE_DPAD_DOWN:
                if (!controlsVisible) return true;
                if (!isControlFocused() || isInside(getCurrentFocus(), topBar)) {
                    playBtn.requestFocus();
                    showControlsTemporarily();
                }
                return true;
            case KeyEvent.KEYCODE_MENU:
            case KeyEvent.KEYCODE_INFO:
                if (controlsVisible) setControlsVisible(false);
                else showControlsAndFocus();
                return true;
            case KeyEvent.KEYCODE_MEDIA_NEXT:
                s.next();
                showControlsTemporarily();
                return true;
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
                s.prev();
                showControlsTemporarily();
                return true;
            default:
                return super.onKeyDown(keyCode, event);
        }
    }
}
