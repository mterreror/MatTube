'use strict';

/**
 * Reproductor: lanza mpv como proceso hijo y lo controla por su socket IPC.
 * mpv resuelve el video con yt-dlp (hook ytdl_hook) y reproduce video+audio.
 * La ventana de video es la de mpv; la app muestra los controles en su barra inferior.
 */

const { spawn } = require('node:child_process');
const net = require('node:net');
const EventEmitter = require('node:events');

const OBSERVE = { 1: 'pause', 2: 'time-pos', 3: 'duration', 4: 'volume', 5: 'media-title', 6: 'eof-reached' };

function buildFormat(maxHeight) {
  const h = Math.max(144, Math.min(2160, Number(maxHeight) || 1080));
  return `bv*[height<=${h}][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=${h}]+ba/b[height<=${h}]/b`;
}

function publicVideo(v) {
  return {
    id: v.id,
    title: v.title || '',
    channel: v.channel || '',
    channelId: v.channelId || null,
    duration: typeof v.duration === 'number' ? v.duration : null,
    thumbnail: v.thumbnail || `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
    live: !!v.live,
  };
}

class Player extends EventEmitter {
  constructor({ mpvPath, ytdlpPath, getSettings }) {
    super();
    this._mpvPath = mpvPath;
    this._ytdlpPath = ytdlpPath;
    this._getSettings = getSettings;
    this.proc = null;
    this.sock = null;
    this.buf = '';
    this.token = 0;
    this.reqId = 100;
    this._lastEmit = 0;
    this._emitTimer = null;
    const vol = Number((getSettings() || {}).volume ?? 85);
    this.state = { status: 'idle', video: null, paused: false, position: 0, duration: 0, volume: vol / 100, title: '', embedded: false };
  }

  getState() {
    return { ...this.state };
  }

  _setState(patch, force = true) {
    Object.assign(this.state, patch);
    this._scheduleEmit(force);
  }

  _scheduleEmit(force) {
    const now = Date.now();
    if (force || now - this._lastEmit > 250) {
      if (this._emitTimer) {
        clearTimeout(this._emitTimer);
        this._emitTimer = null;
      }
      this._lastEmit = now;
      this.emit('state', this.getState());
    } else if (!this._emitTimer) {
      this._emitTimer = setTimeout(() => {
        this._emitTimer = null;
        this._lastEmit = Date.now();
        this.emit('state', this.getState());
      }, 250);
    }
  }

  _idleState(volume) {
    return { status: 'idle', video: null, paused: false, position: 0, duration: 0, volume, title: '', embedded: false };
  }

  _emitEnded(st, reason) {
    if (!st.video) return;
    this.emit('ended', {
      video: st.video,
      position: st.position,
      duration: st.duration,
      completed: !!(st.duration && st.position >= st.duration - 15),
      reason: reason || 'eof', // 'eof' = terminó solo; 'stop' = lo detuvimos o cambiamos de video
    });
  }

  play(video, opts = {}) {
    if (!video || !video.id) throw new Error('Video inválido');
    this.stop(); // si había algo sonando, lo corta y avisa
    const token = ++this.token;
    const settings = this._getSettings() || {};
    const volume = Math.min(100, Math.max(0, Number(settings.volume ?? 85)));
    const start = Number(opts.start) > 5 ? Number(opts.start) : 0;
    const pipe = `\\\\.\\pipe\\mattube-mpv-${process.pid}-${token}`;
    const title = String(video.title || 'Video').replace(/[\r\n]+/g, ' ').slice(0, 110);
    const embedHwnd = opts.embedHwnd ? String(opts.embedHwnd) : null;
    // MATTUBE_MPV_EXTRA permite argumentos extra (sólo para pruebas: --vo=null --ao=null)
    const extra = String(process.env.MATTUBE_MPV_EXTRA || '').split(/\s+/).filter(Boolean);
    const common = [
      '--no-config',
      ...extra,
      '--osc=yes',
      '--osd-level=1',
      '--keep-open=no',
      '--idle=no',
      '--hwdec=auto-safe',
      `--volume=${volume}`,
      `--input-ipc-server=${pipe}`,
      `--ytdl-format=${buildFormat(settings.maxHeight)}`,
      `--script-opts=ytdl_hook-ytdl_path=${String(this._ytdlpPath()).replace(/\\/g, '/')}`,
      ...(start ? [`--start=${Math.floor(start)}`] : []),
    ];
    // Embebido: mpv dibuja dentro de la ventana hija de Electron (--wid).
    // Ventana separada: mpv crea su propia ventana con OSC.
    const args = embedHwnd
      ? [
          ...common,
          ...(opts.inputConfPath ? [`--input-conf=${opts.inputConfPath}`] : []),
          `--wid=${embedHwnd}`,
          '--',
          `https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}`,
        ]
      : [
          ...common,
          '--force-window=yes',
          `--title=${title} — MatTube`,
          `--force-media-title=${title}`,
          '--autofit=1120x680',
          '--',
          `https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}`,
        ];

    let proc;
    try {
      proc = spawn(this._mpvPath(), args, { stdio: 'ignore' });
    } catch (err) {
      throw new Error('No se pudo iniciar mpv: ' + err.message);
    }
    this.proc = proc;
    this.state = {
      status: 'loading',
      video: publicVideo(video),
      paused: false,
      position: start,
      duration: typeof video.duration === 'number' ? video.duration : 0,
      volume: volume / 100,
      title: video.title || '',
      embedded: !!embedHwnd,
    };
    this.emit('state', this.getState());

    proc.on('error', (err) => {
      if (token !== this.token) return;
      this._finish(token, 'No se pudo iniciar mpv: ' + err.message);
    });
    proc.on('exit', () => {
      if (token !== this.token) return;
      this._finish(token, null);
    });

    // Conexión al socket IPC con reintentos (mpv tarda unos ms en crearlo)
    const deadline = Date.now() + 15000;
    const tryConnect = () => {
      if (token !== this.token) return;
      const sock = net.connect(pipe);
      sock.once('connect', () => {
        if (token !== this.token) {
          sock.destroy();
          return;
        }
        this.sock = sock;
        this.buf = '';
        sock.setEncoding('utf8');
        for (const [id, name] of Object.entries(OBSERVE)) {
          this._write({ command: ['observe_property', Number(id), name] });
        }
        sock.on('data', (chunk) => this._onData(token, chunk));
        sock.on('error', () => {});
        sock.on('close', () => {
          if (this.sock === sock) this.sock = null;
        });
        this._setState({ status: 'playing' });
      });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() < deadline && token === this.token) setTimeout(tryConnect, 150);
      });
    };
    setTimeout(tryConnect, 50);
  }

  stop() {
    ++this.token; // invalida callbacks del proceso anterior
    const st = this.getState();
    const proc = this.proc;
    const sock = this.sock;
    this.proc = null;
    this.sock = null;
    this.buf = '';
    if (sock) {
      try { sock.destroy(); } catch { /* ignore */ }
    }
    if (proc) {
      try { proc.kill(); } catch { /* ignore */ }
    }
    if (this._emitTimer) {
      clearTimeout(this._emitTimer);
      this._emitTimer = null;
    }
    if (st.status !== 'idle') {
      this._emitEnded(st, 'stop');
      this.state = this._idleState(st.volume);
      this.emit('state', this.getState());
    }
  }

  togglePause() {
    if (!this.proc) return;
    this._write({ command: ['cycle', 'pause'] });
  }

  setVolume(value) {
    const v = Math.min(100, Math.max(0, Number(value)));
    if (!Number.isFinite(v)) return;
    this._write({ command: ['set_property', 'volume', v] });
    this._setState({ volume: v / 100 });
  }

  seek(seconds) {
    const s = Number(seconds);
    if (!Number.isFinite(s) || !this.proc) return;
    this._write({ command: ['seek', Math.max(0, s), 'absolute'] });
  }

  seekRelative(delta) {
    const d = Number(delta);
    if (!Number.isFinite(d) || !this.proc) return;
    this._write({ command: ['seek', d, 'relative+exact'] });
  }

  // Envía un script-message a mpv (lo usan los scripts internos, p. ej. el OSC)
  scriptMessage(...args) {
    this._write({ command: ['script-message', ...args] });
  }

  _write(obj) {
    if (!this.sock || this.sock.destroyed) return;
    try {
      this.sock.write(JSON.stringify(obj) + '\n');
    } catch { /* ignore */ }
  }

  _onData(token, chunk) {
    if (token !== this.token) return;
    this.buf += chunk;
    let idx;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      this._handle(msg);
    }
  }

  _handle(msg) {
    // Avisos de teclas desde el input-conf de mpv (script-message mattube-key <nombre>)
    if (msg.event === 'client-message') {
      if (Array.isArray(msg.args) && msg.args[0] === 'mattube-key') {
        this.emit('key', String(msg.args[1] || ''));
      }
      return;
    }
    if (msg.event !== 'property-change') return;
    const data = msg.data;
    switch (msg.name) {
      case 'pause':
        this._setState({ paused: !!data }, true);
        break;
      case 'time-pos':
        if (typeof data === 'number') this._setState({ position: data }, false);
        break;
      case 'duration':
        if (typeof data === 'number' && data > 0) this._setState({ duration: data }, true);
        break;
      case 'volume':
        if (typeof data === 'number') this._setState({ volume: data / 100 }, false);
        break;
      case 'media-title':
        if (typeof data === 'string' && data) this._setState({ title: data }, false);
        break;
      default:
        break;
    }
  }

  _finish(token, error) {
    if (token !== this.token) return;
    const st = this.getState();
    const sock = this.sock;
    const proc = this.proc;
    this.sock = null;
    this.proc = null;
    this.buf = '';
    if (sock) {
      try { sock.destroy(); } catch { /* ignore */ }
    }
    if (proc) {
      try { proc.kill(); } catch { /* ignore */ }
    }
    if (this._emitTimer) {
      clearTimeout(this._emitTimer);
      this._emitTimer = null;
    }
    if (st.status !== 'idle') {
      if (error) this.emit('error', new Error(error));
      this._emitEnded(st, 'eof');
      this.state = this._idleState(st.volume);
      this.emit('state', this.getState());
    }
  }
}

module.exports = { Player, buildFormat };
