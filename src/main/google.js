'use strict';

/**
 * Cuenta de Google: inicio de sesión con una ventana de Chrome/Edge real.
 *
 * Google rechaza el inicio de sesión en navegadores integrados (Electron), así que:
 *
 *   login():  MatTube abre el Chrome/Edge instalado (perfil temporal propio) en la
 *             página de acceso de Google. El usuario escribe su cuenta ahí; la
 *             contraseña no pasa por MatTube. Cuando aparecen las cookies de
 *             YouTube se guardan TODAS (incluidas las de sesión, que Chrome borra
 *             al cerrarse) en userData/google-cookies.json y en formato Netscape
 *             (google-cookies.txt) para yt-dlp. Luego Chrome se cierra.
 *
 *   syncAll(): Sin navegador: se leen https://www.youtube.com/feed/playlists y
 *             /feed/channels con esas cookies (HTML + ytInitialData +
 *             continuaciones InnerTube), y yt-dlp lista cada playlist (privadas y
 *             "Ver más tarde" incluidas) usando el archivo de cookies.
 *
 *   logout(): Borra cookies guardadas y el perfil temporal de Chrome.
 */

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const LOGIN_URL = 'https://accounts.google.com/ServiceLogin?service=youtube&hl=es-419&continue=https%3A%2F%2Fwww.youtube.com%2F';
const PLAYLISTS_URL = 'https://www.youtube.com/feed/playlists';
const CHANNELS_URL = 'https://www.youtube.com/feed/channels';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CHROME_CANDIDATES = [
  process.env.MATTUBE_CHROME,
  process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe') : null,
  process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'], 'Google', 'Chrome', 'Application', 'chrome.exe') : null,
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : null,
  process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null,
  process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null,
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null,
].filter(Boolean);

function findChromium() {
  for (const p of CHROME_CANDIDATES) {
    try {
      if (fs.existsSync(p)) return p;
    } catch { /* ignore */ }
  }
  return null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function hostMatches(domain, base) {
  const host = String(domain || '').replace(/^\./, '').toLowerCase();
  return host === base || host.endsWith('.' + base);
}

// ---------- CDP mínimo sobre WebSocket (Node 22 trae WebSocket global) ----------

class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
  }

  connect(timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws.close(); } catch { /* ignore */ }
          reject(new Error('Chrome no respondió a tiempo (CDP).'));
        }
      }, timeoutMs);
      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ws.onmessage = (ev) => {
          let m;
          try { m = JSON.parse(ev.data); } catch { return; }
          if (m.id && this.pending.has(m.id)) {
            const { resolve: res, reject: rej } = this.pending.get(m.id);
            this.pending.delete(m.id);
            if (m.error) rej(new Error(m.error.message || 'Error de CDP'));
            else res(m.result);
          }
        };
        resolve();
      };
      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('No se pudo conectar con Chrome por CDP.'));
        }
      };
      ws.onclose = () => {
        for (const { reject: rej } of this.pending.values()) rej(new Error('Se cerró la conexión con Chrome.'));
        this.pending.clear();
      };
    });
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== 1) {
        reject(new Error('Conexión con Chrome cerrada.'));
        return;
      }
      const id = ++this.seq;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    try { if (this.ws) this.ws.close(); } catch { /* ignore */ }
  }
}

// ---------- cookies ----------

function hasYtAuth(cookies) {
  const names = new Set();
  for (const c of cookies || []) {
    if (!hostMatches(c.domain, 'youtube.com')) continue;
    if (c.name === 'SAPISID' || c.name === '__Secure-3PSID' || c.name === 'SID') names.add(c.name);
  }
  return names.has('SAPISID') && (names.has('__Secure-3PSID') || names.has('SID'));
}

