'use strict';

const { app, BrowserWindow, ipcMain, shell, Menu, dialog, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const Library = require('./library');
const YT = require('./ytdlp');
const Takeout = require('./takeout');
const { GoogleWebSession } = require('./google');
const { Player } = require('./player');

let mainWindow = null;
let library = null;
let player = null;
let google = null;
let lastProgressSave = 0;

const cache = { video: new Map(), channel: new Map(), playlist: new Map() };
const PRELOAD = path.join(__dirname, '..', 'preload', 'preload.js');
const CTRL_H = 84; // altura (DIP) de la barra de controles en pantalla completa

// Windows: sin composición directa, una ventana hija nativa (mpv con --wid) puede
// dibujarse por encima del contenido de Chromium y queda "embebida" en la app.
app.commandLine.appendSwitch('disable-direct-composition');

// Sólo para pruebas automatizadas: MATTUBE_RDP=9222 expone el puerto de depuración
if (process.env.MATTUBE_RDP) app.commandLine.appendSwitch('remote-debugging-port', String(process.env.MATTUBE_RDP));

// ---------- ventana de video embebida ----------

let embedWin = null;
let embedRect = null; // rectángulo (relativo al viewport) donde debe ir el video
let embedWanted = false; // hay una reproducción en modo embebido
let embedReady = false; // mpv ya empezó a entregar video (time-pos > 0)

// ---------- pantalla completa ----------

let playerFull = false;
let ctrlWin = null; // barra de controles que aparece sobre el video en pantalla completa
let ctrlTimer = null;
let prevSt = null; // estado anterior del reproductor (para detectar seeks/teclas)
let mpvInputConf = null; // input.conf con los avisos de teclas

// ---------- cola de playlist (anterior / siguiente / autoavance) ----------

let queue = null; // { playlistId, title, items: [video...], index }
let queueAdvancePending = false; // hay un autoavance programado tras terminar un video
let preserveFull = false; // no salir de pantalla completa mientras se cambia de video en la cola

function hwndString(win) {
  const buf = win.getNativeWindowHandle();
  return (buf.length >= 8 ? buf.readBigUInt64LE(0) : buf.readUInt32LE(0)).toString();
}

function fullBounds() {
  try {
    return screen.getDisplayMatching(mainWindow.getBounds()).bounds;
  } catch {
    return { x: 0, y: 0, width: 1280, height: 720 };
  }
}

function ensureEmbedWin() {
  if (embedWin && !embedWin.isDestroyed()) return embedWin;
  embedWin = new BrowserWindow({
    parent: mainWindow,
    frame: false,
    show: false,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: true,
    hasShadow: false,
    backgroundColor: '#000000',
    webPreferences: { sandbox: true, contextIsolation: true },
  });
  embedWin.loadURL('data:text/html,<body style="margin:0;background:%23000"></body>');
  embedWin.webContents.on('before-input-event', onBeforeInput);
  embedWin.on('closed', () => {
    embedWin = null;
  });
  return embedWin;
}

function hideEmbedWin() {
  if (embedWin && !embedWin.isDestroyed() && embedWin.isVisible()) embedWin.hide();
}

function placeEmbedWin() {
  if (!embedWin || embedWin.isDestroyed()) return;

  // Pantalla completa: el video cubre todo el monitor.
  if (playerFull) {
    if (!embedWanted || !embedReady || !mainWindow || mainWindow.isDestroyed()) {
      hideEmbedWin();
      return;
    }
    const b = fullBounds();
    const cur = embedWin.getBounds();
    if (cur.x !== b.x || cur.y !== b.y || cur.width !== b.width || cur.height !== b.height) {
      embedWin.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
    }
    if (!embedWin.isVisible()) embedWin.showInactive();
    return;
  }

  // Mientras la ventana principal está saliendo de pantalla completa no recolocamos:
  // esperamos a 'leave-full-screen' para usar los bounds restaurados.
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()) return;

  const shouldShow = embedWanted && embedReady && embedRect && mainWindow && !mainWindow.isDestroyed();
  if (!shouldShow) {
    hideEmbedWin();
    return;
  }
  const cb = mainWindow.getContentBounds();
  const x = Math.round(cb.x + embedRect.x);
  const y = Math.round(cb.y + embedRect.y);
  const width = Math.max(1, Math.round(embedRect.width));
  const height = Math.max(1, Math.round(embedRect.height));
  const cur = embedWin.getBounds();
  if (cur.x !== x || cur.y !== y || cur.width !== width || cur.height !== height) {
    embedWin.setBounds({ x, y, width, height });
  }
  if (!embedWin.isVisible()) embedWin.showInactive();
}

