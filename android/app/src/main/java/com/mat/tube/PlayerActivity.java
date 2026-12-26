package com.mat.tube;

import android.app.Activity;
import android.graphics.Color;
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
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

/** Pantalla de reproducción: video (ExoPlayer del servicio) + controles nativos (táctil y D-pad). */
public class PlayerActivity extends Activity {
    private SurfaceView surfaceView;
    private LinearLayout topBar, bottomBar;
    private TextView titleView, timeView, errorView;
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
            PlayerService s = PlayerService.instance;
            if (s == null) return;
            try {
                JSONObject st = new JSONObject(s.getStateJson());
                if (st.optBoolean("playing", false)) setControlsVisible(false);
            } catch (Throwable ignored) { }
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

        // Barra superior: título + toggle de Reproducción automática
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
        if ("error".equals(status) && !err.isEmpty()) {
            errorView.setText(err);
            errorView.setVisibility(View.VISIBLE);
            if (!controlsVisible) showControlsTemporarily();
            timeView.setText(fmt(pos) + " / " + fmt(dur));
        } else {
            errorView.setVisibility(View.GONE);
            if ("loading".equals(status) || st.optBoolean("buffering", false)) timeView.setText("Cargando…");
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
        if (!visible) {
            View f = getCurrentFocus();
            if (isControlFocused() && f != null) f.clearFocus();
            if (surfaceView != null) surfaceView.requestFocus();
        }
    }

    private void showControlsTemporarily() {
        setControlsVisible(true);
        ui.removeCallbacks(hider);
        ui.postDelayed(hider, 4000);
    }

    private void showControlsAndFocus() {
        setControlsVisible(true);
        if (playBtn != null) playBtn.requestFocus();
        showControlsTemporarily();
    }

    @Override
    protected void onResume() {
        super.onResume();
        ui.post(ticker);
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
                if (!isControlFocused() || getCurrentFocus() == autoBtn) {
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