function cookiesToNetscape(cookies) {
  const lines = ['# Netscape HTTP Cookie File', '# Archivo temporal de MatTube para yt-dlp', ''];
  for (const c of cookies || []) {
    const host = String(c.domain || '').replace(/^\./, '').toLowerCase();
    if (!/(^|\.)(youtube\.com|google\.com|googleusercontent\.com|googlevideo\.com|ytimg\.com)$/.test(host)) continue;
    const d = String(c.domain || '');
    const domain = d.startsWith('.') ? d : '.' + d;
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const exp = c.session || !c.expires || c.expires < 0 ? 0 : Math.floor(c.expires);
    lines.push([domain, 'TRUE', c.path || '/', secure, exp, c.name, c.value].join('\t'));
  }
  return lines.join('\n') + '\n';
}

// ---------- parseo de ytInitialData / continuaciones ----------

function extractJsonAfter(html, marker) {
  const i = html.indexOf(marker);
  if (i < 0) return null;
  const start = html.indexOf('{', i + marker.length - 1);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let j = start; j < html.length; j++) {
    const ch = html[j];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, j + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractYtInitialData(html) {
  for (const marker of ['var ytInitialData = ', 'window["ytInitialData"] = ', 'ytInitialData = ']) {
    const d = extractJsonAfter(html, marker);
    if (d) return d;
  }
  return null;
}

function collectFromData(root, kind, acc) {
  const RE = kind === 'channels' ? /^UC/ : /^(PL|UU|OL|FL|EL)/;
  const textOf = (t) => {
    if (!t) return '';
    if (typeof t === 'string') return t;
    if (typeof t.simpleText === 'string') return t.simpleText;
    if (typeof t.content === 'string') return t.content;
    if (Array.isArray(t.runs)) return t.runs.map((r) => (r && r.text) || '').join('');
    return '';
  };
  const titleFrom = (o) => {
    const cands = [];
    cands.push(textOf(o.title));
    cands.push(textOf(o.channelName));
    const meta = o.metadata && o.metadata.lockupMetadataViewModel;
    if (meta) {
      cands.push(textOf(meta.title));
      const rows = meta.contentMetadataViewModel && meta.contentMetadataViewModel.metadataRows;
      if (Array.isArray(rows) && rows[0] && Array.isArray(rows[0].metadataParts)) {
        for (const p of rows[0].metadataParts) cands.push(textOf(p && p.text));
      }
    }
    if (o.lockupMetadataViewModel) cands.push(textOf(o.lockupMetadataViewModel.title));
    return cands.find((x) => x && x.trim()) || '';
  };
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const x of node) walk(x);
      return;
    }
    let id = '';
    if (kind === 'channels') {
      if (typeof node.channelId === 'string' && RE.test(node.channelId)) id = node.channelId;
      else if (typeof node.contentId === 'string' && RE.test(node.contentId)) id = node.contentId;
    } else {
      if (typeof node.playlistId === 'string' && RE.test(node.playlistId)) id = node.playlistId;
      else if (typeof node.contentId === 'string' && RE.test(node.contentId)) id = node.contentId;
    }
    if (id) {
      const t = titleFrom(node).trim();
      const prev = acc.get(id) || '';
      if (!prev || (t && t.length > prev.length)) acc.set(id, t || prev);
    }
    for (const k of Object.keys(node)) walk(node[k]);
  };
  walk(root);
}

function findContinuation(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 16) return null;
  if (!Array.isArray(node) && node.continuationCommand && typeof node.continuationCommand.token === 'string') return node.continuationCommand.token;
  for (const k of Object.keys(node)) {
    const r = findContinuation(node[k], depth + 1);
    if (r) return r;
  }
  return null;
}

// ---------- mapeo a videos de MatTube ----------

function mapPlaylistVideo(v) {
  const title = String((v && v.title) || '').trim();
  const unavailable = !title || /^\[?(private|deleted) video\]?$/i.test(title) || /^video (privado|no disponible)$/i.test(title);
  return {
    id: v.id,
    title: unavailable ? 'Video privado o no disponible' : title,
    channel: unavailable ? '' : (v.channel || ''),
    channelId: unavailable ? null : (v.channelId || null),
    duration: unavailable ? null : (typeof v.duration === 'number' ? v.duration : null),
    views: unavailable ? null : (typeof v.views === 'number' ? v.views : null),
    live: v.live || null,
    timestamp: v.timestamp || null,
    thumbnail: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
    ...(unavailable ? { unavailable: true } : {}),
  };
}