// ---------- barra de controles de pantalla completa ----------

function ensureCtrlWin() {
  if (ctrlWin && !ctrlWin.isDestroyed()) return ctrlWin;
  ctrlWin = new BrowserWindow({
    width: 900,
    height: CTRL_H,
    frame: false,
    show: false,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    alwaysOnTop: true,
    hasShadow: false,
    backgroundColor: '#0e1219',
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  ctrlWin.setAlwaysOnTop(true, 'screen-saver');
  ctrlWin.loadFile(path.join(__dirname, '..', 'renderer', 'controls.html'));
  ctrlWin.webContents.on('before-input-event', onBeforeInput);
  ctrlWin.on('closed', () => {
    ctrlWin = null;
  });
  return ctrlWin;
}

function layoutCtrlWin() {
  if (!ctrlWin || ctrlWin.isDestroyed()) return;
  const b = fullBounds();
  ctrlWin.setBounds({ x: b.x, y: b.y + b.height - CTRL_H, width: b.width, height: CTRL_H });
}

function showControls(ms = 10000) {
  if (!playerFull || !embedWanted || !mainWindow || mainWindow.isDestroyed()) return;
  const w = ensureCtrlWin();
  layoutCtrlWin();
  if (!w.isVisible()) w.showInactive();
  if (ctrlTimer) clearTimeout(ctrlTimer);
  ctrlTimer = setTimeout(() => {
    ctrlTimer = null;
    hideControls();
  }, ms);
}

function hideControls() {
  if (ctrlTimer) {
    clearTimeout(ctrlTimer);
    ctrlTimer = null;
  }
  if (ctrlWin && !ctrlWin.isDestroyed() && ctrlWin.isVisible()) ctrlWin.hide();
}

function controlsActivity() {
  if (playerFull && ctrlWin && !ctrlWin.isDestroyed() && ctrlWin.isVisible()) {
    if (ctrlTimer) clearTimeout(ctrlTimer);
    ctrlTimer = setTimeout(() => {
      ctrlTimer = null;
      hideControls();
    }, 10000);
  }
}

// ---------- pantalla completa: entrar / salir ----------

function applyFullscreen(fs) {
  fs = !!fs;
  const can = embedWanted && embedWin && !embedWin.isDestroyed() && mainWindow && !mainWindow.isDestroyed();
  if (fs && !can) return false;
  if (playerFull === fs) return playerFull;
  playerFull = fs;
  prevSt = null;

  if (fs) {
    ensureCtrlWin();
    mainWindow.setFullScreen(true);
    if (player) player.scriptMessage('osc-visibility', 'never'); // en full usamos nuestra barra
    placeEmbedWin();
    showControls(10000);
  } else {
    hideControls();
    if (player) player.scriptMessage('osc-visibility', 'auto');
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()) {
      const done = () => {
        if (!playerFull) placeEmbedWin();
      };
      mainWindow.once('leave-full-screen', done);
      mainWindow.setFullScreen(false);
      setTimeout(done, 450); // por si el evento no llega
    } else {
      placeEmbedWin();
    }
  }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('player:fullscreen', playerFull);
  return playerFull;
}

// Salida de pantalla completa iniciada por el sistema (no por nosotros)
function onSystemLeaveFullscreen() {
  if (!playerFull) return;
  playerFull = false;
  prevSt = null;
  hideControls();
  if (player) player.scriptMessage('osc-visibility', 'auto');
  placeEmbedWin();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('player:fullscreen', false);
}

// ---------- teclas ----------

function volumeStep(delta) {
  if (!player || !library) return;
  const cur = Math.round((player.getState().volume || 0) * 100);
  const n = Math.min(100, Math.max(0, cur + delta));
  library.setSettings({ volume: n });
  player.setVolume(n);
}

// Teclas que llegan a Electron (foco en la interfaz, en la portada o en la barra de controles)
function onBeforeInput(event, input) {
  if (!input || input.type !== 'keyDown' || !embedWanted || !player) return;
  const key = input.key;
  if (!playerFull) {
    if ((key === 'f' || key === 'F') && !input.control && !input.alt && !input.meta) {
      event.preventDefault();
      applyFullscreen(true);
    }
    return;
  }
  event.preventDefault();
  showControls();
  if (key === 'Escape') {
    applyFullscreen(false);
    return;
  }
  if (key === ' ' || key === 'Spacebar' || input.code === 'Space') {
    player.togglePause();
    return;
  }
  if (key === 'ArrowLeft') {
    player.seekRelative(-5);
    return;
  }
  if (key === 'ArrowRight') {
    player.seekRelative(5);
    return;
  }
  if (key === 'ArrowUp') {
    volumeStep(5);
    return;
  }
  if (key === 'ArrowDown') {
    volumeStep(-5);
    return;
  }
  if (key === 'f' || key === 'F') {
    applyFullscreen(false);
  }
}

// Teclas que mpv nos avisa por script-message (foco en la ventana del video)
function handlePlayerKey(key) {
  if (!embedWanted) return;
  if (playerFull) showControls();
  if (key === 'f') {
    applyFullscreen(!playerFull);
    return;
  }
  if (key === 'esc' && playerFull) {
    applyFullscreen(false);
  }
}

function cached(map, key, ttl, loader) {
  const hit = map.get(key);
  if (hit && Date.now() - hit.t < ttl) return Promise.resolve(hit.v);
  return loader().then((v) => {
    map.set(key, { t: Date.now(), v });
    if (map.size > 200) map.delete(map.keys().next().value);
    return v;
  });
}

// ---------- metadatos de videos de playlists importadas (oEmbed, sin cookies) ----------

async function resolveVideoMeta(id) {
  const fallback = {
    id,
    title: 'Video privado o no disponible',
    channel: '',
    channelId: null,
    duration: null,
    views: null,
    live: null,
    timestamp: null,
    thumbnail: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    unavailable: true,
  };
  try {
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`;
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return fallback; // 401/404: privado, borrado o no disponible
    const d = await r.json();
    return {
      id,
      title: d.title || '(Sin título)',
      channel: d.author_name || '',
      channelId: null,
      duration: null,
      views: null,
      live: null,
      timestamp: null,
      thumbnail: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    };
  } catch {
    // error de red: no marcar como privado, permitir reintentar después
    return { ...fallback, title: 'No se pudo cargar la información', networkError: true };
  }
}

async function resolveVideosMeta(ids) {
  const out = new Array(ids.length);
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const i = next++;
      out[i] = await resolveVideoMeta(ids[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, ids.length) }, () => worker()));
  return out;
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  });
}

// ---------- cola de playlist ----------

function sanitizeQueueItem(x) {
  if (!x || !x.id) return null;
  return {
    id: x.id,
    title: x.title || '',
    channel: x.channel || '',
    channelId: x.channelId || null,
    duration: typeof x.duration === 'number' ? x.duration : null,
    thumbnail: x.thumbnail || `https://i.ytimg.com/vi/${x.id}/mqdefault.jpg`,
    live: !!x.live,
  };
}

function queueState() {
  if (!queue || !queue.items.length) {
    return { active: false, playlistId: null, title: '', index: -1, total: 0, hasPrev: false, hasNext: false, videoId: null, item: null };
  }
  const item = queue.items[queue.index] || null;
  return {
    active: true,
    playlistId: queue.playlistId,
    title: queue.title,
    index: queue.index,
    total: queue.items.length,
    hasPrev: queue.index > 0,
    hasNext: queue.index < queue.items.length - 1,
    videoId: item ? item.id : null,
    item,
  };
}

function sendQueue(reason) {
  const st = { ...queueState(), reason: reason || '' };
  for (const w of [mainWindow, ctrlWin]) {
    if (w && !w.isDestroyed()) {
      try { w.webContents.send('player:queue', st); } catch { /* ignore */ }
    }
  }
}

function updateQueueFromPlay(video, q) {
  if (q && Array.isArray(q.items) && q.items.length) {
    const items = q.items.map(sanitizeQueueItem).filter(Boolean);
    const idx = items.findIndex((x) => x.id === video.id);
    queue = idx >= 0 ? { playlistId: q.playlistId || '', title: q.title || 'Playlist', items, index: idx } : null;
    return;
  }
  if (queue) {
    const idx = queue.items.findIndex((x) => x.id === video.id);
    if (idx >= 0) queue.index = idx;
    else queue = null;
  }
}

// Menú nativo de pistas de audio / subtítulos (lo usan la barra inferior y la de pantalla completa)
function showTrackMenu(kind) {
  if (!player) return;
  const target = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  if (!target) return;
  if (ctrlTimer) {
    clearTimeout(ctrlTimer);
    ctrlTimer = null;
  }
  const st = player.getState();
  const items = [];
  if (kind === 'audio') {
    const tracks = st.audioTracks || [];
    if (!tracks.length) items.push({ label: 'Sin pistas de audio', enabled: false });
    for (const t of tracks) {
      items.push({
        label: t.label,
        type: 'radio',
        checked: !!t.selected,
        click: () => {
          player.setAudioTrack(t.id);
          if (playerFull) showControls();
        },
      });
    }
  } else {
    const tracks = st.subtitleTracks || [];
    items.push({
      label: 'Desactivados',
      type: 'radio',
      checked: !st.subtitleTrackId,
      click: () => {
        player.setSubtitleTrack(null);
        if (playerFull) showControls();
      },
    });
    if (!tracks.length) {
      items.push({ type: 'separator' }, { label: 'Sin subtítulos disponibles', enabled: false });
    }
    for (const t of tracks) {
      items.push({
        label: t.label,
        type: 'radio',
        checked: String(t.id) === String(st.subtitleTrackId),
        click: () => {
          player.setSubtitleTrack(t.id);
          if (playerFull) showControls();
        },
      });
    }
  }
  const menu = Menu.buildFromTemplate(items);
  menu.popup({
    window: target,
    callback: () => {
      if (playerFull) controlsActivity();
    },
  });
}

// Reproduce un video (lo usan player:play, la cola y el autoavance)
function startPlayback(video, opts, keepFull = false) {
  opts = opts || {};
  queueAdvancePending = false;
  if (playerFull && !keepFull) applyFullscreen(false);
  const useEmbed = library.data.settings.embedPlayer !== false && mainWindow && !mainWindow.isDestroyed();
  let embedHwnd = null;
  if (useEmbed) embedHwnd = hwndString(ensureEmbedWin());
  library.addHistory(video);

  // Ojo con el orden: player.play() corta el video anterior y emite estados
  // ('idle' y 'loading') de forma síncrona. Recién después marcamos la intención
  // de mostrar la ventana embebida para este video.
  embedWanted = false;
  embedReady = false;
  embedRect = useEmbed && opts.embed && Number.isFinite(Number(opts.embed.x)) ? opts.embed : null;
  hideEmbedWin(); // se muestra recién cuando mpv entrega los primeros cuadros
  preserveFull = !!(keepFull && playerFull);
  try {
    player.play(video, { ...opts, embedHwnd, inputConfPath: useEmbed ? mpvInputConf : null });
  } finally {
    preserveFull = false;
  }
  if (useEmbed) {
    embedWanted = true;
    embedReady = false;
  }
  return true;
}

function queueStep(delta, auto = false) {
  if (!queue || !queue.items.length) return { ok: false, queue: queueState() };
  const ni = queue.index + Number(delta);
  if (ni < 0 || ni >= queue.items.length) return { ok: false, queue: queueState() };
  queue.index = ni;
  queueAdvancePending = false;
  const item = queue.items[ni];
  startPlayback(item, { start: 0 }, true); // conserva la pantalla completa si estaba activa
  if (playerFull) showControls();
  sendQueue(auto ? 'auto' : 'step');
  return { ok: true, queue: queueState() };
}

function registerIpc() {
  // ---- YouTube ----
  handle('yt:search', (q, limit) => YT.search(q, limit));
  handle('yt:video', (idOrUrl) => cached(cache.video, String(idOrUrl), 5 * 60_000, () => YT.getVideoInfo(idOrUrl)));
  handle('yt:channel', (id, opts) => cached(cache.channel, `id:${id}:${opts && opts.limit}`, 10 * 60_000, () => YT.getChannel(id, opts)));
  handle('yt:channelByUrl', (url, opts) => cached(cache.channel, `url:${url}:${opts && opts.limit}`, 10 * 60_000, () => YT.getChannelByUrl(url, opts)));
  handle('yt:playlist', (idOrUrl, opts) => cached(cache.playlist, String(idOrUrl), 5 * 60_000, () => YT.getPlaylist(idOrUrl, opts)));
  handle('yt:openUrl', (url) => YT.openUrl(url));
  handle('yt:versions', () => YT.versions());
  handle('yt:update', () => YT.updateYtdlp());

  // ---- Biblioteca ----
  handle('lib:get', () => library.snapshot());
  handle('lib:toggleSub', (channel) => library.toggleSubscription(channel));
  handle('lib:addPlaylist', (p) => library.addPlaylist(p));
  handle('lib:removePlaylist', (id) => library.removePlaylist(id));
  handle('lib:removeHistory', (id) => library.removeHistory(id));
  handle('lib:clearHistory', () => library.clearHistory());
  handle('lib:setSettings', (partial) => library.setSettings(partial));

  // Playlists locales (importadas desde la cuenta): metadatos resueltos y cacheados
  handle('lib:localPlaylist', async (id) => {
    const p = library.findPlaylist(id);
    if (!p || !p.local) throw new Error('Playlist local no encontrada');
    const ids = Array.isArray(p.videoIds) ? p.videoIds : [];
    const cachedOk = Array.isArray(p.videos) && p.videos.length === ids.length && !p.videos.some((v) => v && v.networkError);
    if (!cachedOk) {
      const videos = await resolveVideosMeta(ids);
      if (!videos.some((v) => v && v.networkError)) library.setPlaylistVideos(p.id, videos);
      return { id: p.id, title: p.title, channel: p.channel || '', count: ids.length, local: true, source: p.source || '', videos };
    }
    return { id: p.id, title: p.title, channel: p.channel || '', count: ids.length, local: true, source: p.source || '', videos: p.videos };
  });

  // ---- Cuenta de Google (inicio de sesión dentro de la app) ----
  handle('google:status', () => google.status());
  handle('google:login', async () => {
    const r = await google.login();
    return { ...r, status: await google.status() };
  });
  handle('google:sync', async () => {
    const data = await google.syncAll();
    const summary = library.syncGoogle(data);
    return { ...summary, debug: data.debug, library: library.snapshot() };
  });
  handle('google:logout', async () => ({ status: await google.logout() }));

  // Google Takeout: devuelve el resumen de la importación
  handle('takeout:import', async (zipArg) => {
    let zipPath = typeof zipArg === 'string' && zipArg.trim() ? zipArg.trim() : null;
    if (!zipPath) {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Elegí el archivo de Google Takeout (.zip)',
        buttonLabel: 'Importar',
        filters: [{ name: 'Archivo ZIP de Google Takeout', extensions: ['zip'] }],
        properties: ['openFile'],
      });
      if (res.canceled || !res.filePaths[0]) return { canceled: true };
      zipPath = res.filePaths[0];
    }
    const parsed = await Takeout.parseTakeoutZip(zipPath);
    if (!parsed.subscriptions.length && !parsed.playlists.length) {
      throw new Error('No se encontraron suscripciones ni playlists en ese ZIP. Verifica que el export de Google Takeout incluya "subscriptions" y "playlists".');
    }
    const subscriptions = library.importSubscriptions(parsed.subscriptions);
    const playlists = library.importPlaylists(parsed.playlists);
    return {
      canceled: false,
      file: path.basename(zipPath),
      subscriptions,
      playlists,
      library: library.snapshot(),
    };
  });

  // ---- Reproductor ----
  handle('player:play', (video, opts) => {
    if (!video || !video.id) throw new Error('Video inválido');
    opts = opts || {};
    updateQueueFromPlay(video, opts.queue);
    startPlayback(video, opts);
    sendQueue('play');
    return { queue: queueState() };
  });
  handle('player:queueStep', (delta) => queueStep(delta));
  handle('player:queueState', () => queueState());
  handle('player:embedRect', (rect) => {
    if (!embedWanted) return false;
    embedRect = rect && Number.isFinite(Number(rect.x)) ? rect : null;
    placeEmbedWin();
    return true;
  });
  handle('player:togglePause', () => {
    player.togglePause();
    return true;
  });
  handle('player:stop', () => {
    queueAdvancePending = false; // cancelar un autoavance pendiente
    player.stop();
    return true;
  });
  handle('player:setVolume', (v) => {
    const n = Math.min(100, Math.max(0, Math.round(Number(v))));
    if (Number.isFinite(n)) {
      library.setSettings({ volume: n });
      player.setVolume(n);
    }
    return true;
  });
  handle('player:seek', (s) => {
    player.seek(s);
    return true;
  });
  handle('player:state', () => player.getState());
  handle('player:setFullscreen', (fs) => ({ full: applyFullscreen(fs) }));
  handle('player:audioMenu', () => {
    showTrackMenu('audio');
    return true;
  });
  handle('player:subtitleMenu', () => {
    showTrackMenu('subs');
    return true;
  });
  handle('player:setAudioTrack', (id) => {
    player.setAudioTrack(id);
    return true;
  });
  handle('player:setSubtitleTrack', (id) => {
    player.setSubtitleTrack(id);
    return true;
  });
  handle('controls:activity', () => {
    controlsActivity();
    return true;
  });

  if (process.env.MATTUBE_DEBUG) {
    handle('debug:state', () => ({
      playerFull,
      mainFullScreen: !!(mainWindow && mainWindow.isFullScreen()),
      controlsVisible: !!(ctrlWin && !ctrlWin.isDestroyed() && ctrlWin.isVisible()),
      embedVisible: !!(embedWin && !embedWin.isDestroyed() && embedWin.isVisible()),
      embedBounds: embedWin && !embedWin.isDestroyed() ? embedWin.getBounds() : null,
      ctrlBounds: ctrlWin && !ctrlWin.isDestroyed() ? ctrlWin.getBounds() : null,
      displayBounds: mainWindow && !mainWindow.isDestroyed() ? fullBounds() : null,
      embedReady,
      embedWanted,
      contentBounds: mainWindow && !mainWindow.isDestroyed() ? mainWindow.getContentBounds() : null,
    }));
    // Simula una tecla real que llega a la interfaz (pasa por before-input-event)
    handle('debug:sendKey', (keyCode) => {
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      const wc = mainWindow.webContents;
      wc.focus();
      wc.sendInputEvent({ type: 'keyDown', keyCode: String(keyCode) });
      wc.sendInputEvent({ type: 'keyUp', keyCode: String(keyCode) });
      return true;
    });
    // Simula un aviso de tecla desde mpv (script-message → client-message)
    handle('debug:mpvKey', (key) => {
      handlePlayerKey(String(key || ''));
      return true;
    });
    // Simula que el video actual terminó solo (para probar el autoavance de la cola)
    handle('debug:fakeEnd', () => {
      const st = player.getState();
      if (!st.video) return false;
      const dur = st.duration || 1;
      player.emit('ended', { video: st.video, position: dur, duration: dur, completed: true, reason: 'eof' });
      player.emit('state', { status: 'idle', video: null, paused: false, position: 0, duration: 0, volume: st.volume, title: '', embedded: false });
      return true;
    });
  }

  // ---- Varios ----
  handle('app:info', () => ({ version: app.getVersion(), electron: process.versions.electron || '' }));
  handle('app:openExternal', (url) => {
    const s = String(url || '');
    if (!/^https?:\/\//i.test(s)) throw new Error('URL inválida');
    return shell.openExternal(s);
  });
  handle('app:openDataFolder', () => shell.openPath(app.getPath('userData')));
}

