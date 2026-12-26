'use strict';

/* ============================================================
   MatTube — interfaz (renderer)
   ============================================================ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const API = window.api;

// ---------- iconos (SVG propios, contenido confiable) ----------

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/>',
  subs: '<rect x="3" y="7" width="13" height="10" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>',
  playlist: '<path d="M4 6h12M4 10h12M4 14h7"/><path d="m16 13 5 3-5 3z"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v4h4"/><path d="M12 7v5l3 2"/>',
  settings: '<path d="M4 6h9M18 6h2M4 12h3M12 12h8M4 18h7M16 18h4"/><circle cx="15.5" cy="6" r="2.3"/><circle cx="9.5" cy="12" r="2.3"/><circle cx="13.5" cy="18" r="2.3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  forward: '<path d="m9 6 6 6-6 6"/>',
  play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4" width="4.5" height="16" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.2" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.8" fill="currentColor" stroke="none"/>',
  prev: '<path d="M6 5v14" stroke-width="2.2"/><path d="M20 5v14L9 12z" fill="currentColor" stroke="none"/>',
  next: '<path d="M18 5v14" stroke-width="2.2"/><path d="M4 5v14l11-7z" fill="currentColor" stroke="none"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  like: '<path d="M7 10v10H4V10z"/><path d="M7 10l4-6a2 2 0 0 1 2 2v3h5.5a2 2 0 0 1 2 2.3l-1.2 6.7a2 2 0 0 1-2 1.7H7"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  tv: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  minimize: '<path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"/>',
  spark: '<path d="M12 2.5 14 9l6.5 2-6.5 2-2 6.5L10 13l-6.5-2L10 9z"/><path d="M19 16.5 20 19l2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z"/>',
};

function icon(name, size = 20) {
  return `<svg class="svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}
function iconEl(name, size = 20) {
  const span = document.createElement('span');
  span.className = 'icon';
  span.innerHTML = icon(name, size);
  return span;
}

// ---------- utilidades DOM ----------

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'dataset') for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = dv;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && v && typeof v === 'object') Object.assign(node.style, v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, String(v));
  }
  append(node, children);
  return node;
}
function append(node, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

// ---------- formato ----------

const compact = new Intl.NumberFormat('es', { notation: 'compact', maximumFractionDigits: 1 });
const fmtViews = (n) => (n === null || n === undefined ? '' : `${compact.format(n)} ${Number(n) === 1 ? 'vista' : 'vistas'}`);
const fmtLikes = (n) => (n === null || n === undefined ? '' : `${compact.format(n)} me gusta`);

function fmtDuration(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) return '';
  const s = Math.max(0, Math.floor(Number(sec)));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p = (x) => String(x).padStart(2, '0');
  return hh > 0 ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
}

function fmtDate(ymd) {
  if (!ymd || !/^\d{8}$/.test(String(ymd))) return '';
  const d = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8))));
  try {
    return new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  } catch {
    return '';
  }
}

const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
function timeAgo(ms) {
  if (!ms) return '';
  const diff = (Number(ms) - Date.now()) / 1000;
  const a = Math.abs(diff);
  if (a < 60) return rtf.format(Math.round(diff), 'second');
  if (a < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (a < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  if (a < 86400 * 365) return rtf.format(Math.round(diff / (86400 * 30)), 'month');
  return rtf.format(Math.round(diff / (86400 * 365)), 'year');
}

const thumbUrl = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

function hueFor(str) {
  let x = 7;
  for (const ch of String(str || '?')) x = (x * 31 + ch.codePointAt(0)) % 360;
  return x;
}
function avatarEl(name, cls = '') {
  const hue = hueFor(name);
  return h('div', {
    class: `avatar ${cls}`,
    text: (String(name || '?').trim()[0] || '?').toUpperCase(),
    style: { background: `linear-gradient(135deg, hsl(${hue} 52% 42%), hsl(${(hue + 42) % 360} 58% 30%))` },
  });
}

// ---------- estado global ----------

const S = {
  library: { subscriptions: [], playlists: [], history: [], settings: { maxHeight: 1080, volume: 85 } },
  player: { status: 'idle', video: null, paused: false, position: 0, duration: 0, volume: 0.85, title: '' },
  route: null,
  stack: [],
  index: -1,
  token: 0,
  playerHooks: [],
  volumeDragging: false,
  fullscreen: false,
  queue: { active: false, playlistId: null, title: '', index: 0, total: 0, hasPrev: false, hasNext: false, videoId: null, item: null },
  playlistCache: {},
};

const NAV_TOP = [
  { name: 'home', label: 'Inicio', icon: 'home' },
  { name: 'subscriptions', label: 'Suscripciones', icon: 'subs' },
  { name: 'playlists', label: 'Playlists', icon: 'playlist' },
  { name: 'history', label: 'Historial', icon: 'history' },
];
const NAV_BOTTOM = [{ name: 'settings', label: 'Configuración', icon: 'settings' }];

// ---------- toasts y modales ----------

function toast(message, type = 'info', ms = 4500) {
  const box = $('#toasts');
  const el = h('div', { class: `toast ${type}`, text: message });
  box.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .25s, transform .25s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    setTimeout(() => el.remove(), 280);
  }, ms);
}

const safe = (fn) => async (...args) => {
  try {
    await fn(...args);
  } catch (err) {
    toast((err && err.message) || String(err), 'error');
  }
};

function openModal(build) {
  const root = $('#modal-root');
  return new Promise((resolve) => {
    const onKey = (e) => {
      if (e.key === 'Escape') close(null);
    };
    const close = (value) => {
      document.removeEventListener('keydown', onKey);
      clear(root);
      resolve(value);
    };
    document.addEventListener('keydown', onKey);
    const backdrop = h('div', {
      class: 'modal-backdrop',
      onMousedown: (e) => {
        if (e.target === backdrop) close(null);
      },
    });
    const modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' });
    backdrop.appendChild(modal);
    clear(root);
    root.appendChild(backdrop);
    build(modal, close);
  });
}

function confirmModal(title, text, okLabel = 'Confirmar') {
  return openModal((modal, close) => {
    modal.appendChild(h('h2', { text: title }));
    modal.appendChild(h('p', { text }));
    modal.appendChild(
      h('div', { class: 'modal-actions' },
        h('button', { class: 'btn ghost', type: 'button', text: 'Cancelar', onClick: () => close(false) }),
        h('button', { class: 'btn danger', type: 'button', text: okLabel, onClick: () => close(true) })
      )
    );
    setTimeout(() => modal.querySelector('.btn.danger')?.focus(), 30);
  });
}

function promptLinkModal() {
  return openModal((modal, close) => {
    const input = h('input', {
      class: 'input',
      type: 'text',
      spellcheck: 'false',
      placeholder: 'https://www.youtube.com/watch?v=…  ·  playlist  ·  canal',
    });
    const err = h('div', { class: 'modal-error' });
    const okBtn = h('button', { class: 'btn primary', type: 'submit', text: 'Abrir' });
    const form = h('form', {
      onSubmit: async (e) => {
        e.preventDefault();
        const url = input.value.trim();
        if (!url) {
          err.textContent = 'Pega un enlace de YouTube.';
          return;
        }
        okBtn.disabled = true;
        okBtn.textContent = 'Abriendo…';
        err.textContent = '';
        try {
          const res = await API.openUrl(url);
          close(res);
        } catch (ex) {
          err.textContent = ex.message;
          okBtn.disabled = false;
          okBtn.textContent = 'Abrir';
        }
      },
    },
      h('h2', { text: 'Abrir enlace de YouTube' }),
      h('p', { text: 'Video, playlist o canal. Sirve para pegar un enlace copiado del navegador o del celular.' }),
      input,
      err,
      h('div', { class: 'modal-actions' },
        h('button', { class: 'btn ghost', type: 'button', text: 'Cancelar', onClick: () => close(null) }),
        okBtn
      )
    );
    modal.appendChild(form);
    setTimeout(() => input.focus(), 40);
  });
}

// ---------- navegación ----------

function sameRoute(a, b) {
  return a && b && a.name === b.name && JSON.stringify(a.params || {}) === JSON.stringify(b.params || {});
}

function navigate(route, opts = {}) {
  const current = S.index >= 0 ? S.stack[S.index] : null;
  if (opts.replace && S.index >= 0) {
    S.stack[S.index] = route;
  } else if (!current || !sameRoute(current, route)) {
    S.stack = S.stack.slice(0, S.index + 1);
    S.stack.push(route);
    S.index = S.stack.length - 1;
  } else {
    S.stack[S.index] = route;
  }
  S.route = route;
  render();
}

function goBack() {
  if (S.index > 0) {
    S.index--;
    S.route = S.stack[S.index];
    render();
  }
}

function goForward() {
  if (S.index < S.stack.length - 1) {
    S.index++;
    S.route = S.stack[S.index];
    render();
  }
}

function isSubscribed(channelId) {
  return !!channelId && S.library.subscriptions.some((s) => s.id === channelId);
}

function updateChrome() {
  const r = S.route || { name: 'home' };
  const activeNav = r.name === 'playlist' ? 'playlists' : r.name;
  $$('#nav .nav-item, #nav-bottom .nav-item').forEach((b) => b.classList.toggle('active', b.dataset.nav === activeNav));
  $('#btn-back').disabled = S.index <= 0;
  $('#btn-forward').disabled = S.index >= S.stack.length - 1;

  const box = $('#side-playlists');
  clear(box);
  if (!S.library.playlists.length) {
    box.appendChild(h('div', { class: 'side-empty', text: 'Guarda playlists para tenerlas a mano acá.' }));
  } else {
    for (const p of S.library.playlists.slice(0, 30)) {
      box.appendChild(
        h('button', {
          class: `side-playlist ${r.name === 'playlist' && (r.params || {}).id === p.id ? 'active' : ''}`,
          title: p.title,
          onClick: () => navigate({ name: 'playlist', params: { id: p.id } }),
        },
          h('span', { class: 'pl-glyph' }, iconEl('playlist', 15)),
          h('span', { class: 'side-playlist-text', text: p.title })
        )
      );
    }
  }
}

async function render() {
  const token = ++S.token;
  S.playerHooks = [];
  updateChrome();
  const view = $('#view');
  view.scrollTop = 0;
  const route = S.route || { name: 'home' };
  if (route.name !== 'video' && S.fullscreen) {
    S.fullscreen = false;
    API.playerSetFullscreen(false).catch(() => {});
  }
  scheduleEmbedSync();
  try {
    switch (route.name) {
      case 'home': await renderHome(view, token); break;
      case 'search': await renderSearch(view, route, token); break;
      case 'video': await renderVideo(view, route, token); break;
      case 'channel': await renderChannel(view, route, token); break;
      case 'playlist': await renderPlaylist(view, route, token); break;
      case 'playlists': renderPlaylistsView(view); break;
      case 'subscriptions': renderSubscriptions(view); break;
      case 'history': renderHistory(view); break;
      case 'settings': await renderSettings(view, route, token); break;
      default: navigate({ name: 'home' }, { replace: true });
    }
  } catch (err) {
    if (token !== S.token) return;
    view.replaceChildren(errorView('Algo salió mal', (err && err.message) || String(err), () => render()));
  }
}

// ---------- componentes reutilizables ----------

function pageHead(title, sub, ...actions) {
  const left = h('div', {}, h('h1', { text: title }), sub ? h('p', { class: 'sub', text: sub }) : null);
  const right = actions.length ? h('div', { class: 'actions' }, actions.flat()) : null;
  return h('div', { class: 'page-head' }, left, right);
}

function grid(videos, ctx) {
  const g = h('div', { class: 'grid' });
  videos.forEach((v, i) => g.appendChild(videoCard(v, ctx ? { ...ctx, index: i } : null)));
  return g;
}

function skeletonGrid(n = 12) {
  const g = h('div', { class: 'grid' });
  for (let i = 0; i < n; i++) {
    g.appendChild(h('div', { class: 'card sk-card' },
      h('div', { class: 'sk sk-thumb' }),
      h('div', { class: 'sk sk-line w70' }),
      h('div', { class: 'sk sk-line w45' })
    ));
  }
  return g;
}

function skeletonPage(title) {
  return [pageHead(title || ''), skeletonGrid(8)];
}

function errorView(title, message, retry) {
  return h('div', { class: 'error-box' },
    h('h2', { text: title }),
    message ? h('p', { text: message }) : null,
    retry ? h('button', { class: 'btn primary', text: 'Reintentar', onClick: retry }) : null
  );
}

function feature(ico, title, text) {
  return h('div', { class: 'feature' },
    h('div', { class: 'ico' }, iconEl(ico, 22)),
    h('h3', { text: title }),
    h('p', { text })
  );
}

function videoCard(v, ctx) {
  const open = () => {
    if (v.unavailable) {
      toast(v.networkError ? 'No se pudo cargar la información de este video. Revisa tu conexión y vuelve a abrir la playlist.' : 'Este video es privado o no está disponible.', 'info', 3200);
      return;
    }
    if (ctx && ctx.plId) navigate({ name: 'video', params: { id: v.id, seed: v, plId: ctx.plId, pi: ctx.index } });
    else navigate({ name: 'video', params: { id: v.id, seed: v } });
  };
  return h('article', {
    class: `card ${v.unavailable ? 'unavailable' : ''}`,
    tabindex: '0',
    onClick: open,
    onKeydown: (e) => {
      if (e.key === 'Enter') open();
    },
  },
    h('div', { class: 'thumb' },
      h('img', {
        src: v.thumbnail || thumbUrl(v.id),
        alt: '',
        loading: 'lazy',
        onError: (e) => { e.target.style.visibility = 'hidden'; },
      }),
      v.live === 'is_live'
        ? h('span', { class: 'badge live', text: 'EN VIVO' })
        : v.live === 'is_upcoming'
          ? h('span', { class: 'badge upcoming', text: 'PRÓXIMO' })
          : v.duration ? h('span', { class: 'badge', text: fmtDuration(v.duration) }) : null
    ),
    h('h3', { class: 'card-title', text: v.title }),
    v.channel ? h('p', { class: 'card-channel', text: v.channel }) : null,
    h('p', {
      class: 'card-meta',
      text: [v.views != null ? fmtViews(v.views) : null, v.timestamp ? timeAgo(v.timestamp * 1000) : null].filter(Boolean).join(' · '),
    })
  );
}

function stageRectForEmbed() {
  const stage = document.querySelector('.stage');
  if (!stage) return null;
  const r = stage.getBoundingClientRect();
  if (r.width < 40 || r.height < 40) return null;
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

let embedSyncTimer = null;

// Le dice al proceso principal dónde va la ventana nativa del video (o null para ocultarla).
function sendEmbedRect() {
  if (!S.player || S.player.status === 'idle' || !S.player.embedded) {
    API.playerEmbedRect(null).catch(() => {});
    return;
  }
  const route = S.route;
  const playingSame = route && route.name === 'video' && S.player.video && S.player.video.id === route.params.id;
  const r = playingSame ? stageRectForEmbed() : null;
  const fullyVisible = !!r && r.x >= -0.5 && r.y >= -0.5 && r.x + r.width <= window.innerWidth + 0.5 && r.y + r.height <= window.innerHeight + 0.5;
  API.playerEmbedRect(fullyVisible ? r : null).catch(() => {});
}

// Con temporizador y no requestAnimationFrame: Chromium pausa rAF cuando la ventana
// nativa del video tapa la principal, y entonces el video no volvía a su lugar.
function scheduleEmbedSync(immediate = false) {
  if (immediate) {
    if (embedSyncTimer) {
      clearTimeout(embedSyncTimer);
      embedSyncTimer = null;
    }
    sendEmbedRect();
    return;
  }
  if (embedSyncTimer) return;
  embedSyncTimer = setTimeout(() => {
    embedSyncTimer = null;
    sendEmbedRect();
  }, 0);
}

async function playVideo(v, start = 0, queue = null) {
  try {
    const embed = S.library.settings.embedPlayer !== false ? stageRectForEmbed() : null;
    await API.playerPlay(
      {
        id: v.id,
        title: v.title,
        channel: v.channel || '',
        channelId: v.channelId || null,
        duration: v.duration ?? null,
        thumbnail: v.thumbnail || thumbUrl(v.id),
        live: v.live === 'is_live' || v.liveStatus === 'is_live' || v.live === true,
      },
      { start: Number(start) || 0, embed: embed || undefined, queue: queue || undefined }
    );
    scheduleEmbedSync();
    return true;
  } catch (err) {
    toast('No se pudo reproducir: ' + err.message, 'error');
    return false;
  }
}

// ---------- vistas ----------

async function renderHome(view, token) {
  const subs = S.library.subscriptions;
  if (!subs.length) {
    const chips = ['Música', 'Documentales', 'Noticias', 'Ciencia', 'Cocina', 'Gaming'];
    view.replaceChildren(
      h('section', { class: 'hero' },
        h('h1', {}, 'Bienvenido a ', h('em', {}, 'MatTube')),
        h('p', { text: 'Mira YouTube sin anuncios, directo en tu escritorio. Sin extensiones, sin cuentas y sin vueltas.' }),
        h('div', { class: 'chips' }, chips.map((c) => h('button', { class: 'chip', text: c, onClick: () => doSearch(c) })))
      ),
      h('div', { class: 'features' },
        feature('spark', 'Cero anuncios', 'Los videos se reproducen con mpv + yt-dlp: no hay publicidades que saltar ni bloqueadores que YouTube pueda detectar.'),
        feature('subs', 'Tu biblioteca, local', 'Suscripciones, playlists e historial se guardan solo en tu PC. Nada se sube a ningún servidor.'),
        feature('tv', 'Hasta 4K', 'Elige la calidad máxima en Configuración. mpv también reproduce directos y usa aceleración por hardware.')
      )
    );
    return;
  }

  const refreshBtn = h('button', { class: 'btn small ghost', onClick: () => render() }, iconEl('refresh', 15), 'Actualizar');
  view.replaceChildren(pageHead('Inicio', 'Lo último de tus suscripciones', refreshBtn), skeletonGrid(8));

  const results = await Promise.allSettled(subs.slice(0, 16).map((s) => API.getChannel(s.id, { limit: 6 })));
  if (token !== S.token) return;

  const all = [];
  let failures = 0;
  for (const r of results) {
    if (r.status === 'fulfilled') all.push(...((r.value && r.value.videos) || []));
    else failures++;
  }
  const seen = new Set();
  const list = all
    .filter((v) => v && v.id && !seen.has(v.id) && seen.add(v.id))
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, 36);

  if (!list.length) {
    view.replaceChildren(pageHead('Inicio', 'Lo último de tus suscripciones'), errorView('No se pudieron cargar las novedades', 'Revisa tu conexión a internet e intenta de nuevo.', () => render()));
    return;
  }
  view.replaceChildren(
    pageHead('Inicio', 'Lo último de tus suscripciones' + (failures ? ` · ${failures} canal(es) no respondieron` : ''), refreshBtn),
    grid(list)
  );
}

function doSearch(q) {
  const query = String(q || '').trim();
  if (!query) return;
  $('#search-input').value = query;
  navigate({ name: 'search', params: { q: query } });
}

async function renderSearch(view, route, token) {
  const q = route.params.q;
  view.replaceChildren(pageHead(`Resultados para “${q}”`, 'Buscando en YouTube…'), skeletonGrid(12));
  let videos;
  try {
    videos = await API.search(q, 24);
  } catch (err) {
    if (token !== S.token) return;
    view.replaceChildren(pageHead(`Resultados para “${q}”`), errorView('No se pudo buscar', err.message, () => render()));
    return;
  }
  if (token !== S.token) return;
  if (!videos.length) {
    view.replaceChildren(pageHead(`Resultados para “${q}”`), h('div', { class: 'empty' }, h('h2', { text: 'Sin resultados' }), h('p', { text: 'Prueba con otras palabras.' })));
    return;
  }
  view.replaceChildren(pageHead(`Resultados para “${q}”`, `${videos.length} resultados`), grid(videos));
}

async function renderVideo(view, route, token) {
  const { id, autoplay } = route.params;
  view.replaceChildren(h('div', { class: 'video-page' }, h('div', { class: 'sk', style: { width: 'min(100%, calc(60vh * 16 / 9))', aspectRatio: '16 / 9', margin: '0 auto', borderRadius: '18px' } }), h('div', { class: 'sk sk-line w70', style: { height: '22px', marginTop: '22px' } }), h('div', { class: 'sk sk-line w45' })));
  let info;
  try {
    info = await API.getVideo(id);
  } catch (err) {
    if (token !== S.token) return;
    view.replaceChildren(h('div', { class: 'video-page' }, errorView('No se pudo cargar el video', err.message, () => navigate(route, { replace: true }))));
    return;
  }
  if (token !== S.token) return;
  const page = buildVideoPage(info, route);
  view.replaceChildren(page);
  scheduleEmbedSync();
  if (autoplay) {
    const start = autoplay === true ? 0 : Number(autoplay) || 0;
    // sin requestAnimationFrame: Chromium lo pausa si la ventana está oculta
    setTimeout(() => {
      if (token === S.token && typeof page._startPlay === 'function') page._startPlay(start);
    }, 30);
  }
}

function buildVideoPage(info, route) {
  const routeParams = (route && route.params) || {};
  const plId = routeParams.plId || null;
  const hist = S.library.history.find((x) => x.id === info.id);
  const resumeAt = hist && hist.progress && hist.progress > 15 && (!info.duration || hist.progress < info.duration - 15) ? hist.progress : 0;

  const stage = h('div', { class: 'stage' });
  const bg = h('img', { class: 'stage-bg', src: info.thumbFallback || info.thumbnail, alt: '' });
  const inner = h('div', { class: 'stage-inner' });
  stage.append(bg, inner);

  // Cola de reproducción cuando el video se abrió desde una playlist
  const buildQueue = () => {
    if (!plId) return null;
    const c = S.playlistCache[plId];
    if (!c || !Array.isArray(c.videos)) return null;
    const items = c.videos
      .filter((v) => v && v.id && !v.unavailable)
      .map((v) => ({
        id: v.id,
        title: v.title || '',
        channel: v.channel || '',
        channelId: v.channelId || null,
        duration: typeof v.duration === 'number' ? v.duration : null,
        thumbnail: v.thumbnail || thumbUrl(v.id),
        live: v.live === 'is_live' || v.live === true,
      }));
    if (!items.some((x) => x.id === info.id)) return null;
    return { playlistId: plId, title: c.title || 'Playlist', items };
  };

  const startPlay = (start) => playVideo(
    { id: info.id, title: info.title, channel: info.channel, channelId: info.channelId, duration: info.duration, thumbnail: info.thumbnail, live: info.liveStatus === 'is_live' },
    start,
    buildQueue()
  );

  function refreshStage() {
    const st = S.player;
    const active = st.video && st.video.id === info.id && st.status !== 'idle';
    clear(inner);
    if (active) {
      const loading = st.status === 'loading';
      inner.append(
        h('button', {
          class: 'stage-play',
          title: loading ? 'Cargando…' : st.paused ? 'Reanudar' : 'Pausar',
          onClick: (e) => {
            e.stopPropagation();
            if (!loading) API.playerTogglePause();
          },
        }, loading ? h('span', { class: 'spinner' }) : iconEl(st.paused ? 'play' : 'pause', 34)),
        h('div', {
          class: 'stage-note',
          text: loading ? 'Resolviendo video con yt-dlp…' : st.paused ? 'Pausado · clic para continuar' : st.embedded ? 'Reproduciendo en MatTube' : 'Reproduciendo en la ventana de mpv',
        })
      );
      stage.classList.add('active');
    } else {
      inner.append(
        h('button', {
          class: 'stage-play',
          title: 'Reproducir',
          onClick: (e) => {
            e.stopPropagation();
            startPlay(0);
          },
        }, iconEl('play', 36)),
        h('div', { class: 'stage-note', text: S.library.settings.embedPlayer !== false ? 'El video se reproduce aquí mismo, sin anuncios' : 'Se abre en una ventana de mpv, sin anuncios' })
      );
      if (resumeAt > 0) {
        inner.append(h('div', { class: 'stage-actions' },
          h('button', { class: 'btn small primary', text: `Reanudar en ${fmtDuration(resumeAt)}`, onClick: (e) => { e.stopPropagation(); startPlay(resumeAt); } }),
          h('button', { class: 'btn small ghost', text: 'Desde el inicio', onClick: (e) => { e.stopPropagation(); startPlay(0); } })
        ));
      }
      stage.classList.remove('active');
    }
    scheduleEmbedSync();
  }

  stage.addEventListener('click', () => {
    const st = S.player;
    const active = st.video && st.video.id === info.id && st.status !== 'idle';
    if (active) {
      if (st.status !== 'loading') API.playerTogglePause();
    } else {
      startPlay(0);
    }
  });

  const metaItems = [];
  if (info.liveStatus === 'is_live') metaItems.push(h('span', { class: 'meta-item live', text: '● EN VIVO' }));
  if (info.liveStatus === 'was_live') metaItems.push(h('span', { class: 'meta-item', text: 'Transmisión finalizada' }));
  if (info.views != null) metaItems.push(h('span', { class: 'meta-item' }, iconEl('eye', 16), fmtViews(info.views)));
  if (info.likes != null) metaItems.push(h('span', { class: 'meta-item' }, iconEl('like', 16), fmtLikes(info.likes)));
  if (info.uploadDate) metaItems.push(h('span', { class: 'meta-item' }, iconEl('calendar', 16), fmtDate(info.uploadDate)));

  const subBtn = h('button', { class: `btn small ${isSubscribed(info.channelId) ? 'good' : ''}` });
  const refreshSubBtn = () => {
    const now = isSubscribed(info.channelId);
    subBtn.className = `btn small ${now ? 'good' : ''}`;
    clear(subBtn);
    append(subBtn, [now ? iconEl('check', 15) : iconEl('plus', 15), now ? 'Siguiendo' : 'Suscribirse']);
  };
  refreshSubBtn();
  subBtn.addEventListener('click', safe(async () => {
    if (!info.channelId) throw new Error('Este video no tiene un canal asociado');
    const res = await API.toggleSubscription({ id: info.channelId, name: info.channel });
    S.library = res.library;
    toast(res.subscribed ? `Te suscribiste a ${info.channel}` : `Dejaste de seguir a ${info.channel}`, 'ok', 2500);
    refreshSubBtn();
    updateChrome();
  }));

  const channelBlock = h('div', { class: 'channel-block' },
    avatarEl(info.channel),
    h('div', { style: { minWidth: '0' } },
      h('div', {
        class: 'channel-name',
        text: info.channel || 'Canal',
        title: info.channel || '',
        onClick: () => {
          if (info.channelId) navigate({ name: 'channel', params: { id: info.channelId, name: info.channel } });
        },
      }),
      h('div', { class: 'channel-sub', text: 'Canal de YouTube' })
    )
  );

  const actionsRow = h('div', { class: 'video-actions-row' }, channelBlock,
    h('div', { class: 'action-buttons' },
      subBtn,
      h('button', {
        class: 'btn small ghost',
        title: 'Abrir este video en el sitio de YouTube',
        onClick: () => API.openExternal(`https://www.youtube.com/watch?v=${info.id}`),
      }, iconEl('external', 15), 'Abrir en YouTube')
    )
  );

  const descText = (info.description || '').trim();
  let descEl = null;
  if (descText) {
    const body = h('div', { class: 'description collapsed', text: descText });
    const toggle = h('button', {
      class: 'desc-toggle',
      text: 'Mostrar más',
      onClick: () => {
        body.classList.toggle('collapsed');
        toggle.textContent = body.classList.contains('collapsed') ? 'Mostrar más' : 'Mostrar menos';
      },
    });
    descEl = h('div', {}, body, toggle);
  }

  let chaptersEl = null;
  if (info.chapters && info.chapters.length > 1) {
    chaptersEl = h('div', { class: 'chapters' },
      h('h3', { text: 'Capítulos' }),
      info.chapters.map((c) => h('button', {
        class: 'chapter',
        onClick: () => {
          const st = S.player;
          if (st.video && st.video.id === info.id && st.status !== 'idle') API.playerSeek(c.start);
          else startPlay(c.start);
        },
      }, h('span', { class: 't', text: fmtDuration(c.start) }), h('span', { text: c.title })))
    );
  }

  S.playerHooks.push(refreshStage);
  refreshStage();
  scheduleEmbedSync();

  const page = h('div', { class: 'video-page' },
    stage,
    h('h1', { class: 'video-title', text: info.title }),
    metaItems.length ? h('div', { class: 'video-meta-row' }, metaItems) : null,
    actionsRow,
    descEl,
    chaptersEl
  );
  page._startPlay = startPlay; // usado por el autoplay (historial)
  return page;
}

async function renderChannel(view, route, token) {
  const { id, url, name } = route.params;
  view.replaceChildren(...skeletonPage(name || 'Canal'));
  let data;
  try {
    data = url ? await API.getChannelByUrl(url, { limit: 30 }) : await API.getChannel(id, { limit: 30 });
  } catch (err) {
    if (token !== S.token) return;
    view.replaceChildren(errorView('No se pudo cargar el canal', err.message, () => render()));
    return;
  }
  if (token !== S.token) return;

  const channelId = data.channelId || id || null;
  const title = data.title || name || 'Canal';
  if (!channelId) {
    view.replaceChildren(errorView('No se pudo identificar el canal', 'Prueba pegando el enlace completo del canal (youtube.com/channel/…).', () => render()));
    return;
  }
  const videos = data.videos || [];

  const subBtn = h('button', { class: `btn ${isSubscribed(channelId) ? 'good' : 'primary'}` });
  const refreshSubBtn = () => {
    const now = isSubscribed(channelId);
    subBtn.className = `btn ${now ? 'good' : 'primary'}`;
    clear(subBtn);
    append(subBtn, [now ? iconEl('check', 16) : iconEl('plus', 16), now ? 'Siguiendo' : 'Suscribirse']);
  };
  refreshSubBtn();
  subBtn.addEventListener('click', safe(async () => {
    const res = await API.toggleSubscription({ id: channelId, name: title });
    S.library = res.library;
    toast(res.subscribed ? `Te suscribiste a ${title}` : `Dejaste de seguir a ${title}`, 'ok', 2500);
    refreshSubBtn();
    updateChrome();
  }));

  const head = h('div', { class: 'channel-header' },
    avatarEl(title, 'big'),
    h('div', { style: { minWidth: '0', flex: '1 1 240px' } },
      h('h1', { text: title }),
      h('div', { class: 'sub', text: `${videos.length} videos recientes` })
    ),
    subBtn
  );
  view.replaceChildren(head, videos.length ? grid(videos) : h('div', { class: 'empty' }, h('h2', { text: 'Este canal no tiene videos recientes' }), h('p', { text: 'Prueba abrir el canal directamente en YouTube.' })));
}

async function renderPlaylist(view, route, token) {
  const { id } = route.params;
  const savedMeta = S.library.playlists.find((p) => p.id === id);
  const isLocal = !!(savedMeta && savedMeta.local);
  view.replaceChildren(...skeletonPage(savedMeta ? savedMeta.title : 'Playlist'));
  let data;
  try {
    data = isLocal ? await API.localPlaylist(id) : await API.getPlaylist(id, { limit: 150 });
  } catch (err) {
    if (token !== S.token) return;
    view.replaceChildren(errorView('No se pudo cargar la playlist', err.message, () => render()));
    return;
  }
  if (token !== S.token) return;

  let actionBtn;
  if (isLocal) {
    actionBtn = h('button', {
      class: 'btn small danger',
      onClick: safe(async () => {
        const res = await API.removePlaylist(data.id);
        S.library = res.library;
        toast('Playlist quitada de tu biblioteca', 'info', 2500);
        updateChrome();
        navigate({ name: 'playlists' });
      }),
    }, iconEl('trash', 15), 'Quitar de la biblioteca');
  } else {
    const isSaved = () => S.library.playlists.some((p) => p.id === data.id);
    actionBtn = h('button', { class: 'btn small' });
    const refreshSave = () => {
      const on = isSaved();
      actionBtn.className = `btn small ${on ? 'good' : 'primary'}`;
      clear(actionBtn);
      append(actionBtn, [iconEl(on ? 'check' : 'plus', 15), on ? 'Guardada' : 'Guardar playlist']);
    };
    refreshSave();
    actionBtn.addEventListener('click', safe(async () => {
      if (isSaved()) {
        const res = await API.removePlaylist(data.id);
        S.library = res.library;
        toast('Playlist quitada de tu biblioteca', 'info', 2500);
      } else {
        const res = await API.addPlaylist({ id: data.id, title: data.title, channel: data.channel, count: data.count });
        S.library = res.library;
        toast('Playlist guardada', 'ok', 2500);
      }
      refreshSave();
      updateChrome();
    }));
  }

  const videos = data.videos || [];
  // caché para la cola de reproducción (anterior / siguiente) de esta playlist
  S.playlistCache[data.id] = { title: data.title, videos };
  const sub = isLocal
    ? `${data.source === 'google' ? 'De tu cuenta de Google' : 'Importada de tu cuenta'} · ${videos.length} videos`
    : `${data.channel ? data.channel + ' · ' : ''}${videos.length} videos`;
  view.replaceChildren(
    pageHead(data.title, sub, actionBtn),
    videos.length ? grid(videos, { plId: data.id }) : h('div', { class: 'empty' }, h('h2', { text: 'Esta playlist no tiene videos disponibles' }), h('p', { text: 'Puede ser privada, estar vacía o tener videos con restricciones.' }))
  );
}

function renderPlaylistsView(view) {
  const saved = S.library.playlists;
  const input = h('input', { class: 'input', type: 'text', spellcheck: 'false', placeholder: 'Pega el enlace de una playlist: https://www.youtube.com/playlist?list=…' });
  const addBtn = h('button', { class: 'btn primary', type: 'submit' }, iconEl('plus', 16), 'Agregar');
  const form = h('form', {
    class: 'inline-form',
    onSubmit: async (e) => {
      e.preventDefault();
      const url = input.value.trim();
      if (!url) return;
      addBtn.disabled = true;
      addBtn.lastChild.textContent = 'Agregando…';
      try {
        const res = await API.openUrl(url);
        if (res.type !== 'playlist') throw new Error('Ese enlace no es una playlist. Usa un enlace del tipo youtube.com/playlist?list=…');
        const r = await API.addPlaylist({ id: res.playlist.id, title: res.playlist.title, channel: res.playlist.channel, count: res.playlist.count });
        S.library = r.library;
        toast('Playlist guardada', 'ok', 2500);
        navigate({ name: 'playlist', params: { id: res.playlist.id } });
      } catch (err) {
        toast(err.message, 'error');
        addBtn.disabled = false;
        addBtn.lastChild.textContent = 'Agregar';
      }
    },
  }, input, addBtn);

  // Actualizar desde YouTube: trae playlists/suscripciones nuevas y quita las borradas en la cuenta
  const syncBtn = h('button', { class: 'btn primary' }, iconEl('refresh', 15), 'Actualizar desde YouTube');
  syncBtn.addEventListener('click', async () => {
    if (syncBtn.disabled) return;
    syncBtn.disabled = true;
    const label = syncBtn.lastChild;
    label.textContent = 'Actualizando…';
    try {
      const res = await API.googleSync();
      S.library = res.library;
      updateChrome();
      const p = res.playlists;
      const s = res.subscriptions;
      const ps = `${p.total} playlist${p.total === 1 ? '' : 's'} (${p.added} nueva${p.added === 1 ? '' : 's'}${p.updated ? `, ${p.updated} actualizada${p.updated === 1 ? '' : 's'}` : ''}${p.removed ? `, ${p.removed} quitada${p.removed === 1 ? '' : 's'}` : ''})`;
      const ss = `${s.total} suscripción${s.total === 1 ? '' : 'es'} (${s.added} nueva${s.added === 1 ? '' : 's'}${s.removed ? `, ${s.removed} quitada${s.removed === 1 ? '' : 's'}` : ''})`;
      toast(`Actualizado desde YouTube: ${ps} y ${ss}.`, 'ok', 6500);
      render();
    } catch (err) {
      const msg = (err && err.message) || String(err);
      if (/No hay sesión de Google iniciada/i.test(msg)) {
        toast('Inicia sesión con Google en Configuración → Cuenta de Google para actualizar desde YouTube.', 'info', 6000);
      } else {
        toast('No se pudo actualizar: ' + msg, 'error', 6500);
      }
      syncBtn.disabled = false;
      label.textContent = 'Actualizar desde YouTube';
    }
  });

  const cards = saved.map((p) => h('article', {
    class: 'playlist-card',
    tabindex: '0',
    onClick: () => navigate({ name: 'playlist', params: { id: p.id } }),
    onKeydown: (e) => {
      if (e.key === 'Enter') navigate({ name: 'playlist', params: { id: p.id } });
    },
  },
    h('div', { class: 'playlist-art' }, iconEl('playlist', 36), p.count ? h('span', { class: 'badge', text: `${p.count} videos` }) : null),
    h('h3', { class: 'card-title', text: p.title }),
    h('p', { class: 'card-channel', text: p.local ? (p.source === 'google' ? 'Sincronizada con tu cuenta de Google' : 'Importada de Google Takeout') : (p.channel || 'Playlist de YouTube') }),
    h('div', { class: 'row-actions' },
      h('button', {
        class: 'btn small danger',
        onClick: safe(async (e) => {
          e.stopPropagation();
          const r = await API.removePlaylist(p.id);
          S.library = r.library;
          toast('Playlist quitada', 'info', 2500);
          updateChrome();
          render();
        }),
      }, iconEl('trash', 14), 'Quitar')
    )
  ));

  view.replaceChildren(
    pageHead('Playlists', 'Guarda listas completas para verlas cuando quieras.', syncBtn),
    h('section', { class: 'card-panel', style: { marginBottom: '24px' } },
      form,
      h('p', { class: 'note', style: { marginTop: '12px' }, text: '¿Tus playlists de tu cuenta de Google? Conéctala en Configuración → Cuenta de Google y toca "Actualizar desde YouTube": trae las playlists y suscripciones nuevas y quita las que borraste en tu cuenta.' })
    ),
    saved.length
      ? h('div', { class: 'grid' }, cards)
      : h('div', { class: 'empty' }, h('h2', { text: 'Todavía no guardaste playlists' }), h('p', { text: 'Pega arriba el enlace de una playlist pública o no listada de YouTube, o inicia sesión con Google y toca "Actualizar desde YouTube".' }))
  );
}

function renderSubscriptions(view) {
  const subs = S.library.subscriptions;
  const input = h('input', { class: 'input', type: 'text', spellcheck: 'false', placeholder: 'Enlace del canal:  youtube.com/@nombre  o  youtube.com/channel/UC…' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, iconEl('plus', 16), 'Seguir canal');
  const form = h('form', {
    class: 'inline-form',
    onSubmit: async (e) => {
      e.preventDefault();
      const url = input.value.trim();
      if (!url) return;
      btn.disabled = true;
      try {
        const res = await API.openUrl(url);
        if (res.type !== 'channel') throw new Error('Ese enlace no es un canal de YouTube.');
        const ch = res.channel;
        if (!ch.channelId) throw new Error('No se pudo identificar el canal.');
        if (isSubscribed(ch.channelId)) {
          toast('Ya sigues a ese canal', 'info', 2500);
        } else {
          const r = await API.toggleSubscription({ id: ch.channelId, name: ch.title });
          S.library = r.library;
          toast(`Ahora sigues a ${ch.title}`, 'ok', 2500);
        }
        updateChrome();
        render();
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
      }
    },
  }, input, btn);

  const rows = subs.map((s) => h('div', { class: 'row' },
    avatarEl(s.name),
    h('div', { class: 'row-main' },
      h('div', { class: 'row-title', text: s.name, onClick: () => navigate({ name: 'channel', params: { id: s.id, name: s.name } }) }),
      h('div', { class: 'row-sub' }, h('span', { text: 'Suscripción guardada en este equipo' }))
    ),
    h('div', { class: 'row-actions' },
      h('button', { class: 'btn small', onClick: () => navigate({ name: 'channel', params: { id: s.id, name: s.name } }) }, iconEl('tv', 14), 'Ver canal'),
      h('button', {
        class: 'btn small danger',
        onClick: safe(async () => {
          const r = await API.toggleSubscription({ id: s.id, name: s.name });
          S.library = r.library;
          toast(`Dejaste de seguir a ${s.name}`, 'info', 2500);
          updateChrome();
          render();
        }),
      }, iconEl('trash', 14), 'Quitar')
    )
  ));

  view.replaceChildren(
    pageHead('Suscripciones', 'Los canales que sigues se guardan en tu PC. No se usa tu cuenta de Google.'),
    h('section', { class: 'card-panel', style: { marginBottom: '24px' } }, form),
    rows.length
      ? h('div', { class: 'list' }, rows)
      : h('div', { class: 'empty' }, h('h2', { text: 'Todavía no sigues ningún canal' }), h('p', { text: 'Pega arriba el enlace de un canal, o abre un video y toca “Suscribirse”. Con tus suscripciones cargadas, Inicio te muestra las novedades.' }))
  );
}

function renderHistory(view) {
  const items = S.library.history;
  const clearBtn = h('button', {
    class: 'btn small danger',
    onClick: safe(async () => {
      if (!items.length) return;
      const ok = await confirmModal('Vaciar historial', 'Se van a borrar todos los videos vistos y sus progresos guardados. Esta acción no se puede deshacer.', 'Vaciar');
      if (!ok) return;
      const r = await API.clearHistory();
      S.library = r.library;
      toast('Historial vaciado', 'ok', 2500);
      render();
    }),
  }, iconEl('trash', 14), 'Vaciar historial');

  const rows = items.map((v) => {
    const pct = v.duration && v.progress ? Math.min(100, Math.round((v.progress / v.duration) * 100)) : 0;
    const open = () => navigate({ name: 'video', params: { id: v.id, seed: v } });
    return h('div', { class: 'row' },
      h('div', { class: 'row-thumb', onClick: open },
        h('img', { src: v.thumbnail || thumbUrl(v.id), alt: '', loading: 'lazy', onError: (e) => { e.target.style.visibility = 'hidden'; } }),
        v.duration ? h('span', { class: 'badge', text: fmtDuration(v.duration) }) : null
      ),
      h('div', { class: 'row-main' },
        h('div', { class: 'row-title', text: v.title, onClick: open }),
        h('div', { class: 'row-sub' },
          v.channel ? h('span', { text: v.channel }) : null,
          h('span', { text: `Visto ${timeAgo(v.watchedAt)}` }),
          v.progress ? h('span', { text: `· ${fmtDuration(v.progress)}` }) : null
        ),
        pct > 0 ? h('div', { class: 'progress-track', title: `${pct}% visto` }, h('div', { class: 'progress-fill', style: { width: pct + '%' } })) : null
      ),
      h('div', { class: 'row-actions' },
        v.progress
          ? h('button', { class: 'btn small primary', onClick: () => navigate({ name: 'video', params: { id: v.id, seed: v, autoplay: v.progress } }) }, iconEl('play', 14), `Reanudar ${fmtDuration(v.progress)}`)
          : h('button', { class: 'btn small', onClick: () => navigate({ name: 'video', params: { id: v.id, seed: v, autoplay: true } }) }, iconEl('play', 14), 'Reproducir'),
        h('button', {
          class: 'btn small danger',
          title: 'Quitar del historial',
          onClick: safe(async () => {
            const r = await API.removeHistory(v.id);
            S.library = r.library;
            render();
          }),
        }, iconEl('trash', 14))
      )
    );
  });

  view.replaceChildren(
    pageHead('Historial', 'Los últimos videos que reprodujiste en este equipo.', clearBtn),
    items.length
      ? h('div', { class: 'list' }, rows)
      : h('div', { class: 'empty' }, h('h2', { text: 'Tu historial está vacío' }), h('p', { text: 'Lo que reproduzcas va a aparecer acá, con su progreso para que puedas continuar donde lo dejaste.' }))
  );
}

async function renderSettings(view, route, token) {
  const maxHeightSel = h('select', { class: 'input', 'aria-label': 'Calidad máxima' },
    [[720, '720p (HD)'], [1080, '1080p (Full HD)'], [1440, '1440p (2K)'], [2160, '2160p (4K)']].map(([val, lab]) => {
      const o = h('option', { value: String(val), text: lab });
      if (Number(S.library.settings.maxHeight) === val) o.selected = true;
      return o;
    })
  );
  maxHeightSel.addEventListener('change', safe(async () => {
    const r = await API.setSettings({ maxHeight: Number(maxHeightSel.value) });
    S.library.settings = r.settings;
    toast('Calidad guardada. Se aplica al próximo video que reproduzcas.', 'ok', 3000);
  }));

  const modeSel = h('select', { class: 'input', 'aria-label': 'Modo de reproducción' },
    [['embed', 'Dentro de la app'], ['window', 'Ventana separada de mpv']].map(([val, lab]) => {
      const o = h('option', { value: val, text: lab });
      if ((S.library.settings.embedPlayer !== false ? 'embed' : 'window') === val) o.selected = true;
      return o;
    })
  );
  modeSel.addEventListener('change', safe(async () => {
    const r = await API.setSettings({ embedPlayer: modeSel.value === 'embed' });
    S.library.settings = r.settings;
    toast('Modo de reproducción guardado. Se aplica al próximo video.', 'ok', 3000);
  }));

  const verEl = h('div', { class: 'kv', text: 'Consultando versiones…' });
  const updOut = h('div', { class: 'note', style: { whiteSpace: 'pre-wrap', marginTop: '8px' } });
  const updBtn = h('button', { class: 'btn small' }, iconEl('refresh', 15), 'Actualizar yt-dlp');

  async function loadVersions() {
    try {
      const v = await API.getVersions();
      if (token !== S.token) return;
      verEl.textContent = `yt-dlp ${v.ytdlp || 'no disponible'}  ·  mpv ${v.mpv || 'no disponible'}`;
    } catch {
      if (token === S.token) verEl.textContent = 'No se pudieron consultar las versiones';
    }
  }

  updBtn.addEventListener('click', async () => {
    updBtn.disabled = true;
    updOut.textContent = 'Buscando actualizaciones de yt-dlp…';
    try {
      const r = await API.updateYtdlp();
      updOut.textContent = r.output || 'Listo';
      toast('yt-dlp actualizado', 'ok', 2500);
      await loadVersions();
    } catch (err) {
      updOut.textContent = 'No se pudo actualizar: ' + err.message;
      toast('No se pudo actualizar yt-dlp', 'error');
    } finally {
      updBtn.disabled = false;
    }
  });
  loadVersions();

  const googleCard = h('section', { class: 'card-panel' });
  view.replaceChildren(
    pageHead('Configuración', 'Todo lo que hay acá se guarda en tu PC.'),
    h('div', { class: 'settings-grid' },
      h('section', { class: 'card-panel' },
        h('div', { class: 'settings-row' },
          h('div', {},
            h('div', { class: 'label', text: 'Calidad máxima de reproducción' }),
            h('div', { class: 'hint', text: 'mpv elige el mejor video disponible hasta esa altura. Si un video no llega a esa calidad, reproduce la máxima que tenga. Se aplica al próximo video que abras.' })
          ),
          maxHeightSel
        )
      ),
      h('section', { class: 'card-panel' },
        h('div', { class: 'settings-row' },
          h('div', {},
            h('div', { class: 'label', text: 'Modo de reproducción' }),
            h('div', { class: 'hint', text: 'Dentro de la app: el video se ve en la ficha del video y puedes ampliarlo con el botón de la barra inferior. Ventana separada: usa el reproductor mpv clásico. Se aplica al próximo video.' })
          ),
          modeSel
        )
      ),
      h('section', { class: 'card-panel' },
        h('div', { class: 'settings-row' },
          h('div', {},
            h('div', { class: 'label', text: 'Motor de extracción' }),
            verEl,
            updOut,
            h('div', { class: 'hint', style: { marginTop: '10px' }, text: 'YouTube cambia sus mecanismos cada tanto. Si un video deja de reproducirse o falla la búsqueda, prueba actualizar yt-dlp.' })
          ),
          updBtn
        )
      ),
      googleCard,
      h('section', { class: 'card-panel' },
        h('div', { class: 'settings-row' },
          h('div', {},
            h('div', { class: 'label', text: 'Datos de MatTube' }),
            h('div', { class: 'hint', text: 'Suscripciones, playlists, historial, configuración y la sesión de Google (cifrada) viven en tu carpeta de usuario.' })
          ),
          h('button', { class: 'btn small', onClick: () => API.openDataFolder() }, iconEl('folder', 15), 'Abrir carpeta')
        )
      ),
      h('p', { class: 'note', text: 'MatTube es una app personal para ver videos sin publicidades: reproduce directamente los streams de YouTube con mpv + yt-dlp, sin pasar por el reproductor oficial. La conexión con Google es opcional y solo se usa para leer tus playlists y suscripciones. No es una app oficial de YouTube.' })
    )
  );
  renderGoogleCard(googleCard, token);
}

// Tarjeta de "Cuenta de Google" en Configuración (inicio de sesión dentro de la app)
async function renderGoogleCard(container, token) {
  let st;
  try {
    st = await API.googleStatus();
  } catch (err) {
    container.replaceChildren(
      h('div', { class: 'label', text: 'Cuenta de Google' }),
      h('p', { class: 'note', text: 'No se pudo consultar el estado de la cuenta: ' + err.message })
    );
    return;
  }
  if (token !== S.token) return;

  let progressText = '';

  function draw() {
    clear(container);
    container.appendChild(h('div', { class: 'settings-row' },
      h('div', {},
        h('div', { class: 'label', text: 'Cuenta de Google' }),
        h('div', { class: 'hint', text: 'Inicia sesión con tu cuenta de Google: MatTube abre una ventana de Google Chrome (o Edge) para que escribas tu cuenta ahí; la contraseña no pasa por MatTube. Luego lee tus playlists (privadas incluidas), "Ver más tarde" y tus suscripciones, y las guarda en tu biblioteca.' })
      )
    ));

    if (st.loggedIn) {
      const syncBtn = h('button', { class: 'btn small primary' }, iconEl('refresh', 15), 'Sincronizar ahora');
      const outBtn = h('button', { class: 'btn small danger' }, iconEl('logout', 15), 'Cerrar sesión');
      const account = h('div', { class: 'google-account' },
        avatarEl(st.name || 'G'),
        h('div', { style: { minWidth: '0' } },
          h('div', { class: 'channel-name', text: st.name || 'Cuenta de Google' }),
          h('div', { class: 'channel-sub', text: 'Sesión iniciada en MatTube' })
        )
      );
      const statusLine = h('div', { class: 'note google-progress', style: { marginTop: '10px' }, text: progressText });
      container.appendChild(h('div', { class: 'google-row' }, account, h('div', { class: 'action-buttons' }, syncBtn, outBtn)));

      syncBtn.addEventListener('click', async () => {
        syncBtn.disabled = true;
        outBtn.disabled = true;
        clear(syncBtn);
        syncBtn.append(h('span', { class: 'spinner', style: { width: '15px', height: '15px', border: '2px solid rgba(255,255,255,.25)', borderTopColor: '#fff' } }), document.createTextNode('Sincronizando…'));
        progressText = 'Leyendo tu cuenta de Google…';
        statusLine.textContent = progressText;
        try {
          const res = await API.googleSync();
          S.library = res.library;
          updateChrome();
          const p = res.playlists;
          const s = res.subscriptions;
          const ps = `${p.total} playlist${p.total === 1 ? '' : 's'} (${p.added} nueva${p.added === 1 ? '' : 's'}${p.updated ? `, ${p.updated} actualizada${p.updated === 1 ? '' : 's'}` : ''}${p.removed ? `, ${p.removed} quitada${p.removed === 1 ? '' : 's'}` : ''})`;
          const ss = `${s.total} suscripción${s.total === 1 ? '' : 'es'} (${s.added} nueva${s.added === 1 ? '' : 's'}${s.removed ? `, ${s.removed} quitada${s.removed === 1 ? '' : 's'}` : ''})`;
          toast(`Sincronizado con tu cuenta: ${ps} y ${ss}.`, 'ok', 6500);
          progressText = '';
        } catch (err) {
          toast('No se pudo sincronizar: ' + err.message, 'error', 6500);
          progressText = '';
        }
        try { st = await API.googleStatus(); } catch { /* ignore */ }
        draw();
      });
      outBtn.addEventListener('click', async () => {
        outBtn.disabled = true;
        try {
          const res = await API.googleLogout();
          st = res.status;
          toast('Sesión de Google cerrada. Tus playlists y suscripciones siguen guardadas en tu biblioteca.', 'info', 3800);
        } catch (err) {
          toast(err.message, 'error');
        }
        progressText = '';
        draw();
      });
      return;
    }

    // No conectado
    const loginBtn = h('button', { class: 'btn primary' }, iconEl('link', 16), 'Iniciar sesión con Google');
    const statusLine = h('div', { class: 'note google-progress', style: { marginTop: '10px' }, text: progressText });
    loginBtn.addEventListener('click', async () => {
      loginBtn.disabled = true;
      const label = loginBtn.lastChild;
      label.textContent = 'Esperando a que inicies sesión…';
      progressText = 'Se abrió una ventana de Chrome: escribe tu cuenta ahí (la contraseña no pasa por MatTube).';
      statusLine.textContent = progressText;
      try {
        await API.googleLogin();
        label.textContent = 'Sincronizando tus playlists…';
        progressText = 'Leyendo tu cuenta de Google…';
        statusLine.textContent = progressText;
        const res = await API.googleSync();
        S.library = res.library;
        updateChrome();
        toast(`Conectado. ${res.playlists.total} playlist${res.playlists.total === 1 ? '' : 's'} y ${res.subscriptions.total} suscripción${res.subscriptions.total === 1 ? '' : 'es'} importadas.`, 'ok', 6000);
        progressText = '';
      } catch (err) {
        toast(err.message, 'error', 7000);
        progressText = '';
      }
      try { st = await API.googleStatus(); } catch { /* ignore */ }
      draw();
    });
    container.appendChild(h('div', { class: 'google-form' }, h('div', { class: 'action-buttons' }, loginBtn)));
    container.appendChild(statusLine);
    container.appendChild(h('p', {
      class: 'note',
      style: { marginTop: '12px' },
      text: 'Google bloquea el inicio de sesión en navegadores integrados, por eso MatTube usa una ventana de Chrome (o Edge) con un perfil propio. La sesión queda solo en este equipo y puedes cerrarla cuando quieras.',
    }));
  }

  draw();
}

