'use strict';

/* ============================================================
   MatTube Android — interfaz (WebView)
   ============================================================ */

const $ = (s, r = document) => r.querySelector(s);
const qs = new URLSearchParams(location.search);
const IS_TV = qs.get('tv') === '1';
const VERSION = qs.get('ver') || '0.5.20';

const I = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/>',
  subs: '<rect x="3" y="7" width="13" height="10" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>',
  playlist: '<path d="M4 6h12M4 10h12M4 14h7"/><path d="m16 13 5 3-5 3z"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v4h4"/><path d="M12 7v5l3 2"/>',
  settings: '<path d="M4 6h9M18 6h2M4 12h3M12 12h8M4 18h7M16 18h4"/><circle cx="15.5" cy="6" r="2.3"/><circle cx="9.5" cy="12" r="2.3"/><circle cx="13.5" cy="18" r="2.3"/>',
  play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4" width="4.5" height="16" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.2" fill="currentColor" stroke="none"/>',
  next: '<path d="M18 5v14" stroke-width="2.2"/><path d="M4 5v14l11-7z" fill="currentColor" stroke="none"/>',
  prev: '<path d="M6 5v14" stroke-width="2.2"/><path d="M20 5v14L9 12z" fill="currentColor" stroke="none"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.9-3"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.9 3"/><path d="M20 20v-4h-4"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
};

