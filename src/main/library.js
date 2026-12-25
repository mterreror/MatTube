'use strict';

/**
 * Biblioteca local: suscripciones, playlists guardadas, historial y ajustes.
 * Todo vive en un único JSON dentro de userData; no hay cuentas ni nube.
 */

const fs = require('node:fs');
const path = require('node:path');

const defaults = () => ({
  subscriptions: [],
  playlists: [],
  history: [],
  settings: { maxHeight: 1080, volume: 85, embedPlayer: true },
});

class Library {
  constructor(file) {
    this.file = file;
    this.data = defaults();
    this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const base = defaults();
      this.data = {
        ...base,
        ...parsed,
        settings: { ...base.settings, ...(parsed.settings || {}) },
      };
      for (const k of ['subscriptions', 'playlists', 'history']) {
        if (!Array.isArray(this.data[k])) this.data[k] = [];
      }
    } catch {
      this.data = defaults();
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('No se pudo guardar la biblioteca:', err.message);
    }
  }

  snapshot() {
    return JSON.parse(JSON.stringify(this.data));
  }

  // ----- suscripciones -----

  toggleSubscription(channel) {
    const id = channel && channel.id;
    if (!id) throw new Error('Canal inválido');
    const idx = this.data.subscriptions.findIndex((s) => s.id === id);
    if (idx >= 0) {
      this.data.subscriptions.splice(idx, 1);
      this.save();
      return { subscribed: false, library: this.snapshot() };
    }
    this.data.subscriptions.unshift({
      id,
      name: channel.name || 'Canal',
      thumbnail: channel.thumbnail || null,
      addedAt: Date.now(),
    });
    this.save();
    return { subscribed: true, library: this.snapshot() };
  }

  // ----- playlists -----

  addPlaylist(p) {
    if (!p || !p.id) throw new Error('Playlist inválida');
    const entry = {
      id: String(p.id),
      title: p.title || 'Playlist',
      channel: p.channel || '',
      count: p.count ?? null,
      addedAt: Date.now(),
    };
    const idx = this.data.playlists.findIndex((x) => x.id === entry.id);
    if (idx >= 0) this.data.playlists[idx] = { ...this.data.playlists[idx], ...entry, addedAt: this.data.playlists[idx].addedAt || Date.now() };
    else this.data.playlists.unshift(entry);
    this.save();
    return { library: this.snapshot() };
  }

  removePlaylist(id) {
    this.data.playlists = this.data.playlists.filter((x) => x.id !== id);
    this.save();
    return { library: this.snapshot() };
  }

  // ----- historial -----

  touchProgress(id, position, duration) {
    const h = this.data.history.find((x) => x.id === id);
    if (!h) return false;
    let progress = 0;
    if (position > 15 && (!duration || position < duration - 15)) progress = Math.round(position);
    if (h.progress !== progress) {
      h.progress = progress;
      return true;
    }
    return false;
  }

  addHistory(video) {
    const id = video.id;
    const idx = this.data.history.findIndex((h) => h.id === id);
    const prev = idx >= 0 ? this.data.history[idx] : null;
    if (idx >= 0) this.data.history.splice(idx, 1);
    this.data.history.unshift({
      id,
      title: video.title || '',
      channel: video.channel || '',
      channelId: video.channelId || null,
      duration: video.duration ?? null,
      thumbnail: video.thumbnail || null,
      live: video.live || (prev && prev.live) || null,
      watchedAt: Date.now(),
      progress: prev ? prev.progress || 0 : 0,
    });
    if (this.data.history.length > 300) this.data.history.length = 300;
    this.save();
    return { library: this.snapshot() };
  }

  removeHistory(id) {
    this.data.history = this.data.history.filter((h) => h.id !== id);
    this.save();
    return { library: this.snapshot() };
  }

  clearHistory() {
    this.data.history = [];
    this.save();
    return { library: this.snapshot() };
  }

  // ----- importación (Google Takeout) -----

  importSubscriptions(list) {
    const existing = new Set(this.data.subscriptions.map((s) => s.id));
    let added = 0;
    for (const s of list || []) {
      if (!s || !s.id || existing.has(s.id)) continue;
      existing.add(s.id);
      this.data.subscriptions.push({ id: s.id, name: s.name || 'Canal', thumbnail: null, addedAt: Date.now() });
      added++;
    }
    if (added) this.save();
    return { added, total: (list || []).length };
  }

  importPlaylists(list) {
    let added = 0;
    let updated = 0;
    for (const p of list || []) {
      if (!p || !p.id) continue;
      const entry = {
        id: String(p.id),
        title: p.title || 'Playlist',
        channel: p.channel || '',
        count: (p.videoIds || []).length,
        addedAt: Date.now(),
        local: true,
        source: p.source || 'takeout',
        videoIds: Array.from(new Set(p.videoIds || [])),
        videos: null, // se resuelven al abrir la playlist
      };
      const idx = this.data.playlists.findIndex((x) => x.id === entry.id);
      if (idx >= 0) {
        entry.addedAt = this.data.playlists[idx].addedAt || Date.now();
        this.data.playlists[idx] = entry;
        updated++;
      } else {
        this.data.playlists.unshift(entry);
        added++;
      }
    }
    this.save();
    return { added, updated, total: (list || []).length };
  }

  /**
   * Sincronización con la cuenta de Google conectada (OAuth).
   * - Agrega/actualiza las playlists y suscripciones que vienen de Google.
   * - Quita las que se habían traído de Google y ya no existen en la cuenta.
   * - Respeta las suscripciones y playlists agregadas a mano o por Takeout.
   */
  syncGoogle({ subscriptions = [], playlists = [] } = {}) {
    // --- suscripciones ---
    const incomingSubs = new Map(subscriptions.map((s) => [s.id, s]));
    let subsRemoved = 0;
    this.data.subscriptions = this.data.subscriptions.filter((s) => {
      if (s.source === 'google' && !incomingSubs.has(s.id)) {
        subsRemoved++;
        return false;
      }
      return true;
    });
    const subIds = new Set(this.data.subscriptions.map((s) => s.id));
    let subsAdded = 0;
    for (const s of subscriptions) {
      if (!s || !s.id || subIds.has(s.id)) continue;
      subIds.add(s.id);
      this.data.subscriptions.push({
        id: s.id,
        name: s.name || 'Canal',
        thumbnail: s.thumbnail || null,
        addedAt: Date.now(),
        source: 'google',
      });
      subsAdded++;
    }

    // --- playlists ---
    const incomingIds = new Set(playlists.map((p) => p.id));
    let plRemoved = 0;
    this.data.playlists = this.data.playlists.filter((p) => {
      if (p.source === 'google' && !incomingIds.has(p.id)) {
        plRemoved++;
        return false;
      }
      return true;
    });
    let plAdded = 0;
    let plUpdated = 0;
    for (const p of playlists) {
      if (!p || !p.id) continue;
      const videos = Array.isArray(p.videos) ? p.videos : [];
      const videoIds = videos.length ? videos.map((v) => v.id) : Array.from(new Set(p.videoIds || []));
      const entry = {
        id: String(p.id),
        title: p.title || 'Playlist',
        channel: p.channel || '',
        count: videoIds.length,
        addedAt: Date.now(),
        local: true,
        source: 'google',
        videoIds,
        videos: videos.length ? videos : null,
      };
      const idx = this.data.playlists.findIndex((x) => x.id === entry.id);
      if (idx >= 0) {
        entry.addedAt = this.data.playlists[idx].addedAt || Date.now();
        this.data.playlists[idx] = entry;
        plUpdated++;
      } else {
        this.data.playlists.unshift(entry);
        plAdded++;
      }
    }

    this.save();
    return {
      subscriptions: { added: subsAdded, removed: subsRemoved, total: subscriptions.length },
      playlists: { added: plAdded, updated: plUpdated, removed: plRemoved, total: playlists.length },
    };
  }

  findPlaylist(id) {
    return this.data.playlists.find((p) => p.id === id) || null;
  }

  setPlaylistVideos(id, videos) {
    const p = this.findPlaylist(id);
    if (!p) return null;
    p.videos = videos;
    this.save();
    return p;
  }

  // ----- ajustes -----

  setSettings(partial) {
    const next = { ...this.data.settings, ...(partial || {}) };
    // saneamiento básico
    next.maxHeight = [720, 1080, 1440, 2160].includes(Number(next.maxHeight)) ? Number(next.maxHeight) : 1080;
    next.volume = Math.min(100, Math.max(0, Math.round(Number(next.volume))));
    if (!Number.isFinite(next.volume)) next.volume = 85;
    next.embedPlayer = next.embedPlayer !== false;
    this.data.settings = next;
    this.save();
    return { settings: { ...next } };
  }
}

module.exports = Library;