// ---------- barra del reproductor ----------

function renderPlayerBar() {
  const st = S.player;
  const bar = $('#playerbar');
  const active = st.status !== 'idle' && st.video;
  if (st.status === 'idle') S.fullscreen = false;
  bar.classList.toggle('hidden', !active);
  if (active) {
    $('#pb-thumb').src = st.video.thumbnail || thumbUrl(st.video.id);
    $('#pb-title').textContent = st.video.title || '';

    const q = S.queue || {};
    const qOn = !!(q.active && q.total > 0);
    const subParts = [];
    if (st.status === 'loading') subParts.push('Resolviendo video con yt-dlp…');
    else if (st.video.channel) subParts.push(st.video.channel);
    if (qOn) subParts.push(`${q.title} · ${q.index + 1}/${q.total}`);
    $('#pb-sub').textContent = subParts.join(' · ');

    const prevBtn = $('#pb-prev');
    const nextBtn = $('#pb-next');
    prevBtn.style.display = qOn ? '' : 'none';
    nextBtn.style.display = qOn ? '' : 'none';
    if (qOn) {
      prevBtn.disabled = !q.hasPrev;
      nextBtn.disabled = !q.hasNext;
      prevBtn.title = q.hasPrev ? 'Anterior en la playlist' : 'No hay anterior';
      nextBtn.title = q.hasNext ? 'Siguiente en la playlist' : 'No hay siguiente';
    }

    const toggle = $('#pb-toggle');
    clear(toggle);
    if (st.status === 'loading') {
      toggle.classList.add('loading');
      toggle.disabled = true;
      toggle.title = 'Cargando…';
      toggle.appendChild(iconEl('refresh', 20));
    } else {
      toggle.classList.remove('loading');
      toggle.disabled = false;
      toggle.title = st.paused ? 'Reanudar' : 'Pausar';
      toggle.appendChild(iconEl(st.paused ? 'play' : 'pause', 20));
    }

    const dur = st.duration || st.video.duration || 0;
    if (st.video.live) {
      $('#pb-pos').textContent = '';
      $('#pb-sep').style.display = 'none';
      $('#pb-dur').textContent = '● EN VIVO';
      $('#pb-time').classList.add('live');
      $('#pb-progress-fill').style.width = '0%';
    } else {
      $('#pb-sep').style.display = '';
      $('#pb-time').classList.remove('live');
      $('#pb-pos').textContent = fmtDuration(st.position || 0);
      $('#pb-dur').textContent = fmtDuration(dur);
      $('#pb-progress-fill').style.width = dur > 0 ? Math.min(100, ((st.position || 0) / dur) * 100) + '%' : '0%';
    }
    if (!S.volumeDragging) $('#pb-vol').value = Math.round((st.volume ?? 0.85) * 100);

    const loading = st.status === 'loading';
    const audioBtn = $('#pb-audio');
    const subsBtn = $('#pb-subs');
    const audioTracks = st.audioTracks || [];
    audioBtn.disabled = loading || !audioTracks.length;
    audioBtn.title = st.audioLabel ? `Pista de audio: ${st.audioLabel}` : 'Pista de audio';
    subsBtn.disabled = loading;
    subsBtn.title = st.subtitleLabel ? `Subtítulos: ${st.subtitleLabel}` : 'Subtítulos (desactivados)';
    subsBtn.classList.toggle('active', !!st.subtitleTrackId);

    const expand = $('#pb-expand');
    const canExpand = !!st.embedded;
    expand.style.display = canExpand ? '' : 'none';
    if (canExpand) {
      clear(expand);
      expand.appendChild(iconEl(S.fullscreen ? 'minimize' : 'maximize', 18));
      expand.title = S.fullscreen ? 'Salir de pantalla completa (Esc)' : 'Pantalla completa';
    }
  }
  for (const fn of S.playerHooks) {
    try { fn(st); } catch { /* ignore */ }
  }
  scheduleEmbedSync();
}