function ic(name, size = 20) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${I[name] || ''}</svg>`;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- puente con Android ----------

let cbSeq = 0;
const cbs = {};
window.__nativeCallback = function (id, json) {
  const cb = cbs[id];
  if (!cb) return;
  delete cbs[id];
  let data;
  try { data = JSON.parse(json); } catch (e) { data = { error: 'Respuesta inválida' }; }
  cb(data);
};
function nativeCall(method, args) {
  return new Promise((resolve) => {
    const id = 'c' + (++cbSeq);
    cbs[id] = resolve;
    try { Android.call(id, method, JSON.stringify(args || {})); }
    catch (e) { delete cbs[id]; resolve({ error: 'No se pudo llamar a Android: ' + e.message }); }
  });
}
function callApi(method, args) {
  return nativeCall(method, args).then((r) => {
    if (r && r.error) throw new Error(r.error);
    return r;
  });
}
function PState() {
  try { return JSON.parse(Android.playerState()); } catch (e) { return { status: 'idle' }; }
}
function PAction(action, arg) {
  try { Android.playerAction(action, arg == null ? '' : (typeof arg === 'string' ? arg : JSON.stringify(arg))); } catch (e) { /* ignore */ }
}

// ---------- almacenamiento local ----------

// maxHeight: 0 = Por defecto (720p estable); o 1080/720/480/360
// autoplay: Reproducción automática (pasa al siguiente y, al final de la cola, vuelve a empezar)
const store = { subs: [], playlists: [], history: [], maxHeight: 0, autoplay: true };
try {
  const saved = JSON.parse(localStorage.getItem('mattube_v1') || '{}');
  if (Array.isArray(saved.subs)) store.subs = saved.subs;
  if (Array.isArray(saved.playlists)) store.playlists = saved.playlists;
  if (Array.isArray(saved.history)) store.history = saved.history;
  if (typeof saved.maxHeight === 'number') store.maxHeight = saved.maxHeight;
  if (typeof saved.autoplay === 'boolean') store.autoplay = saved.autoplay;
} catch (e) { /* ignore */ }
function save() {
  try { localStorage.setItem('mattube_v1', JSON.stringify({ subs: store.subs, playlists: store.playlists, history: store.history, maxHeight: store.maxHeight, autoplay: store.autoplay })); } catch (e) { /* ignore */ }
}
// Preferencias nativas (las comparte con el reproductor nativo y sus Ajustes)
function syncPrefs() {
  try {
    const p = JSON.parse(Android.getPrefs());
    if (p && typeof p.maxHeight === 'number') store.maxHeight = p.maxHeight;
    if (p && typeof p.autoplay === 'boolean') store.autoplay = p.autoplay;
  } catch (e) { /* ignore */ }
}

// ---------- cuenta de Google (OAuth dispositivo + YouTube Data API) ----------
const G = { status: null, login: null, busy: false, error: '', loginSeq: 0 };

async function googleRefreshStatus() {
  try { G.status = await callApi('googleStatus', {}); } catch (e) { /* ignore */ }
  return G.status;
}

async function syncGoogle(opts) {
  opts = opts || {};
  if (G.busy) throw new Error('Ya hay una sincronización en curso.');
  G.busy = true;
  try {
    if (!opts.silent) toast('Sincronizando con YouTube…', '', 2200);
    const res = await callApi('googleSync', {});
    // Playlists traídas de YouTube (reemplazan a las de Google anteriores; se conservan las guardadas a mano)
    const pls = (res.playlists || []).map((p) => ({
      url: p.url || ('https://www.youtube.com/playlist?list=' + p.id),
      name: p.name || 'Playlist',
      uploader: p.uploader || '',
      count: Number(p.count) || (p.items ? p.items.length : 0),
      thumbnail: p.thumbnail || '',
      items: (p.items || []).map((v) => ({
        id: v.id,
        title: v.title || '',
        uploader: v.uploader || '',
        thumbnail: v.thumbnail || thumbOf(v),
        duration: Number(v.duration) || 0,
        views: Number(v.views) || 0,
        live: !!v.live,
        url: v.url || ('https://www.youtube.com/watch?v=' + v.id),
      })),
      next: '',
      savedAt: Date.now(),
      google: true,
    }));
    const freshUrls = new Set(pls.map((p) => p.url));
    store.playlists = pls.concat(store.playlists.filter((p) => !p.google && !freshUrls.has(p.url)));
    // Suscripciones
    const subs = (res.subscriptions || []).map((s) => ({
      id: s.id,
      name: s.name || 'Canal',
      url: s.url || ('https://www.youtube.com/channel/' + s.id),
      thumbnail: s.thumbnail || '',
      google: true,
    }));
    const freshSubIds = new Set(subs.map((s) => s.id));
    store.subs = subs.concat(store.subs.filter((s) => !s.google && !freshSubIds.has(s.id)));
    save();
    const st = res.stats || {};
    const lastStats = (st.playlists || 0) + ' playlists · ' + (st.videos || 0) + ' videos · ' + (st.subscriptions || 0) + ' suscripciones';
    G.status = Object.assign({}, G.status || {}, { signedIn: true, configured: true, account: res.account || '', lastSync: Date.now(), lastStats: lastStats });
    return res;
  } finally {
    G.busy = false;
  }
}

async function syncGoogleFromSettings() {
  if (G.busy) return;
  try {
    const p = syncGoogle({ silent: false });
    await renderSettings($('#view'));
    const res = await p;
    const st = res.stats || {};
    toast('Actualizado: ' + (st.playlists || 0) + ' playlists, ' + (st.videos || 0) + ' videos y ' + (st.subscriptions || 0) + ' suscripciones', 'ok', 3200);
  } catch (e) {
    toast(e.message || String(e), 'error', 5000);
  }
  await renderSettings($('#view'));
}

async function syncGoogleFromPlaylists() {
  if (!G.status || !G.status.signedIn) { toast('Inicia sesión en Ajustes → Cuenta de Google', '', 3000); go({ name: 'settings' }); return; }
  if (G.busy) return;
  const btn = $('#g-sync-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Sincronizando…'; }
  try {
    const res = await syncGoogle({ silent: true });
    const st = res.stats || {};
    toast('Actualizado: ' + (st.playlists || 0) + ' playlists y ' + (st.subscriptions || 0) + ' suscripciones', 'ok', 3000);
  } catch (e) {
    toast(e.message || String(e), 'error', 5000);
  }
  if (S.view.name === 'playlists') renderPlaylists($('#view'));
}

async function googleLogin(mode) {
  try {
    G.error = '';
    const r = await callApi('googleLoginStart', { mode: mode || 'web' });
    const token = ++G.loginSeq;
    G.login = { userCode: r.userCode || '', verificationUrl: r.verificationUrl || '', webview: !!r.webview, expiresIn: r.expiresIn || 600 };
    await renderSettings($('#view'));
    callApi('googleLoginWait', {}).then(async (w) => {
      if (token !== G.loginSeq || !G.login) return;
      G.login = null;
      if (w && w.cancelled) { await renderSettings($('#view')); return; }
      G.status = Object.assign({}, G.status || {}, { signedIn: true, configured: true, account: (G.status && G.status.account) || 'Cuenta de Google' });
      toast('Sesión iniciada. Trayendo tus playlists de YouTube…', 'ok', 2800);
      try {
        const p = syncGoogle({ silent: true });
        await renderSettings($('#view'));
        const res = await p;
        const st = res.stats || {};
        toast('Listo: ' + (st.playlists || 0) + ' playlists, ' + (st.videos || 0) + ' videos y ' + (st.subscriptions || 0) + ' suscripciones', 'ok', 3600);
      } catch (e) {
        toast('Sesión iniciada, pero falló la sincronización: ' + (e.message || e), 'error', 6000);
      }
      await renderSettings($('#view'));
    }).catch(async (e) => {
      if (token !== G.loginSeq) return;
      G.login = null;
      G.error = e.message || String(e);
      toast('No se pudo iniciar sesión: ' + G.error, 'error', 6000);
      await renderSettings($('#view'));
    });
  } catch (e) {
    G.error = e.message || String(e);
    toast(G.error, 'error', 6000);
    await renderSettings($('#view'));
  }
}

async function cancelGoogleLogin() {
  G.loginSeq++;
  G.login = null;
  try { await callApi('googleLoginCancel', {}); } catch (e) { /* ignore */ }
  await renderSettings($('#view'));
}

function openGoogleUrl() {
  if (!G.login || !G.login.verificationUrl) return;
  try { Android.openUrl(G.login.verificationUrl); } catch (e) { toast(G.login.verificationUrl, '', 4000); }
}

async function googleLogout() {
  try { await callApi('googleLogout', {}); } catch (e) { /* ignore */ }
  G.error = '';
  G.status = null;
  await googleRefreshStatus();
  toast('Sesión de Google cerrada. Tus playlists y suscripciones siguen guardadas.', '', 3600);
  await renderSettings($('#view'));
}

function googleCardHtml() {
  const gs = G.status || {};
  if (G.login && G.login.webview) {
    return '<div class="card google-card">' +
      '<div class="g-title">Iniciar sesión con Google</div>' +
      '<p class="g-text">Se abrió la página de inicio de sesión de Google. Elige tu cuenta y escribe tu contraseña (y el código de verificación si te lo pide Google); al terminar volverás a MatTube.</p>' +
      '<p class="g-text muted">Esperando a que completes el inicio de sesión…</p>' +
      '<div class="g-actions"><button class="btn small" onclick="cancelGoogleLogin()">Cancelar</button></div>' +
      (G.error ? '<p class="g-err">' + esc(G.error) + '</p>' : '') + '</div>';
  }
  if (G.login && G.login.userCode) {
    const url = String(G.login.verificationUrl || 'https://www.google.com/device');
    const shown = url.replace(/^https?:\/\//, '');
    return '<div class="card google-card">' +
      '<div class="g-title">Inicia sesión en Google</div>' +
      '<p class="g-text">1. Abre <b>' + esc(shown) + '</b> en tu teléfono u otro dispositivo.<br>2. Escribe este código:</p>' +
      '<div class="g-code">' + esc(G.login.userCode) + '</div>' +
      '<p class="g-text" style="margin-top:-4px">Si Google avisa «No verificó esta app»: pulsa <b>Configuración avanzada</b> → <b>Ir a MatTube (no seguro)</b> y luego <b>Permitir</b>.</p>' +
      '<p class="g-text muted">Esperando que confirmes el acceso en Google…</p>' +
      '<div class="g-actions"><button class="btn primary" onclick="openGoogleUrl()">Abrir ' + esc(shown) + '</button>' +
      '<button class="btn small" onclick="cancelGoogleLogin()">Cancelar</button></div>' +
      (G.error ? '<p class="g-err">' + esc(G.error) + '</p>' : '') + '</div>';
  }
  if (gs.signedIn) {
    const stats = gs.lastStats ? '<div class="note" style="margin:2px 0 0">' + esc(gs.lastStats) + '</div>' : '';
    return '<div class="card google-card">' +
      '<div class="g-title">Cuenta de Google</div>' +
      '<p class="g-text">Sesión iniciada como <b>' + esc(gs.account || 'Tu cuenta') + '</b>.</p>' + stats +
      '<div class="g-actions"><button class="btn primary" id="g-sync-btn" onclick="syncGoogleFromSettings()"' + (G.busy ? ' disabled' : '') + '>' + ic('sync', 16) + (G.busy ? ' Sincronizando…' : ' Actualizar desde YouTube') + '</button>' +
      '<button class="btn small danger" onclick="googleLogout()">Cerrar sesión</button></div>' +
      '<p class="note" style="margin-top:9px">Trae tus playlists (incluidas «Ver más tarde» y las guardadas de otros canales) y tus suscripciones de YouTube. La sesión se guarda en este dispositivo.</p></div>';
  }
  return '<div class="card google-card">' +
    '<div class="g-title">Cuenta de Google</div>' +
    '<p class="g-text">Inicia sesión con tu cuenta de Google, como en la versión de escritorio, para traer tus playlists (incluidas «Ver más tarde» y las guardadas de otros canales) y tus suscripciones de YouTube. Tus datos quedan guardados en este dispositivo.</p>' +
    '<div class="g-actions"><button class="btn primary" onclick="googleLogin()">Iniciar sesión con Google</button>' +
    '<button class="btn small" onclick="googleLogin(\'device\')">Usar código de Google</button></div>' +
    (G.error ? '<p class="g-err">' + esc(G.error) + '</p>' : '') + '</div>';
}

// ---------- formato ----------

function fmtDur(sec) {
  let s = Math.max(0, Math.floor(Number(sec) || 0));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (x) => String(x).padStart(2, '0');
  return hh > 0 ? hh + ':' + p(mm) + ':' + p(ss) : mm + ':' + p(ss);
}
function fmtViews(n) {
  n = Number(n) || 0;
  try { return new Intl.NumberFormat('es', { notation: 'compact', maximumFractionDigits: 1 }).format(n) + ' vistas'; }
  catch (e) { return n + ' vistas'; }
}
function thumbOf(v) {
  if (v && v.thumbnail) return v.thumbnail;
  if (v && v.id) return 'https://i.ytimg.com/vi/' + v.id + '/mqdefault.jpg';
  return '';
}
function toast(msg, type = '', ms = 3200) {
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; setTimeout(() => t.remove(), 320); }, ms);
}
function errorHtml(msg) {
  return '<div class="error-box"><h2>Algo salió mal</h2><p>' + esc(msg) + '</p><button class="btn" onclick="back()">Volver</button></div>';
}
function spinnerHtml() { return '<div class="spinner"></div>'; }

// ---------- navegación ----------

const S = {
  view: { name: 'home' },
  stack: [],
  results: [], searchNext: '', searchQuery: '',
  video: null, videoItems: [],
  channel: null,
  playlist: null,
};
const NAVS = [
  ['home', 'Inicio', 'home'],
  ['subs', 'Suscripciones', 'subs'],
  ['playlists', 'Playlists', 'playlist'],
  ['history', 'Historial', 'history'],
  ['settings', 'Ajustes', 'settings'],
];
function buildNav() {
  const mkSide = (n) => '<button class="nav-item" data-nav="' + n[0] + '" onclick="go({name:\'' + n[0] + '\'})">' + ic(n[2], 19) + '<span>' + n[1] + '</span></button>';
  const mkBottom = (n) => '<button data-nav="' + n[0] + '" onclick="go({name:\'' + n[0] + '\'})">' + ic(n[2], 21) + '<span class="lbl">' + n[1] + '</span></button>';
  $('#sidenav').innerHTML = NAVS.map(mkSide).join('') +
    '<button class="nav-item" onclick="closeApp()">' + ic('close', 19) + '<span>Cerrar</span></button>';
  $('#bottomnav').innerHTML = NAVS.map(mkBottom).join('') +
    '<button onclick="closeApp()">' + ic('close', 21) + '<span class="lbl">Cerrar</span></button>';
}
function closeApp() {
  try { Android.closeApp(); }
  catch (e) { try { window.close(); } catch (e2) { /* ignore */ } }
}
function updateNav() {
  const map = { home: 'home', subs: 'subs', playlists: 'playlists', playlist: 'playlists', history: 'history', settings: 'settings' };
  const active = map[S.view.name] || '';
  document.querySelectorAll('[data-nav]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-nav') === active));
}
function go(view, push = true) {
  if (push) { S.stack.push(S.view); if (S.stack.length > 40) S.stack.shift(); }
  S.view = view;
  render();
  const v = $('#view'); if (v) v.scrollTop = 0;
}
function back() {
  if (S.stack.length) { S.view = S.stack.pop(); render(); return true; }
  if (S.view.name !== 'home') { S.view = { name: 'home' }; render(); return true; }
  return false;
}
window.__handleBack = function () { return back(); };

async function render() {
  const v = S.view;
  document.body.classList.toggle('no-nav', v.name === 'video');
  updateNav();
  const view = $('#view');
  const fn = { home: renderHome, search: renderSearch, video: renderVideo, channel: renderChannel, playlist: renderPlaylist, subs: renderSubs, playlists: renderPlaylists, history: renderHistory, settings: renderSettings }[v.name] || renderHome;
  try { await fn(view, v); }
  catch (e) { view.innerHTML = errorHtml(e.message || String(e)); }
}

// ---------- tarjetas ----------

function cardHtml(v, click) {
  let badge = '';
  if (v.live) badge = '<span class="badge live">EN VIVO</span>';
  else if (v.duration) badge = '<span class="badge">' + fmtDur(v.duration) + '</span>';
  const meta = [];
  if (v.uploader) meta.push(v.uploader);
  if (v.views) meta.push(fmtViews(v.views));
  else if (v.subs) meta.push(fmtViews(v.subs).replace('vistas', 'suscriptores'));
  if (v.count) meta.push(v.count + ' videos');
  return '<button class="card' + (v.unavailable ? ' unavailable' : '') + '" onclick="' + click + '">' +
    '<div class="thumb"><img src="' + esc(thumbOf(v)) + '" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'">' + badge + '</div>' +
    '<div class="card-info"><div class="card-title">' + esc(v.title || '') + '</div>' +
    (meta.length ? '<div class="card-meta">' + esc(meta.join(' · ')) + '</div>' : '') +
    '</div></button>';
}

// ---------- cola / historial ----------

function toQueueItem(v) {
  const url = v.url && String(v.url).indexOf('http') === 0 ? v.url : ('https://www.youtube.com/watch?v=' + (v.id || ''));
  return { id: v.id || '', title: v.title || '', channel: v.uploader || v.channel || '', thumbnail: thumbOf(v), url: url, duration: Number(v.duration || 0), live: !!v.live };
}
function itemFromInfo(info) {
  return { id: info.id, title: info.title, uploader: info.uploader, thumbnail: info.thumbnail, duration: info.duration, url: 'https://www.youtube.com/watch?v=' + info.id, live: info.live };
}
function addHistory(v) {
  if (!v) return;
  const id = v.id || '';
  if (!id) return;
  store.history = store.history.filter((x) => x.id !== id);
  store.history.unshift({ id: id, title: v.title || '', uploader: v.uploader || '', thumbnail: thumbOf(v), duration: Number(v.duration || 0), url: v.url && String(v.url).indexOf('http') === 0 ? v.url : ('https://www.youtube.com/watch?v=' + id), watchedAt: Date.now() });
  if (store.history.length > 120) store.history.length = 120;
  save();
}
function playItems(items, index) {
  if (!items || !items.length) return;
  index = Math.max(0, Math.min(Number(index) || 0, items.length - 1));
  addHistory(items[index]);
  const q = items.map(toQueueItem);
  PAction('play', { items: q, index: index });
}

// ---------- inicio ----------

function renderHome(view) {
  const chips = ['Música', 'Noticias', 'Documentales', 'Ciencia', 'Cocina', 'Gaming', 'Programación'];
  let html = '<div class="hero"><h1>Bienvenido a <em>MatTube</em></h1><p>YouTube sin anuncios, con reproducción en segundo plano y pantalla apagada. v' + esc(VERSION) + '</p></div>';
  html += '<div class="chip-row">' + chips.map((c) => '<button class="chip" onclick="doSearch(\'' + c + '\')">' + c + '</button>').join('') + '</div>';
  if (store.history.length) {
    html += '<div class="section-title">Seguir viendo</div><div class="grid">' + store.history.slice(0, 6).map((h, i) => cardHtml(h, 'openHistory(' + i + ')')).join('') + '</div>';
  }
  if (store.subs.length) {
    html += '<div class="section-title">Tus suscripciones</div><div class="hlist">' + store.subs.map((c, i) => '<button class="hchan" onclick="openSub(' + i + ')">' + (c.thumbnail ? '<img src="' + esc(c.thumbnail) + '" alt="">' : '<div class="avatar">' + esc((c.name || '?')[0].toUpperCase()) + '</div>') + '<span>' + esc(c.name) + '</span></button>').join('') + '</div>';
  }
  if (!store.history.length && !store.subs.length) {
    html += '<p class="note">Busca arriba o toca una categoría para empezar. Entra a un video y pulsa “Suscribirse” para seguir canales (se guardan en este dispositivo).</p>';
  }
  view.innerHTML = html;
}

// ---------- búsqueda ----------

function doSearch(q) {
  q = String(q || '').trim();
  if (!q) return;
  const input = $('#q');
  if (input) { input.value = q; if (IS_TV) input.blur(); }
  go({ name: 'search', params: { q: q } });
}
async function renderSearch(view, v) {
  const q = v.params.q;
  S.searchQuery = q;
  view.innerHTML = '<div class="page-head"><div><h1>Resultados</h1><div class="sub">“' + esc(q) + '”</div></div></div>' + spinnerHtml();
  let r;
  try { r = await callApi('search', { q: q }); }
  catch (e) { view.innerHTML = errorHtml(e.message || String(e)); return; }
  S.results = r.items || [];
  S.searchNext = r.next || '';
  drawSearch();
}
function drawSearch() {
  const view = $('#view');
  const items = S.results;
  let html = '<div class="page-head"><div><h1>Resultados</h1><div class="sub">“' + esc(S.searchQuery) + '” · ' + items.length + ' resultados</div></div></div>';
  if (!items.length) html += '<div class="empty"><h2>Sin resultados</h2><p>Prueba con otras palabras.</p></div>';
  else html += '<div class="grid">' + items.map((it, i) => {
    if (it.type === 'video') return cardHtml(it, 'openResult(' + i + ')');
    if (it.type === 'channel') return cardHtml({ title: it.title, thumbnail: it.thumbnail, uploader: 'Canal', subs: it.subs, id: '' }, 'openResult(' + i + ')');
    if (it.type === 'playlist') return cardHtml({ title: it.title, thumbnail: it.thumbnail, uploader: 'Playlist · ' + (it.uploader || ''), count: it.count, id: '' }, 'openResult(' + i + ')');
    return '';
  }).join('') + '</div>';
  if (S.searchNext) html += '<div style="text-align:center;margin-top:16px"><button class="btn" id="more-btn" onclick="loadMoreResults()">Cargar más</button></div>';
  view.innerHTML = html;
}
function openResult(i) {
  const it = S.results[i];
  if (!it) return;
  if (it.type === 'video') go({ name: 'video', params: { url: it.url, seed: it } });
  else if (it.type === 'channel') go({ name: 'channel', params: { url: it.url } });
  else if (it.type === 'playlist') go({ name: 'playlist', params: { url: it.url } });
}
async function loadMoreResults() {
  const btn = $('#more-btn'); if (!btn || !S.searchNext) return;
  btn.disabled = true; btn.textContent = 'Cargando…';
  try {
    const r = await callApi('next', { key: S.searchNext });
    S.results = S.results.concat(r.items || []);
    S.searchNext = r.next || '';
    drawSearch();
  } catch (e) { toast(e.message || String(e), 'error'); btn.disabled = false; btn.textContent = 'Cargar más'; }
}

// ---------- video ----------

async function renderVideo(view, v) {
  const url = v.params.url;
  view.innerHTML = spinnerHtml();
  let info;
  try { info = await callApi('video', { url: url }); }
  catch (e) { view.innerHTML = errorHtml(e.message || String(e)); return; }
  S.video = info;
  S.videoItems = [itemFromInfo(info)].concat((info.related || []).map((r) => ({ id: r.id, title: r.title, uploader: r.uploader, thumbnail: r.thumbnail, duration: r.duration, views: r.views, live: r.live, url: r.url })));
  drawVideo();
}
function drawVideo() {
  const info = S.video;
  if (!info) return;
  const view = $('#view');
  const st = PState();
  const isCur = st.id === info.id && st.status !== 'idle';
  const sub = isSubscribed(info.channelId);
  let html = '<div class="video-head">' +
    '<div class="thumb"><img src="' + esc(info.thumbnail || thumbOf(info)) + '" alt="" onerror="this.style.visibility=\'hidden\'">' +
    (info.live ? '<span class="badge live">EN VIVO</span>' : info.duration ? '<span class="badge">' + fmtDur(info.duration) + '</span>' : '') + '</div>' +
    '<div style="min-width:0;flex:1 1 auto"><h1 class="video-title">' + esc(info.title) + '</h1>' +
    '<div class="meta-row">' + (info.views ? '<span>' + fmtViews(info.views) + '</span>' : '') + (info.live ? '<span>● EN VIVO</span>' : '') + '</div></div></div>';
  html += '<div class="play-row">' + (isCur
    ? '<button class="btn primary" onclick="PAction(\'open\')">' + ic('play', 18) + ' Abrir reproductor</button>'
    : '<button class="btn primary" onclick="playCurrentVideo()">' + ic('play', 18) + ' Reproducir</button>') + '</div>';
  html += '<div class="chan-row"><div class="avatar">' + esc((info.uploader || '?')[0].toUpperCase()) + '</div>' +
    '<div class="name" onclick="goChannelFromVideo()">' + esc(info.uploader) + '</div>' +
    '<button class="btn small ' + (sub ? 'good' : '') + '" onclick="toggleSubFromVideo()">' + (sub ? ic('check', 15) + ' Siguiendo' : ic('plus', 15) + ' Suscribirse') + '</button></div>';
  if (info.related && info.related.length) {
    html += '<div class="section-title">Relacionados</div><div class="grid">' + info.related.map((r, i) => cardHtml(r, 'openRelated(' + i + ')')).join('') + '</div>';
  }
  view.innerHTML = html;
}
function playCurrentVideo() { playItems(S.videoItems, 0); }
function openRelated(i) {
  const r = S.videoItems[i + 1];
  if (!r) return;
  go({ name: 'video', params: { url: 'https://www.youtube.com/watch?v=' + r.id, seed: r } });
}
function goChannelFromVideo() {
  if (S.video && S.video.uploaderUrl) go({ name: 'channel', params: { url: S.video.uploaderUrl } });
}
function toggleSubFromVideo() {
  const i = S.video; if (!i) return;
  toggleSub({ id: i.channelId, name: i.uploader, url: i.uploaderUrl, thumbnail: '' });
  drawVideo();
}

// ---------- suscripciones ----------

function isSubscribed(channelId) { return !!(channelId && store.subs.some((s) => s.id === channelId)); }
function toggleSub(ch) {
  if (!ch || !ch.id) { toast('No se pudo identificar el canal', 'error'); return; }
  const i = store.subs.findIndex((s) => s.id === ch.id);
  if (i >= 0) { store.subs.splice(i, 1); toast('Dejaste de seguir ' + (ch.name || 'el canal'), '', 2000); }
  else { store.subs.unshift({ id: ch.id, name: ch.name || 'Canal', url: ch.url || '', thumbnail: ch.thumbnail || '' }); toast('Te suscribiste a ' + (ch.name || 'el canal'), 'ok', 2000); }
  save();
}
function toggleSubChannel() {
  const d = S.channel && S.channel.data; if (!d) return;
  toggleSub({ id: d.id, name: d.name, url: d.url || S.channel.url, thumbnail: d.avatar || '' });
  drawChannel();
}
function openSub(i) {
  const s = store.subs[i]; if (!s) return;
  go({ name: 'channel', params: { url: s.url || ('https://www.youtube.com/channel/' + s.id) } });
}
function removeSub(i) { store.subs.splice(i, 1); save(); render(); }
function renderSubs(view) {
  let html = '<div class="page-head"><h1>Suscripciones</h1></div>';
  html += '<form class="input-row" onsubmit="addSubSubmit(event)"><input id="sub-url" placeholder="Enlace del canal: youtube.com/@nombre o /channel/UC…" spellcheck="false"><button class="btn primary" type="submit">Seguir</button></form>';
  if (store.subs.length) {
    html += store.subs.map((s, i) => '<div class="row"><div class="avatar" style="width:40px;height:40px;font-size:16px">' + esc((s.name || '?')[0].toUpperCase()) + '</div><div class="grow" onclick="openSub(' + i + ')"><div class="rt">' + esc(s.name) + '</div><div class="rs">Suscripción guardada en este dispositivo</div></div><button class="btn small danger" onclick="removeSub(' + i + ')">Quitar</button></div>').join('');
  } else {
    html += '<div class="empty"><h2>Todavía no sigues canales</h2><p>Pega arriba el enlace de un canal, o entra a un video y pulsa “Suscribirse”.</p></div>';
  }
  view.innerHTML = html;
}
async function addSubSubmit(ev) {
  ev.preventDefault();
  const inp = $('#sub-url'); const url = inp.value.trim(); if (!url) return;
  const btn = ev.target.querySelector('button'); btn.disabled = true; btn.textContent = 'Buscando…';
  try {
    const r = await callApi('resolve', { url: url });
    if (r.type !== 'channel') throw new Error('Ese enlace no es un canal de YouTube.');
    const ch = await callApi('channel', { url: r.url });
    if (!ch.id) throw new Error('No se pudo identificar el canal.');
    if (!isSubscribed(ch.id)) { store.subs.unshift({ id: ch.id, name: ch.name || 'Canal', url: ch.url || r.url, thumbnail: ch.avatar || '' }); save(); toast('Ahora sigues a ' + ch.name, 'ok', 2200); }
    else toast('Ya sigues a ese canal', '', 2000);
    go({ name: 'channel', params: { url: ch.url || r.url } });
  } catch (e) { toast(e.message || String(e), 'error'); btn.disabled = false; btn.textContent = 'Seguir'; }
}

// ---------- canal ----------

async function renderChannel(view, v) {
  view.innerHTML = spinnerHtml();
  let r;
  try { r = await callApi('channel', { url: v.params.url }); }
  catch (e) { view.innerHTML = errorHtml(e.message || String(e)); return; }
  S.channel = { url: v.params.url, data: r, items: (r.items || []), next: r.next || '' };
  drawChannel();
}
function drawChannel() {
  const c = S.channel; if (!c) return;
  const d = c.data;
  const view = $('#view');
  const sub = isSubscribed(d.id || '');
  let html = '<div class="channel-header">' +
    (d.avatar ? '<img class="avatar big" src="' + esc(d.avatar) + '" alt="">' : '<div class="avatar big">' + esc((d.name || '?')[0].toUpperCase()) + '</div>') +
    '<div style="min-width:0;flex:1 1 180px"><h1>' + esc(d.name) + '</h1><div class="sub">' + (d.subs ? fmtViews(d.subs).replace('vistas', 'suscriptores') + ' · ' : '') + c.items.length + ' videos</div></div>' +
    '<button class="btn small ' + (sub ? 'good' : 'primary') + '" onclick="toggleSubChannel()">' + (sub ? ic('check', 15) + ' Siguiendo' : ic('plus', 15) + ' Suscribirse') + '</button></div>';
  html += c.items.length ? '<div class="grid">' + c.items.map((it, i) => cardHtml(it, 'openChannelItem(' + i + ')')).join('') + '</div>' : '<div class="empty"><h2>Sin videos</h2></div>';
  if (c.next) html += '<div style="text-align:center;margin-top:16px"><button class="btn" id="more-btn" onclick="moreChannel()">Cargar más</button></div>';
  view.innerHTML = html;
}
function openChannelItem(i) {
  const it = S.channel.items[i]; if (!it) return;
  go({ name: 'video', params: { url: it.url || ('https://www.youtube.com/watch?v=' + it.id), seed: it } });
}
async function moreChannel() {
  const c = S.channel; const btn = $('#more-btn'); if (!c || !c.next || !btn) return;
  btn.disabled = true; btn.textContent = 'Cargando…';
  try {
    const r = await callApi('next', { key: c.next });
    c.items = c.items.concat(r.items || []);
    c.next = r.next || '';
    drawChannel();
  } catch (e) { toast(e.message || String(e), 'error'); btn.disabled = false; btn.textContent = 'Cargar más'; }
}

// ---------- playlists ----------

async function renderPlaylists(view) {
  if (!G.status) await googleRefreshStatus();
  const signed = !!(G.status && G.status.signedIn);
  const action = signed
    ? '<button class="btn small" id="g-sync-btn" onclick="syncGoogleFromPlaylists()"' + (G.busy ? ' disabled' : '') + '>' + ic('sync', 15) + ' Actualizar desde YouTube</button>'
    : '<button class="btn small" onclick="go({name:\'settings\'})">' + ic('sync', 15) + ' Cuenta de Google</button>';
  let html = '<div class="page-head"><h1>Playlists</h1><div class="head-actions">' + action + '</div></div>';
  html += '<form class="input-row" onsubmit="addPlaylistSubmit(event)"><input id="pl-url" placeholder="Pega un enlace de playlist de YouTube" spellcheck="false"><button class="btn primary" type="submit">Agregar</button></form>';
  if (store.playlists.length) {
    html += '<div class="grid">' + store.playlists.map((p, i) => cardHtml({ title: p.name || 'Playlist', thumbnail: p.thumbnail || '', uploader: (p.google ? 'YouTube · ' : '') + (p.uploader || '') + ' · ' + ((p.items && p.items.length) || 0) + ' videos' }, 'openSavedPl(' + i + ')')).join('') + '</div>';
  } else {
    html += '<div class="empty"><h2>Sin playlists guardadas</h2><p>Inicia sesión con tu Cuenta de Google en Ajustes para traer tus playlists de YouTube, o pega arriba el enlace de una playlist pública.</p></div>';
  }
  html += '<p class="note">' + (signed
    ? 'Playlists de tu cuenta de YouTube (incluidas «Ver más tarde» y las guardadas de otros canales) y playlists guardadas en este dispositivo. Pulsa «Actualizar desde YouTube» para traer cambios.'
    : 'Conecta tu Cuenta de Google en Ajustes para traer tus playlists y suscripciones de YouTube. También puedes guardar playlists pegando su enlace.') + '</p>';
  view.innerHTML = html;
}
async function addPlaylistSubmit(ev) {
  ev.preventDefault();
  const inp = $('#pl-url'); const url = inp.value.trim(); if (!url) return;
  const btn = ev.target.querySelector('button'); btn.disabled = true; btn.textContent = 'Leyendo…';
  try {
    const r = await callApi('resolve', { url: url });
    if (r.type !== 'playlist') throw new Error('Ese enlace no es una playlist.');
    go({ name: 'playlist', params: { url: r.url } });
  } catch (e) { toast(e.message || String(e), 'error'); btn.disabled = false; btn.textContent = 'Agregar'; }
}
function openSavedPl(i) {
  const p = store.playlists[i]; if (!p) return;
  go({ name: 'playlist', params: { local: i } });
}
function removeSavedPl(i) { store.playlists.splice(i, 1); save(); render(); }
async function renderPlaylist(view, v) {
  const p = v.params;
  if (p.local != null) {
    const sp = store.playlists[p.local];
    if (!sp) { view.innerHTML = errorHtml('Playlist no encontrada'); return; }
    S.playlist = { url: sp.url, data: { name: sp.name, uploader: sp.uploader, count: sp.count, thumbnail: sp.thumbnail }, items: sp.items || [], next: sp.next || '' };
    drawPlaylist();
    return;
  }
  view.innerHTML = spinnerHtml();
  let r;
  try { r = await callApi('playlist', { url: p.url }); }
  catch (e) { view.innerHTML = errorHtml(e.message || String(e)); return; }
  S.playlist = { url: p.url, data: r, items: (r.items || []), next: r.next || '' };
  drawPlaylist();
}
function drawPlaylist() {
  const pl = S.playlist; if (!pl) return;
  const d = pl.data || {};
  const view = $('#view');
  const saved = store.playlists.some((x) => x.url === pl.url);
  const cur = PState();
  let html = '<div class="page-head"><div><h1>' + esc(d.name || 'Playlist') + '</h1><div class="sub">' + esc(d.uploader || '') + ' · ' + pl.items.length + (d.count ? ' de ' + d.count : '') + ' videos</div></div>' +
    '<div class="head-actions">' +
    (pl.items.length ? '<button class="btn small primary" onclick="playAllPlaylist()">' + ic('play', 16) + ' Reproducir todo</button>' : '') +
    '<button class="btn small ' + (saved ? 'good' : '') + '" onclick="toggleSavePlaylist()">' + (saved ? ic('check', 15) + ' Guardada' : ic('plus', 15) + ' Guardar') + '</button></div></div>';
  if (pl.items.length) {
    html += pl.items.map((it, i) => {
      const active = cur.status && cur.status !== 'idle' && cur.id === it.id;
      return '<button class="pl-item' + (active ? ' active' : '') + '" onclick="openPlItem(' + i + ')">' +
        '<span class="n">' + (active ? ic('play', 14) : (i + 1)) + '</span>' +
        '<span class="pi"><span class="pt">' + esc(it.title || '') + '</span><span class="ps">' + esc(it.uploader || '') + '</span></span>' +
        '<span class="d">' + (it.duration ? fmtDur(it.duration) : '') + '</span></button>';
    }).join('');
  } else {
    html += '<div class="empty"><h2>Esta playlist no tiene videos disponibles</h2><p>Puede ser privada o estar vacía.</p></div>';
  }
  if (pl.next) html += '<div style="text-align:center;margin-top:14px"><button class="btn" id="more-btn" onclick="morePlaylist()">Cargar más</button></div>';
  view.innerHTML = html;
}
function playAllPlaylist() {
  const pl = S.playlist; if (!pl || !pl.items.length) return;
  playItems(pl.items.map((it) => ({ ...it, url: it.url || ('https://www.youtube.com/watch?v=' + it.id) })), 0);
}
function openPlItem(i) {
  const pl = S.playlist; if (!pl) return;
  playItems(pl.items.map((it) => ({ ...it, url: it.url || ('https://www.youtube.com/watch?v=' + it.id) })), i);
  drawPlaylist();
}
function toggleSavePlaylist() {
  const pl = S.playlist; if (!pl) return;
  const d = pl.data || {};
  const idx = store.playlists.findIndex((x) => x.url === pl.url);
  if (idx >= 0) { store.playlists.splice(idx, 1); toast('Playlist quitada', '', 2000); }
  else { store.playlists.unshift({ url: pl.url, name: d.name || 'Playlist', uploader: d.uploader || '', count: d.count || 0, thumbnail: d.thumbnail || '', items: pl.items, next: pl.next || '', savedAt: Date.now() }); toast('Playlist guardada', 'ok', 2000); }
  save();
  drawPlaylist();
}
async function morePlaylist() {
  const pl = S.playlist; const btn = $('#more-btn'); if (!pl || !pl.next || !btn) return;
  btn.disabled = true; btn.textContent = 'Cargando…';
  try {
    const r = await callApi('next', { key: pl.next });
    pl.items = pl.items.concat(r.items || []);
    pl.next = r.next || '';
    const idx = store.playlists.findIndex((x) => x.url === pl.url);
    if (idx >= 0) { store.playlists[idx].items = pl.items; store.playlists[idx].next = pl.next; save(); }
    drawPlaylist();
  } catch (e) { toast(e.message || String(e), 'error'); btn.disabled = false; btn.textContent = 'Cargar más'; }
}

// ---------- historial ----------

function renderHistory(view) {
  let html = '<div class="page-head"><h1>Historial</h1>' + (store.history.length ? '<div class="head-actions"><button class="btn small danger" onclick="clearHistory()">Vaciar</button></div>' : '') + '</div>';
  if (store.history.length) {
    html += '<div class="grid">' + store.history.map((h, i) => cardHtml(h, 'openHistory(' + i + ')')).join('') + '</div>';
  } else {
    html += '<div class="empty"><h2>Sin historial</h2><p>Lo que reproduzcas va a aparecer aquí.</p></div>';
  }
  view.innerHTML = html;
}
function openHistory(i) {
  const h = store.history[i]; if (!h) return;
  go({ name: 'video', params: { url: h.url || ('https://www.youtube.com/watch?v=' + h.id), seed: h } });
}
function clearHistory() { store.history = []; save(); render(); toast('Historial vaciado', '', 1800); }

// ---------- ajustes ----------

async function renderSettings(view) {
  syncPrefs();
  await googleRefreshStatus();
  let html = '<div class="page-head"><div><h1>Ajustes</h1><div class="sub">MatTube v' + esc(VERSION) + ' · Android</div></div></div>';
  html += '<div class="settings-row"><div><div style="font-weight:600">Calidad de video</div><div class="note" style="margin:2px 0 0">Por defecto usa 720p estable y no cambia de resolución durante la reproducción, así no se pausa al iniciar (recomendada). También puedes fijar 1080p, 720p, 480p o 360p. Se aplica al próximo video.</div></div>' +
    '<select onchange="setQuality(this.value)">' + [[0, 'Por defecto (720p)'], [1080, '1080p'], [720, '720p'], [480, '480p'], [360, '360p']].map((o) => '<option value="' + o[0] + '"' + (Number(store.maxHeight) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></div>';
  html += '<div class="settings-row"><div style="flex:1 1 220px;min-width:0"><div style="font-weight:600">Reproducción automática</div><div class="note" style="margin:2px 0 0">Al terminar un video pasa al siguiente; si es el último, vuelve a empezar la lista (o repite la pista si es una sola). Si lo desactivas, se detiene al terminar. También puedes cambiarlo con el botón de la barra superior del reproductor.</div></div>' +
    '<button class="switch' + (store.autoplay ? ' on' : '') + '" type="button" role="switch" aria-checked="' + (store.autoplay ? 'true' : 'false') + '" aria-label="Reproducción automática" onclick="toggleAutoplay()"><span></span></button></div>';
  html += '<div class="settings-row"><div><div style="font-weight:600">Versión</div><div class="note" style="margin:2px 0 0">MatTube v' + esc(VERSION) + ' (Android · móvil, tableta y Fire TV)</div></div></div>';
  html += '<div class="settings-row"><div><div style="font-weight:600">Reproducción en segundo plano</div><div class="note" style="margin:2px 0 0">El audio sigue con la pantalla apagada o en otras apps. Usa los controles de la notificación o del reproductor.</div></div></div>';
  html += '<div class="section-title" style="margin-top:18px">Cuenta de Google</div>' + googleCardHtml();
  html += '<p class="note">MatTube es una app personal sin publicidades: usa NewPipeExtractor y ExoPlayer, no el reproductor oficial de YouTube. No es una app oficial de YouTube.</p>';
  view.innerHTML = html;
}
function setQuality(v) {
  const n = Number(v);
  store.maxHeight = Number.isFinite(n) && n > 0 ? n : 0;
  save();
  try { Android.playerAction('setQuality', String(store.maxHeight)); } catch (e) { /* ignore */ }
  toast('Calidad guardada', 'ok', 1800);
}
function toggleAutoplay() {
  store.autoplay = !store.autoplay;
  save();
  try { Android.playerAction('setAutoplay', store.autoplay ? '1' : '0'); } catch (e) { /* ignore */ }
  renderSettings($('#view'));
  toast('Reproducción automática ' + (store.autoplay ? 'activada' : 'desactivada'), 'ok', 1700);
}

// ---------- mini reproductor ----------

function pollPlayer() {
  let st;
  try { st = PState(); } catch (e) { st = { status: 'idle' }; }
  const active = !!(st && st.status && st.status !== 'idle' && (st.title || st.status !== 'error'));
  document.body.classList.toggle('has-mini', active);
  const mini = $('#mini');
  mini.classList.toggle('hidden', !active);
  if (active) {
    const activeSame = st.id && S.video && S.video.id === st.id;
    const pl = S.playlist;
    if (pl && pl.items && pl.items.length && pl.items.some((x) => x.id === st.id)) {
      const rows = document.querySelectorAll('#view .pl-item');
      rows.forEach((r, idx) => r.classList.toggle('active', pl.items[idx] && pl.items[idx].id === st.id));
    }
    $('#mini-thumb').src = st.thumbnail || '';
    $('#mini-title').textContent = st.title || '';
    const bits = [];
    if (st.status === 'loading' || st.buffering) bits.push('Cargando…');
    else if (st.status === 'error' && st.error) bits.push(st.error);
    else if (st.channel) bits.push(st.channel);
    if (st.total > 1 && st.index >= 0) bits.push((st.index + 1) + '/' + st.total);
    $('#mini-sub').textContent = bits.join(' · ');
    const playing = st.playing || st.status === 'loading';
    $('#mini-toggle').innerHTML = ic(playing ? 'pause' : 'play', 22);
    $('#mini-next').innerHTML = ic('next', 20);
    $('#mini-next').style.visibility = st.hasNext ? 'visible' : 'hidden';
    $('#mini-close').innerHTML = ic('close', 20);
    const dur = st.duration || 0;
    $('#mini-fill').style.width = dur > 0 && !st.live ? Math.min(100, ((st.position || 0) / dur) * 100) + '%' : '0%';
    void activeSame;
  }
  setTimeout(pollPlayer, 700);
}

// ---------- aviso de nueva version ----------

const UPDATE = {
  version: '',
  downloadUrl: 'https://github.com/mterreror/MatTube/releases/latest/download/MatTube.apk',
  releaseUrl: 'https://github.com/mterreror/MatTube/releases/latest',
};
function parseVersion(v) {
  return String(v || '').replace(/^v/i, '').split(/[^0-9]+/).filter(Boolean).map((n) => parseInt(n, 10) || 0);
}
function isNewerVersion(latest, current) {
  const a = parseVersion(latest), b = parseVersion(current);
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] || 0, y = b[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}
async function checkForUpdates() {
  let r;
  try { r = await callApi('updateCheck', {}); } catch (e) { return; }
  const latest = String((r && r.version) || '').replace(/^v/i, '').trim();
  if (!latest || !isNewerVersion(latest, VERSION)) return;
  UPDATE.version = latest;
  if (r.downloadUrl) UPDATE.downloadUrl = r.downloadUrl;
  if (r.releaseUrl) UPDATE.releaseUrl = r.releaseUrl;
  const bell = $('#update-bell');
  if (bell) {
    const label = 'Nueva versión disponible: v' + latest + '. Pulsa para actualizar.';
    bell.classList.add('show');
    bell.title = label;
    bell.setAttribute('aria-label', label);
  }
}
let updateOverlay = null;
function closeUpdateOverlay() {
  if (updateOverlay) {
    try { updateOverlay.remove(); } catch (e) { /* ignore */ }
    updateOverlay = null;
  }
}
function ensureUpdateOverlay() {
  if (updateOverlay) return updateOverlay;
  const el = document.createElement('div');
  el.className = 'update-overlay';
  el.innerHTML =
    '<div class="update-card">' +
      '<h2 id="upd-title">Actualización disponible</h2>' +
      '<div class="update-sub">Versión ' + esc(UPDATE.version || '') + '</div>' +
      '<div class="update-bar" id="upd-bar"><div id="upd-fill"></div></div>' +
      '<div class="update-status" id="upd-status">Presione OK para actualizar</div>' +
      '<div class="update-actions show" id="upd-actions">' +
        '<button class="btn primary" id="upd-confirm">Actualizar</button>' +
        '<button class="btn" id="upd-cancel">Cancelar</button>' +
        '<button class="btn primary" id="upd-close" style="display:none">Cerrar</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(el);
  updateOverlay = el;
  const confirm = el.querySelector('#upd-confirm');
  const cancel = el.querySelector('#upd-cancel');
  const close = el.querySelector('#upd-close');
  if (confirm) confirm.addEventListener('click', startUpdateDownload);
  if (cancel) cancel.addEventListener('click', closeUpdateOverlay);
  if (close) close.addEventListener('click', closeUpdateOverlay);
  return el;
}
function showUpdateConfirm() {
  ensureUpdateOverlay();
  const title = document.querySelector('#upd-title');
  const fill = document.querySelector('#upd-fill');
  const status = document.querySelector('#upd-status');
  const actions = document.querySelector('#upd-actions');
  const confirm = document.querySelector('#upd-confirm');
  const cancel = document.querySelector('#upd-cancel');
  const close = document.querySelector('#upd-close');
  const bar = document.querySelector('#upd-bar');
  if (title) title.textContent = 'Actualización disponible';
  if (fill) fill.style.width = '0%';
  if (status) { status.classList.remove('error'); status.textContent = 'Presione OK para actualizar'; }
  if (actions) actions.classList.add('show');
  if (confirm) { confirm.style.display = ''; confirm.disabled = false; }
  if (cancel) cancel.style.display = '';
  if (close) close.style.display = 'none';
  if (bar) bar.style.display = 'none';
  if (confirm) setTimeout(() => { try { confirm.focus(); } catch (e) { /* ignore */ } }, 60);
}
function setUpdateProgress(pct, text) {
  ensureUpdateOverlay();
  const fill = document.querySelector('#upd-fill');
  const status = document.querySelector('#upd-status');
  if (fill) fill.style.width = Math.max(0, Math.min(100, Number(pct) || 0)) + '%';
  if (status && text != null) {
    status.classList.remove('error');
    status.textContent = text;
  }
}
function showUpdateError(msg) {
  ensureUpdateOverlay();
  const title = document.querySelector('#upd-title');
  const fill = document.querySelector('#upd-fill');
  const status = document.querySelector('#upd-status');
  const actions = document.querySelector('#upd-actions');
  const confirm = document.querySelector('#upd-confirm');
  const cancel = document.querySelector('#upd-cancel');
  const close = document.querySelector('#upd-close');
  const bar = document.querySelector('#upd-bar');
  if (title) title.textContent = 'Error al actualizar';
  if (bar) bar.style.display = '';
  if (fill) fill.style.width = '0%';
  if (status) { status.classList.add('error'); status.textContent = msg || 'No se pudo actualizar.'; }
  if (actions) actions.classList.add('show');
  if (confirm) confirm.style.display = 'none';
  if (cancel) cancel.style.display = 'none';
  if (close) close.style.display = '';
  if (close) setTimeout(() => { try { close.focus(); } catch (e) { /* ignore */ } }, 60);
}
function startUpdateDownload() {
  if (!UPDATE.version) return;
  ensureUpdateOverlay();
  const title = document.querySelector('#upd-title');
  const bar = document.querySelector('#upd-bar');
  const actions = document.querySelector('#upd-actions');
  if (title) title.textContent = 'Actualizando MatTube';
  if (bar) bar.style.display = '';
  if (actions) actions.classList.remove('show');
  setUpdateProgress(0, 'Iniciando descarga…');
  try { Android.downloadUpdate(UPDATE.version, UPDATE.downloadUrl); }
  catch (e) { showUpdateError('No se pudo iniciar la descarga.'); }
}
window.__onUpdateEvent = function (raw) {
  let ev;
  try { ev = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return; }
  if (!ev || !ev.status) return;
  if (ev.status === 'downloading') {
    const pct = typeof ev.percent === 'number' ? ev.percent : -1;
    let txt = 'Descargando actualización…';
    if (pct >= 0) txt += ' ' + pct + '%';
    else if (ev.received) txt += ' ' + (ev.received / 1048576).toFixed(1) + ' MB';
    setUpdateProgress(pct >= 0 ? pct : 0, txt);
  } else if (ev.status === 'downloaded') {
    setUpdateProgress(100, 'Descarga completada. Abriendo instalador…');
    const v = ev.version || UPDATE.version;
    setTimeout(() => {
      try { Android.installUpdate(v); }
      catch (e) { showUpdateError('No se pudo abrir el instalador.'); }
    }, 350);
  } else if (ev.status === 'permission') {
    ensureUpdateOverlay();
    const status = document.querySelector('#upd-status');
    if (status) {
      status.classList.remove('error');
      status.textContent = 'Permite instalar apps desconocidas para MatTube y vuelve atrás.';
    }
  } else if (ev.status === 'installing') {
    setUpdateProgress(100, 'Instalando actualización…');
  } else if (ev.status === 'cancelled') {
    closeUpdateOverlay();
    toast(ev.message || 'Actualización cancelada', '', ev.message ? 4000 : 2500);
  } else if (ev.status === 'error') {
    showUpdateError(ev.message || 'No se pudo actualizar.');
  }
};
function openUpdateDownload() {
  if (!UPDATE.version) return;
  showUpdateConfirm();
}

// ---------- arranque ----------

// En TV el campo de búsqueda se enfoca con el D-pad sin abrir el teclado en pantalla;
// el teclado solo aparece al pulsar OK/Enter sobre el campo.
function focusFirstContentView() {
  const view = $('#view');
  if (!view) return;
  const nodes = view.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
  for (const el of nodes) {
    if (el.offsetWidth > 0 && el.offsetHeight > 0) {
      try { el.focus(); } catch (e) { /* ignore */ }
      return;
    }
  }
  try { view.focus(); } catch (e) { /* ignore */ }
  view.scrollTop = Math.min(view.scrollHeight, view.scrollTop + Math.max(120, Math.round(view.clientHeight * 0.6)));
}

function setupTvSearchInput() {
  if (!IS_TV) return;
  const q = $('#q');
  if (!q) return;
  const form = $('#search-form');
  if (form) {
    form.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'Down' || e.keyCode === 40) {
        e.preventDefault();
        e.stopPropagation();
        focusFirstContentView();
      }
    });
  }
  let activating = false;
  const lock = function () {
    if (activating) return;
    q.readOnly = true;
    q.setAttribute('inputmode', 'none');
  };
  const activate = function () {
    if (!q.readOnly) return;
    activating = true;
    q.readOnly = false;
    q.removeAttribute('inputmode');
    q.blur();
    q.focus();
    activating = false;
  };
  lock();
  q.addEventListener('click', activate);
  q.addEventListener('keydown', function (e) {
    if (q.readOnly && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      e.stopPropagation();
      activate();
    }
  });
  q.addEventListener('blur', lock);
}

window.addEventListener('DOMContentLoaded', function () {
  document.body.classList.toggle('tv', IS_TV);
  buildNav();
  $('#ver-side').textContent = 'v' + VERSION;
  $('#ver-top').textContent = 'v' + VERSION;
  const bell = $('#update-bell');
  if (bell) bell.innerHTML = ic('bell', 21);
  setupTvSearchInput();
  checkForUpdates();
  try {
    const updated = (window.Android && Android.consumeUpdatedVersion) ? Android.consumeUpdatedVersion() : '';
    if (updated) setTimeout(() => toast('Actualizada a la versión ' + updated, 'ok', 7000), 900);
  } catch (e) { /* ignore */ }
  $('#search-form').addEventListener('submit', function (e) { e.preventDefault(); doSearch($('#q').value); });
  syncPrefs();
  $('#mini-thumb').onclick = function () { PAction('open'); };
  $('#mini-title').onclick = function () { PAction('open'); };
  $('#mini-toggle').onclick = function () { PAction('toggle'); };
  $('#mini-next').onclick = function () { PAction('next'); };
  $('#mini-close').onclick = function () { PAction('stop'); };
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      const el = document.activeElement;
      if (el && el.tagName !== 'BUTTON' && el.tagName !== 'INPUT' && el.tagName !== 'SELECT' && typeof el.onclick === 'function') {
        e.preventDefault();
        el.click();
      }
    }
  });
  go({ name: 'home' }, false);
  pollPlayer();
});