function mapYtdlpPlaylist(p, fallbackTitle) {
  const videos = [];
  const seen = new Set();
  for (const e of (p && p.videos) || []) {
    if (!e || !e.id || seen.has(e.id)) continue;
    seen.add(e.id);
    videos.push(mapPlaylistVideo(e));
  }
  return {
    id: p.id || '',
    title: (p.title && !/^\[?(private|deleted)/i.test(p.title) ? p.title : '') || fallbackTitle || 'Playlist',
    channel: '',
    description: '',
    videoIds: videos.map((v) => v.id),
    videos,
  };
}

class GoogleWebSession {
  constructor(userDataDir, { getPlaylist, onProgress } = {}) {
    this.userDataDir = userDataDir;
    this.profileDir = path.join(userDataDir, 'chrome-login-profile');
    this.metaFile = path.join(userDataDir, 'google-session.json');
    this.cookiesJson = path.join(userDataDir, 'google-cookies.json');
    this.cookiesFile = path.join(userDataDir, 'google-cookies.txt');
    this.getPlaylist = getPlaylist || null;
    this.onProgress = onProgress || null;
    this.meta = { loggedIn: false, name: '', updatedAt: 0 };
    this.proc = null;
    this.cdp = null;
    this._procExited = true;
    this._busy = false;
    this._loadMeta();
  }

  _loadMeta() {
    try {
      const j = JSON.parse(fs.readFileSync(this.metaFile, 'utf8'));
      this.meta = { loggedIn: !!j.loggedIn, name: j.name || '', updatedAt: j.updatedAt || 0 };
    } catch {
      this.meta = { loggedIn: false, name: '', updatedAt: 0 };
    }
    // si no hay cookies guardadas, no hay sesión
    if (this.meta.loggedIn && !this._loadCookies()) this.meta.loggedIn = false;
  }

  _saveMeta() {
    try {
      fs.mkdirSync(path.dirname(this.metaFile), { recursive: true });
      fs.writeFileSync(this.metaFile, JSON.stringify(this.meta), 'utf8');
    } catch { /* ignore */ }
  }

  _loadCookies() {
    try {
      const arr = JSON.parse(fs.readFileSync(this.cookiesJson, 'utf8'));
      return Array.isArray(arr) && arr.length ? arr : null;
    } catch {
      return null;
    }
  }

  _invalidate() {
    this.meta = { loggedIn: false, name: '', updatedAt: 0 };
    this._saveMeta();
    try { fs.unlinkSync(this.cookiesJson); } catch { /* ignore */ }
    try { fs.unlinkSync(this.cookiesFile); } catch { /* ignore */ }
  }

  _progress(text) {
    try {
      if (this.onProgress) this.onProgress(text);
    } catch { /* ignore */ }
  }

  status() {
    return Promise.resolve({ loggedIn: !!this.meta.loggedIn, name: this.meta.loggedIn ? (this.meta.name || 'Cuenta de Google') : '' });
  }

  closeWindows() {
    this._killChrome();
  }

  _killChrome() {
    if (this.cdp) {
      this.cdp.close();
      this.cdp = null;
    }
    const p = this.proc;
    this.proc = null;
    this._procExited = true;
    if (p) {
      try { p.kill(); } catch { /* ignore */ }
    }
  }

  async _closeChromeGracefully(cdp) {
    const p = this.proc;
    try {
      if (cdp) await Promise.race([cdp.send('Browser.close'), sleep(2500)]);
    } catch { /* ignore */ }
    const deadline = Date.now() + 5000;
    while (p && !this._procExited && Date.now() < deadline) await sleep(150);
    this._killChrome();
  }

  _cleanProfile() {
    // el perfil de Chrome es sólo para el login: las cookies útiles ya se guardaron
    setTimeout(() => {
      try { fs.rmSync(this.profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }, 800);
  }

  // ---------- login con Chrome real ----------

  async _launchChromeForLogin() {
    const exe = findChromium();
    if (!exe) {
      throw new Error('No se encontró Google Chrome ni Microsoft Edge instalado. Instala Chrome o usa la importación desde Google Takeout.');
    }
    this._killChrome();
    try { fs.rmSync(this.profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
    const port = await freePort();
    const args = [
      `--user-data-dir=${this.profileDir}`,
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=Translate,CalculateNativeWinOcclusion',
      '--disable-blink-features=AutomationControlled',
      '--lang=es-419',
      '--window-size=1140,860',
      LOGIN_URL,
    ];
    let proc;
    try {
      proc = spawn(exe, args, { stdio: 'ignore' });
    } catch (err) {
      throw new Error('No se pudo abrir Chrome: ' + err.message);
    }
    this.proc = proc;
    this._procExited = false;
    proc.on('exit', () => {
      this._procExited = true;
    });

    const deadline = Date.now() + 30000;
    let pages = [];
    while (Date.now() < deadline) {
      if (this._procExited) throw new Error('Chrome se cerró antes de tiempo.');
      await sleep(350);
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1500) })).json();
        pages = (list || []).filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (pages.length) {
          await sleep(900);
          const list2 = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1500) })).json();
          pages = (list2 || []).filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
          break;
        }
      } catch { /* el puerto de depuración aún no está listo */ }
    }
    if (!pages.length) {
      this._killChrome();
      throw new Error('Chrome no respondió a tiempo.');
    }
    const isInternal = (u) => /^(chrome|chrome-extension|devtools|edge|about):/i.test(String(u || ''));
    const external = pages.filter((p) => !isInternal(p.url));
    const target = external[0] || pages[0];
    const cdp = new Cdp(target.webSocketDebuggerUrl);
    try {
      await cdp.connect(15000);
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      await cdp.send('Network.enable');
      try { await cdp.send('Page.navigate', { url: LOGIN_URL }); } catch { /* ignore */ }
      try { await cdp.send('Page.bringToFront'); } catch { /* ignore */ }
      // cerrar pestañas internas de Chrome (bienvenida, primera ejecución…) si hay otra útil
      if (external.length) {
        for (const t of pages.filter((p) => isInternal(p.url))) {
          try {
            const c = new Cdp(t.webSocketDebuggerUrl);
            await c.connect(3000);
            await Promise.race([c.send('Page.close'), sleep(700)]).catch(() => {});
            c.close();
          } catch { /* ignore */ }
        }
        try { await cdp.send('Page.bringToFront'); } catch { /* ignore */ }
      }
    } catch (err) {
      cdp.close();
      this._killChrome();
      throw err;
    }
    this.cdp = cdp;
    return cdp;
  }

  async _getCookies(cdp) {
    try {
      const r = await cdp.send('Network.getAllCookies');
      return (r && r.cookies) || [];
    } catch {
      return [];
    }
  }

  async _saveCookies(cookies) {
    const keep = [];
    for (const c of cookies || []) {
      const host = String(c.domain || '').replace(/^\./, '').toLowerCase();
      if (!/(youtube\.com|google\.com|googleusercontent\.com|googlevideo\.com|ytimg\.com)$/.test(host)) continue;
      keep.push({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path || '/',
        expires: c.session ? 0 : (c.expires || 0),
        session: !!c.session,
        secure: !!c.secure,
        httpOnly: !!c.httpOnly,
      });
    }
    fs.mkdirSync(path.dirname(this.cookiesJson), { recursive: true });
    fs.writeFileSync(this.cookiesJson, JSON.stringify(keep), 'utf8');
    fs.writeFileSync(this.cookiesFile, cookiesToNetscape(keep), 'utf8');
    return keep.length;
  }

  _cookieHeader() {
    const cookies = this._loadCookies() || [];
    return cookies
      .filter((c) => hostMatches(c.domain, 'youtube.com'))
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
  }

  // Comprueba con una petición real a YouTube que la sesión guardada siga siendo válida
  async _sessionWorks() {
    const headers = this._requestHeaders();
    if (!headers.Cookie) return false;
    try {
      const r = await fetch(PLAYLISTS_URL, { headers, redirect: 'follow', signal: AbortSignal.timeout(25000) });
      if (/accounts\.google\.com|\/signin|ServiceLogin/i.test(r.url || '')) return false;
      const html = await r.text();
      return /"LOGGED_IN":\s*true/.test(html) && !!extractYtInitialData(html);
    } catch {
      return false;
    }
  }

  _requestHeaders(extra) {
    return {
      'User-Agent': UA,
      Cookie: this._cookieHeader(),
      'Accept-Language': 'es-419,es;q=0.9,en;q=0.6',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ...(extra || {}),
    };
  }

  async login() {
    if (this._busy) throw new Error('Ya hay una operación de Google en curso. Espera a que termine.');
    this._busy = true;
    try {
      if (this.meta.loggedIn) {
        if (await this._sessionWorks()) return { name: this.meta.name || 'Cuenta de Google', already: true };
        this._invalidate();
      }
      this._progress('Abriendo Chrome para iniciar sesión…');
      const cdp = await this._launchChromeForLogin();
      try {
        const deadline = Date.now() + 10 * 60_000;
        while (Date.now() < deadline) {
          await sleep(900);
          if (this._procExited) throw new Error('Cancelaste el inicio de sesión con Google.');
          const cookies = await this._getCookies(cdp);
          if (hasYtAuth(cookies)) {
            const saved = await this._saveCookies(cookies);
            if (!saved) throw new Error('No se pudieron guardar las cookies de la sesión.');
            this.meta = { loggedIn: true, name: this.meta.name || 'Cuenta de Google', updatedAt: Date.now() };
            this._saveMeta();
            await this._closeChromeGracefully(cdp);
            this._cleanProfile();
            return { name: this.meta.name };
          }
        }
        throw new Error('Se agotó el tiempo de espera (10 minutos). Intenta de nuevo.');
      } catch (err) {
        await this._closeChromeGracefully(cdp);
        this._cleanProfile();
        throw err;
      }
    } finally {
      this._busy = false;
    }
  }

  // ---------- lectura de playlists / suscripciones sin navegador ----------

  async _fetchFeed(kind) {
    const url = kind === 'channels' ? CHANNELS_URL : PLAYLISTS_URL;
    const headers = this._requestHeaders();
    if (!headers.Cookie) throw new Error('No hay sesión de Google guardada. Inicia sesión en Configuración.');
    let r;
    try {
      r = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    } catch {
      throw new Error('No se pudo conectar con YouTube. Revisa tu conexión a internet.');
    }
    if (/accounts\.google\.com|\/signin|ServiceLogin/i.test(r.url || '')) {
      this._invalidate();
      throw new Error('Tu sesión de Google expiró. Inicia sesión de nuevo en Configuración.');
    }
    const html = await r.text();
    const loggedIn = /"LOGGED_IN":\s*true/.test(html);
    const data = extractYtInitialData(html);
    if (!loggedIn || !data) {
      if (/"LOGGED_IN":\s*false/.test(html)) {
        this._invalidate();
        throw new Error('Tu sesión de Google expiró. Inicia sesión de nuevo en Configuración.');
      }
      throw new Error('YouTube no devolvió la lista esperada. Intenta sincronizar de nuevo más tarde.');
    }
    const acc = new Map();
    collectFromData(data, kind, acc);

    const key = (html.match(/"INNERTUBE_API_KEY":"([^"]+)"/) || [])[1] || '';
    const clientVersion = (html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/) || [])[1] || '2.20250101.00.00';
    const gl = (html.match(/"GL":"([A-Z]{2})"/) || [])[1] || 'US';
    const hl = (html.match(/"HL":"([a-z-]+)"/) || [])[1] || 'es';
    const context = { client: { clientName: 'WEB', clientVersion, hl, gl } };
    let token = findContinuation(data);
    let pages = 1;
    while (token && key && pages < 80) {
      let j;
      try {
        const pr = await fetch(`https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(key)}&prettyPrint=false`, {
          method: 'POST',
          headers: this._requestHeaders({
            'Content-Type': 'application/json',
            'X-Youtube-Client-Name': '1',
            'X-Youtube-Client-Version': clientVersion,
            Accept: 'application/json',
          }),
          body: JSON.stringify({ context, continuation: token }),
          signal: AbortSignal.timeout(30000),
        });
        if (!pr.ok) break;
        j = await pr.json();
      } catch {
        break;
      }
      collectFromData(j, kind, acc);
      token = findContinuation(j);
      pages++;
    }
    return { items: Array.from(acc.entries()).map(([id, title]) => ({ id, title })), pages };
  }

  async syncAll() {
    if (!this.meta.loggedIn) throw new Error('No hay sesión de Google iniciada. Inicia sesión en Configuración.');
    if (this._busy) throw new Error('Ya hay una operación de Google en curso. Espera a que termine.');
    this._busy = true;
    let plInfo = { items: [], pages: 0 };
    let subInfo = { items: [], pages: 0 };
    try {
      this._progress('Leyendo tus playlists…');
      plInfo = await this._fetchFeed('playlists');
      this._progress('Leyendo tus suscripciones…');
      subInfo = await this._fetchFeed('channels');
      // refrescar el archivo Netscape para yt-dlp por si acaso
      fs.writeFileSync(this.cookiesFile, cookiesToNetscape(this._loadCookies() || []), 'utf8');
    } finally {
      this._busy = false;
    }

    const subscriptions = subInfo.items
      .filter((c) => c && /^UC[\w-]{20,}$/.test(c.id))
      .map((c) => ({ id: c.id, name: (c.title || '').trim() || 'Canal', thumbnail: null }));

    // Contenido de cada playlist con yt-dlp + cookies guardadas
    const cookieFile = this.cookiesFile;
    const items = plInfo.items.filter((p) => p && p.id && /^(PL|UU|OL|FL|EL)[\w-]{10,}$/.test(p.id));
    const out = new Array(items.length).fill(null);
    let doneCount = 0;
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const idx = next++;
        const it = items[idx];
        try {
          if (this.getPlaylist) {
            const p = await this.getPlaylist(it.id, { limit: 500, cookiesFile: cookieFile });
            out[idx] = mapYtdlpPlaylist(p, it.title);
          } else {
            out[idx] = { id: it.id, title: it.title || 'Playlist', channel: '', description: '', videoIds: [], videos: [] };
          }
        } catch {
          out[idx] = { id: it.id, title: it.title || 'Playlist', channel: '', description: '', videoIds: [], videos: [] };
        }
        doneCount++;
        this._progress(`Leyendo playlists… (${doneCount}/${items.length})`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, Math.max(1, items.length)) }, () => worker()));
    const playlists = out.filter(Boolean);

    // "Ver más tarde" (no aparece en la página de playlists; se intenta leer con las cookies)
    try {
      this._progress('Leyendo "Ver más tarde"…');
      if (this.getPlaylist) {
        const wl = await this.getPlaylist('WL', { limit: 500, cookiesFile: cookieFile });
        if (wl && Array.isArray(wl.videos) && wl.videos.length) {
          const mapped = mapYtdlpPlaylist(wl, 'Ver más tarde');
          mapped.id = 'WL';
          mapped.title = 'Ver más tarde';
          playlists.unshift(mapped);
        }
      }
    } catch { /* sin "Ver más tarde" */ }

    return {
      subscriptions,
      playlists,
      debug: { playlistsPages: plInfo.pages, channelsPages: subInfo.pages, playlistsFound: items.length, channelsFound: subscriptions.length },
    };
  }

  async logout() {
    this._killChrome();
    this._invalidate();
    try { fs.rmSync(this.profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
    return this.status();
  }
}

module.exports = {
  GoogleWebSession,
  findChromium,
  hasYtAuth,
  cookiesToNetscape,
  extractYtInitialData,
  collectFromData,
  mapPlaylistVideo,
  mapYtdlpPlaylist,
};