// Eventos de la cola de playlist (anterior / siguiente / autoavance)
function handleQueueEvent(q) {
  S.queue = q || S.queue;
  renderPlayerBar();
  if (q && q.active && q.item && (q.reason === 'step' || q.reason === 'auto')) {
    // seguir la reproducción en la ficha del video nuevo
    if (!S.route || S.route.name !== 'video' || S.route.params.id !== q.item.id) {
      navigate({ name: 'video', params: { id: q.item.id, seed: q.item, plId: q.playlistId, pi: q.index } });
    }
  }
}

// ---------- arranque ----------

function buildNav() {
  const make = (item) => h('button', {
    class: 'nav-item',
    dataset: { nav: item.name },
    onClick: () => navigate({ name: item.name }),
  }, iconEl(item.icon, 19), h('span', { text: item.label }));

  const top = $('#nav');
  const bottom = $('#nav-bottom');
  clear(top);
  clear(bottom);
  for (const it of NAV_TOP) top.appendChild(make(it));
  for (const it of NAV_BOTTOM) bottom.appendChild(make(it));
}

function bindStaticEvents() {
  $('#brand-logo').innerHTML = icon('play', 20);
  $('#btn-back').innerHTML = icon('back', 19);
  $('#btn-forward').innerHTML = icon('forward', 19);
  $('#search-icon').innerHTML = icon('search', 18);
  $('#btn-open-link').append(iconEl('link', 16), 'Abrir enlace');
  $('#pb-stop').innerHTML = icon('stop', 18);
  $('#pb-prev').innerHTML = icon('prev', 18);
  $('#pb-next').innerHTML = icon('next', 18);
  $('#pb-prev').style.display = 'none';
  $('#pb-next').style.display = 'none';
  $('#pb-expand').innerHTML = icon('maximize', 18);
  $('#pb-expand').style.display = 'none';
  $('#pb-mute').innerHTML = icon('volume', 18);
  $('#pb-toggle').innerHTML = icon('play', 20);

  $('#btn-back').addEventListener('click', goBack);
  $('#btn-forward').addEventListener('click', goForward);

  $('#search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    doSearch($('#search-input').value);
  });

  $('#btn-open-link').addEventListener('click', async () => {
    const res = await promptLinkModal();
    if (!res) return;
    if (res.type === 'video') navigate({ name: 'video', params: { id: res.video.id, seed: res.video } });
    else if (res.type === 'playlist') navigate({ name: 'playlist', params: { id: res.playlist.id } });
    else if (res.type === 'channel' && res.channel.channelId) navigate({ name: 'channel', params: { id: res.channel.channelId, name: res.channel.title } });
  });

  $('#pb-toggle').addEventListener('click', () => API.playerTogglePause());
  $('#pb-stop').addEventListener('click', () => API.playerStop());
  $('#pb-prev').addEventListener('click', () => API.playerQueueStep(-1).catch(() => {}));
  $('#pb-next').addEventListener('click', () => API.playerQueueStep(1).catch(() => {}));
  $('#pb-audio').addEventListener('click', () => API.playerAudioMenu().catch(() => {}));
  $('#pb-subs').addEventListener('click', () => API.playerSubtitleMenu().catch(() => {}));
  $('#pb-expand').addEventListener('click', async () => {
    try {
      const r = await API.playerSetFullscreen(!S.fullscreen);
      S.fullscreen = !!(r && r.full);
    } catch (err) {
      toast((err && err.message) || String(err), 'error');
    }
    renderPlayerBar();
  });

  // la ventana nativa del video sigue al rectángulo de la etapa al hacer scroll o redimensionar
  window.addEventListener('resize', scheduleEmbedSync);
  $('#view').addEventListener('scroll', scheduleEmbedSync, { passive: true });
  $('#pb-thumb').addEventListener('click', () => {
    const v = S.player.video;
    if (v) navigate({ name: 'video', params: { id: v.id, seed: v } });
  });
  $('#pb-title').addEventListener('click', () => {
    const v = S.player.video;
    if (v) navigate({ name: 'video', params: { id: v.id, seed: v } });
  });

  const vol = $('#pb-vol');
  vol.addEventListener('pointerdown', () => { S.volumeDragging = true; });
  vol.addEventListener('input', () => { API.playerSetVolume(Number(vol.value)).catch(() => {}); });
  const stopDrag = () => { S.volumeDragging = false; };
  vol.addEventListener('change', stopDrag);
  vol.addEventListener('pointerup', stopDrag);
  vol.addEventListener('blur', stopDrag);

  window.addEventListener('keydown', (e) => {
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if (e.key === '/' && !typing) {
      e.preventDefault();
      $('#search-input').focus();
      $('#search-input').select();
    }
  });
}

async function boot() {
  buildNav();
  bindStaticEvents();
  try {
    S.library = await API.libraryGet();
  } catch (err) {
    toast('No se pudo cargar la biblioteca: ' + err.message, 'error');
  }
  try {
    S.player = await API.playerState();
  } catch { /* ignore */ }
  API.onPlayerState((st) => {
    S.player = st;
    renderPlayerBar();
  });
  API.onGoogleProgress((text) => {
    const el = document.querySelector('.google-progress');
    if (el) el.textContent = text || '';
  });
  API.onFullscreen((full) => {
    S.fullscreen = !!full;
    renderPlayerBar();
  });
  API.getAppInfo().then((info) => {
    const el = $('#brand-version');
    if (el && info && info.version) el.textContent = 'v' + info.version;
  }).catch(() => {});
  API.onQueue((q) => handleQueueEvent(q));
  API.playerQueueState().then((q) => {
    if (q) S.queue = q;
    renderPlayerBar();
  }).catch(() => {});
  renderPlayerBar();
  navigate({ name: 'home' }, { replace: true });
  $('#search-input').focus();
}

boot();
