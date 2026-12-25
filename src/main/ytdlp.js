'use strict';

/**
 * Capa de acceso a YouTube a través de yt-dlp.
 * Sólo lectura: búsqueda, metadatos de video, canales y playlists.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const isWin = process.platform === 'win32';

function binDir() {
  if (process.env.MATTUBE_BIN) return process.env.MATTUBE_BIN;
  let packaged = false;
  try {
    const electron = require('electron');
    if (electron && electron.app) packaged = electron.app.isPackaged;
  } catch { /* fuera de Electron */ }
  if (packaged && process.resourcesPath) return path.join(process.resourcesPath, 'bin');
  return path.join(__dirname, '..', '..', 'resources', 'bin');
}

function binary(name) {
  const file = isWin ? `${name}.exe` : name;
  const local = path.join(binDir(), file);
  return fs.existsSync(local) ? local : file; // si no está empaquetado, confía en el PATH
}

const ytdlpPath = () => binary('yt-dlp');
const mpvPath = () => binary('mpv');

function cleanError(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const errLine = [...lines].reverse().find((l) => /^ERROR:/i.test(l)) || lines[lines.length - 1] || '';
  return errLine.replace(/^ERROR:\s*/i, '').slice(0, 400);
}

function run(args, { timeout = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(ytdlpPath(), ['--no-warnings', ...args], { windowsHide: true });
    } catch (err) {
      reject(new Error('No se pudo iniciar yt-dlp: ' + err.message));
      return;
    }
    const out = [];
    let outLen = 0;
    const err = [];
    let errLen = 0;
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      reject(new Error('yt-dlp tardó demasiado en responder'));
    }, timeout);
    child.stdout.on('data', (d) => { out.push(d); outLen += d.length; });
    child.stderr.on('data', (d) => { if (errLen < 20000) { err.push(d); errLen += d.length; } });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error('No se pudo ejecutar yt-dlp: ' + e.message));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const stdout = Buffer.concat(out).toString('utf8');
      const stderr = Buffer.concat(err).toString('utf8');
      if (code !== 0) {
        reject(new Error(cleanError(stderr) || `yt-dlp terminó con código ${code}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

async function runJson(args, opts) {
  const { stdout } = await run(args, opts);
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error('yt-dlp devolvió una respuesta que no se pudo interpretar');
  }
}

// ---------- normalización ----------

const thumbUrl = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

function normalizeEntry(e) {
  if (!e || !e.id) return null;
  const live = e.live_status === 'is_live' || e.live_status === 'is_upcoming' ? e.live_status : null;
  return {
    id: e.id,
    title: e.title || '(Sin título)',
    channel: e.channel || e.uploader || e.playlist_uploader || '',
    channelId: e.channel_id || (typeof e.uploader_id === 'string' && e.uploader_id.startsWith('UC') ? e.uploader_id : null),
    duration: typeof e.duration === 'number' ? e.duration : null,
    views: typeof e.view_count === 'number' ? e.view_count : (typeof e.concurrent_view_count === 'number' ? e.concurrent_view_count : null),
    live,
    timestamp: e.timestamp || e.release_timestamp || null,
    thumbnail: thumbUrl(e.id),
  };
}

function cleanChannelTitle(d, videos) {
  const raw = d.channel || d.uploader || d.title || (videos[0] && videos[0].channel) || '';
  return String(raw).replace(/\s*-\s*Videos$/i, '').trim();
}

// ---------- API ----------

async function search(query, limit = 24) {
  const q = String(query || '').trim();
  if (!q) return [];
  const n = Math.min(Math.max(Number(limit) || 24, 1), 50);
  const d = await runJson([`ytsearch${n}:${q}`, '--flat-playlist', '-J']);
  return (d.entries || []).map(normalizeEntry).filter(Boolean);
}

async function getVideoInfo(idOrUrl) {
  const raw = String(idOrUrl || '').trim();
  const url = /^[\w-]{11}$/.test(raw) ? `https://www.youtube.com/watch?v=${raw}` : raw;
  const d = await runJson(['--no-playlist', '-J', '--', url], { timeout: 90000 });
  if (!d || d._type === 'playlist' || !d.id) throw new Error('yt-dlp no devolvió información del video');
  return {
    id: d.id,
    title: d.title || '(Sin título)',
    channel: d.channel || d.uploader || '',
    channelId: d.channel_id || null,
    duration: typeof d.duration === 'number' ? d.duration : null,
    views: d.view_count ?? null,
    likes: d.like_count ?? null,
    comments: d.comment_count ?? null,
    description: d.description || '',
    uploadDate: d.upload_date || null,
    liveStatus: d.live_status || null,
    wasLive: !!d.was_live,
    chapters: (d.chapters || []).map((c) => ({ title: c.title || '', start: c.start_time || 0, end: c.end_time || 0 })),
    thumbnail: `https://i.ytimg.com/vi/${d.id}/hqdefault.jpg`,
    thumbFallback: thumbUrl(d.id),
  };
}

async function getChannelByUrl(url, { limit = 24 } = {}) {
  const clean = String(url || '').trim();
  if (!clean) throw new Error('Canal inválido');
  const base = clean.replace(/\/+$/, '').replace(/\/(videos|featured|shorts|streams|playlists|about)$/i, '');
  const target = `${base}/videos`;
  const n = Math.min(Math.max(Number(limit) || 24, 1), 60);
  const d = await runJson(['--flat-playlist', '-J', '--playlist-end', String(n), '--', target], { timeout: 60000 });
  if (!d || d._type !== 'playlist') throw new Error('No se pudo leer el canal');
  const videos = (d.entries || []).map(normalizeEntry).filter(Boolean);
  const channelId = d.channel_id || (videos[0] && videos[0].channelId) || null;
  const title = cleanChannelTitle(d, videos);
  return { channelId, title, videos };
}

async function getChannel(channelId, opts = {}) {
  const id = String(channelId || '').trim();
  if (!/^[\w-]{10,}$/.test(id)) throw new Error('Identificador de canal inválido');
  const data = await getChannelByUrl(`https://www.youtube.com/channel/${id}`, opts);
  return { ...data, channelId: data.channelId || id };
}

async function getPlaylist(urlOrId, { limit = 150, cookiesFile = null } = {}) {
  const raw = String(urlOrId || '').trim();
  if (!raw) throw new Error('Playlist inválida');
  const url = /^https?:\/\//i.test(raw) ? raw : `https://www.youtube.com/playlist?list=${encodeURIComponent(raw)}`;
  const n = Math.min(Math.max(Number(limit) || 150, 1), 1000);
  const args = ['--flat-playlist', '-J', '--playlist-end', String(n)];
  if (cookiesFile) args.push('--cookies', cookiesFile);
  args.push('--', url);
  const d = await runJson(args, { timeout: 120000 });
  if (!d || d._type !== 'playlist') throw new Error('No se pudo leer la playlist');
  const videos = (d.entries || []).map(normalizeEntry).filter(Boolean);
  return {
    id: d.id || raw,
    title: d.title || 'Playlist',
    channel: d.channel || d.uploader || '',
    channelId: d.channel_id || null,
    count: typeof d.playlist_count === 'number' ? d.playlist_count : videos.length,
    videos,
  };
}

// ---------- enlaces ----------

function classifyUrl(input) {
  let u;
  try {
    u = new URL(String(input || '').trim());
  } catch {
    return { type: 'unknown' };
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  if (host === 'youtu.be') {
    const id = u.pathname.split('/')[1];
    return id ? { type: 'video', id } : { type: 'unknown' };
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const list = u.searchParams.get('list');
    if (u.pathname === '/playlist' && list) return { type: 'playlist', id: list };
    if (u.pathname === '/watch' || u.pathname.startsWith('/shorts') || u.pathname.startsWith('/live') || u.pathname.startsWith('/embed')) {
      const v = u.searchParams.get('v') || (u.pathname.split('/')[2] || '').replace(/^v\//, '');
      if (v) return { type: 'video', id: v };
    }
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] === 'channel' && parts[1]) return { type: 'channel', id: parts[1] };
    if (parts[0] && parts[0].startsWith('@')) return { type: 'channelUrl', url: `https://www.youtube.com/${parts[0]}` };
    if ((parts[0] === 'c' || parts[0] === 'user') && parts[1]) return { type: 'channelUrl', url: `https://www.youtube.com/${parts[0]}/${parts[1]}` };
    return { type: 'unknown' };
  }
  return { type: 'unknown' };
}

async function openUrl(input) {
  const info = classifyUrl(input);
  if (info.type === 'video') {
    return { type: 'video', video: await getVideoInfo(info.id) };
  }
  if (info.type === 'playlist') {
    return { type: 'playlist', playlist: await getPlaylist(info.id, { limit: 150 }) };
  }
  if (info.type === 'channel') {
    const channel = await getChannel(info.id, { limit: 30 });
    return { type: 'channel', channel };
  }
  if (info.type === 'channelUrl') {
    const channel = await getChannelByUrl(info.url, { limit: 30 });
    if (!channel.channelId) throw new Error('No se pudo identificar el canal');
    return { type: 'channel', channel };
  }
  throw new Error('Enlace no reconocido. Pega un enlace de video, canal o playlist de YouTube.');
}

// ---------- herramientas ----------

function mpvConsolePath() {
  const p = mpvPath();
  return isWin ? p.replace(/mpv\.exe$/i, 'mpv.com') : p;
}

function runSimple(exe, args, timeout = 8000) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(exe, args, { windowsHide: true });
    } catch {
      resolve('');
      return;
    }
    let out = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } resolve(out); }, timeout);
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.on('error', () => { clearTimeout(timer); resolve(''); });
    child.on('close', () => { clearTimeout(timer); resolve(out); });
  });
}

async function versions() {
  const [ytOut, mpvOut] = await Promise.all([
    runSimple(ytdlpPath(), ['--version']),
    runSimple(mpvConsolePath(), ['--version']),
  ]);
  const ytdlp = ytOut.trim().split(/\r?\n/)[0] || null;
  const mpvLine = mpvOut.split(/\r?\n/).find((l) => /^mpv\s+/i.test(l)) || '';
  const mpv = mpvLine.replace(/^mpv\s+/i, '').split(/\s+/)[0] || null;
  return { ytdlp, mpv };
}

async function updateYtdlp() {
  const { stdout, stderr } = await run(['-U'], { timeout: 120000 });
  const text = (stdout + '\n' + stderr).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-4).join('\n');
  return { output: text || 'Listo' };
}

module.exports = {
  search,
  getVideoInfo,
  getChannel,
  getChannelByUrl,
  getPlaylist,
  classifyUrl,
  openUrl,
  versions,
  updateYtdlp,
  ytdlpPath,
  mpvPath,
};