function wirePlayer() {
  player.on('state', (st) => {
    // visibilidad de la ventana embebida según el estado de mpv
    if (embedWanted) {
      if (st.status === 'loading') embedReady = false;
      else if (st.status === 'playing' && (st.position > 0 || st.embedded === false)) embedReady = true;
      if (st.status === 'idle') {
        embedWanted = false;
        embedReady = false;
      }
      placeEmbedWin();
    }
    if (st.status === 'idle' && playerFull && !preserveFull && !queueAdvancePending) applyFullscreen(false);

    // En pantalla completa: cualquier cambio provocado por una tecla de mpv
    // (pausa, seek, volumen) vuelve a mostrar la barra de controles.
    if (playerFull) {
      if (prevSt) {
        const jump = (st.position || 0) - (prevSt.position || 0);
        const seeked = st.status === 'playing' && (jump < -0.6 || jump > 2.5);
        const toggled = st.paused !== prevSt.paused;
        const vol = Math.abs((st.volume || 0) - (prevSt.volume || 0)) > 0.001;
        if (seeked || toggled || vol) showControls();
      }
      prevSt = st;
    } else {
      prevSt = st;
    }

    if (st.video) {
      const changed = library.touchProgress(st.video.id, st.position, st.duration);
      if (st.status === 'idle') {
        library.save();
      } else if (changed && (st.status === 'paused' || Date.now() - lastProgressSave > 4000)) {
        library.save();
        lastProgressSave = Date.now();
      }
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('player:state', st);
    }
    if (ctrlWin && !ctrlWin.isDestroyed()) {
      ctrlWin.webContents.send('player:state', st);
    }
  });
  player.on('key', (key) => handlePlayerKey(key));
  player.on('ended', ({ video, position, duration, completed, reason }) => {
    if (video && video.id) {
      // si terminó, position = duration y touchProgress deja el progreso en 0
      library.touchProgress(video.id, completed ? (duration || 0) : position, duration);
      library.save();
    }
    // Autoavance de la cola: solo cuando el video terminó solo (no al detener ni al cambiar de video)
    if (reason === 'eof' && completed && queue && queue.index < queue.items.length - 1) {
      const cur = queue.items[queue.index];
      if (cur && cur.live) return; // si era un directo, no saltar solo
      queueAdvancePending = true;
      setTimeout(() => {
        if (!queueAdvancePending) return;
        if (!queue || queue.index >= queue.items.length - 1) {
          queueAdvancePending = false;
          return;
        }
        queueStep(1, true);
      }, 200);
    }
  });
  player.on('error', (err) => {
    console.error('[player]', err.message);
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    backgroundColor: '#0a0c11',
    title: 'MatTube',
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file:')) event.preventDefault();
  });
  win.webContents.on('before-input-event', onBeforeInput);
  win.on('leave-full-screen', () => onSystemLeaveFullscreen());
  if (process.env.MATTUBE_DEBUG) {
    win.webContents.on('console-message', (...args) => {
      const d = args[1];
      if (d && typeof d === 'object' && 'message' in d) console.log(`[renderer:${d.level}] ${d.message} (${d.sourceId}:${d.lineNumber})`);
      else console.log('[renderer]', ...args.slice(1).map(String));
    });
    win.webContents.on('did-fail-load', (_e, code, desc, url) => console.log('[did-fail-load]', code, desc, url));
    win.webContents.on('preload-error', (_e, preloadPath, error) => console.log('[preload-error]', preloadPath, error));
    win.webContents.on('render-process-gone', (_e, details) => console.log('[render-process-gone]', JSON.stringify(details)));
  }
  if (process.argv.includes('--dev') || process.env.MATTUBE_DEVTOOLS) win.webContents.openDevTools({ mode: 'detach' });
  win.on('closed', () => {
    mainWindow = null;
    hideControls();
    if (ctrlWin && !ctrlWin.isDestroyed()) ctrlWin.destroy();
    ctrlWin = null;
    if (embedWin && !embedWin.isDestroyed()) embedWin.destroy();
    embedWin = null;
    embedWanted = false;
    embedReady = false;
    playerFull = false;
  });
  mainWindow = win;
}

function init() {
  Menu.setApplicationMenu(null);
  app.setAppUserModelId('com.mattube.app');

  // input.conf de mpv: avisos de teclas para mostrar la barra en pantalla completa.
  // Se escribe en userData porque mpv (proceso externo) no puede leer dentro de app.asar.
  mpvInputConf = path.join(app.getPath('userData'), 'mpv-input.conf');
  try {
    fs.mkdirSync(path.dirname(mpvInputConf), { recursive: true });
    fs.writeFileSync(mpvInputConf, [
      '# Avisos de teclas para MatTube (mpv --input-conf)',
      '# Cualquier tecla sin función propia avisa por script-message; Esc y f se manejan en la app.',
      'UNMAPPED script-message mattube-key unmapped',
      'ESC script-message mattube-key esc',
      'f script-message mattube-key f',
      '',
    ].join('\n'), 'utf8');
  } catch {
    mpvInputConf = null;
  }

  library = new Library(path.join(app.getPath('userData'), 'library.json'));
  google = new GoogleWebSession(app.getPath('userData'), {
    getPlaylist: YT.getPlaylist,
    onProgress: (text) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('google:progress', text);
    },
  });
  player = new Player({
    mpvPath: YT.mpvPath,
    ytdlpPath: YT.ytdlpPath,
    getSettings: () => library.data.settings,
  });
  wirePlayer();
  registerIpc();
  createWindow();
  ensureCtrlWin(); // se precarga oculta para que aparezca al instante en pantalla completa
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(init);
  app.on('window-all-closed', () => {
    app.quit();
  });
  app.on('before-quit', () => {
    try {
      if (player) player.stop();
      if (google) google.closeWindows();
      if (library) library.save();
      if (ctrlWin && !ctrlWin.isDestroyed()) ctrlWin.destroy();
      if (embedWin && !embedWin.isDestroyed()) embedWin.destroy();
    } catch { /* ignore */ }
  });
}
