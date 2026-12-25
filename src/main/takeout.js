'use strict';

/**
 * Importador de Google Takeout (YouTube y YouTube Music).
 *
 * Lee el .zip sin extraerlo completo y reconoce, por contenido y no por idioma
 * de la carpeta:
 *   - subscriptions.csv  (Channel Id, Channel Url, Channel Title)
 *   - playlists/playlists.csv (metadatos: id, título, descripción...)
 *   - playlists/*.csv (vídeos: Video ID + timestamp; uno por playlist o combinados)
 *
 * Devuelve { subscriptions: [{id, name}], playlists: [{id, title, videoIds, ...}] }.
 */

const yauzl = require('yauzl');

// ---------- CSV ----------

function parseCsv(text) {
  const s = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\r') {
      // ignorar
    } else {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

function findCol(header, regex) {
  for (let i = 0; i < header.length; i++) {
    if (regex.test(String(header[i] || '').trim())) return i;
  }
  return -1;
}

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function shortHash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const VIDEO_ID = /^[\w-]{11}$/;
const PLAYLIST_ID = /(?:PL|UU|OL|LL|FL|EL)[A-Za-z0-9_-]{10,}/;

// ---------- lectura del ZIP (sólo CSV pequeños) ----------

function readTakeoutCsvs(zipPath) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err) {
        reject(new Error('No se pudo abrir el ZIP: ' + err.message));
        return;
      }
      const files = [];
      zipfile.on('error', (e) => reject(new Error('Error leyendo el ZIP: ' + e.message)));
      zipfile.on('entry', (entry) => {
        const name = entry.fileName.replace(/\\/g, '/');
        const low = name.toLowerCase();
        const base = low.split('/').pop();
        const isSubs = base === 'subscriptions.csv';
        const isPlaylists = /\/playlists?\//.test(low) || base === 'playlists.csv';
        const tooBig = entry.uncompressedSize > 60 * 1024 * 1024;
        if ((!isSubs && !isPlaylists) || tooBig) {
          zipfile.readEntry();
          return;
        }
        zipfile.openReadStream(entry, (e2, stream) => {
          if (e2) {
            zipfile.readEntry();
            return;
          }
          const chunks = [];
          stream.on('data', (c) => chunks.push(c));
          stream.on('error', () => zipfile.readEntry());
          stream.on('end', () => {
            files.push({ name, base, isSubs, isPlaylists, text: Buffer.concat(chunks).toString('utf8') });
            zipfile.readEntry();
          });
        });
      });
      zipfile.on('end', () => resolve(files));
      zipfile.readEntry();
    });
  });
}

// ---------- parseo ----------

function parseSubscriptions(files) {
  const out = [];
  const seen = new Set();
  for (const f of files.filter((x) => x.isSubs)) {
    const rows = parseCsv(f.text);
    if (!rows.length) continue;
    const header = rows[0].map((c) => String(c || '').trim());
    let iId = findCol(header, /channel\s*id/i);
    let iName = findCol(header, /channel\s*title|channel\s*name|t[ií]tulo|nombre/i);
    let iUrl = findCol(header, /channel\s*url/i);
    let dataRows = rows.slice(1);
    // Sin cabecera reconocible: detectar por el contenido (ID UC..., URL, nombre)
    if (iId < 0) {
      const sample = rows[0];
      const idIdx = sample.findIndex((c) => /^UC[\w-]{20,}$/.test(String(c || '').trim()));
      if (idIdx < 0) continue;
      const urlIdx = sample.findIndex((c) => /youtube\.com|youtu\.be/i.test(String(c || '')));
      const nameIdx = sample.findIndex((c, ix) => ix !== idIdx && ix !== urlIdx && String(c || '').trim());
      iId = idIdx;
      iUrl = urlIdx;
      iName = nameIdx;
      dataRows = rows;
    }
    for (const r of dataRows) {
      let id = String(r[iId] || '').trim();
      if (!/^UC[\w-]{20,}$/.test(id) && iUrl >= 0) {
        const m = String(r[iUrl] || '').match(/\/channel\/(UC[\w-]{20,})/);
        if (m) id = m[1];
      }
      if (!/^UC[\w-]{20,}$/.test(id)) continue;
      const name = (iName >= 0 ? String(r[iName] || '').trim() : '') || id;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: name.slice(0, 120) });
    }
  }
  return out;
}

function parsePlaylists(files) {
  const meta = new Map(); // id -> {id, title, description, order}
  const videoFiles = []; // {name, base, videoIds}
  const combined = new Map(); // id -> {id, title, videoIds}
  let order = 0;

  for (const f of files.filter((x) => x.isPlaylists)) {
    const rows = parseCsv(f.text);
    if (rows.length < 2) continue;
    const header = rows[0].map((c) => String(c || '').trim());
    const iVideo = findCol(header, /video\s*id/i);
    const iPlId = findCol(header, /playlist\s*id/i);
    const iPlTitle = findCol(header, /playlist\s*title|playlist\s*name|t[ií]tulo/i);
    const iDesc = findCol(header, /description|descripci[oó]n/i);
    const iCount = findCol(header, /video\s*count|playlist\s*count|cantidad/i);

    // 1) Metadatos de playlists (una fila por playlist, sin columna de video)
    if (iVideo < 0 && iPlId >= 0) {
      for (const r of rows.slice(1)) {
        const id = String(r[iPlId] || '').trim();
        if (!id) continue;
        meta.set(id, {
          id,
          title: (iPlTitle >= 0 && String(r[iPlTitle] || '').trim()) || 'Playlist',
          description: iDesc >= 0 ? String(r[iDesc] || '').trim() : '',
          count: iCount >= 0 ? Number(r[iCount]) || null : null,
          order: order++,
        });
      }
      continue;
    }

    if (iVideo < 0) continue;

    // 2) Vídeos + playlist en el mismo archivo
    if (iPlId >= 0) {
      for (const r of rows.slice(1)) {
        const plId = String(r[iPlId] || '').trim();
        const vid = String(r[iVideo] || '').trim();
        if (!plId || !VIDEO_ID.test(vid)) continue;
        if (!combined.has(plId)) {
          combined.set(plId, {
            id: plId,
            title: (iPlTitle >= 0 && String(r[iPlTitle] || '').trim()) || null,
            videoIds: [],
          });
        }
        const c = combined.get(plId);
        if (!c.videoIds.includes(vid)) c.videoIds.push(vid);
        if (!meta.has(plId)) {
          meta.set(plId, { id: plId, title: c.title || 'Playlist', description: '', count: null, order: order++ });
        }
      }
      continue;
    }

    // 3) Un archivo de vídeos por playlist (Video ID, timestamp...)
    const videoIds = [];
    for (const r of rows.slice(1)) {
      const vid = String(r[iVideo] || '').trim();
      if (VIDEO_ID.test(vid) && !videoIds.includes(vid)) videoIds.push(vid);
    }
    if (videoIds.length) videoFiles.push({ name: f.name, base: f.base, videoIds });
  }

  // Asignar cada archivo de vídeos a su playlist
  const result = [];
  const byId = new Map();
  const add = (id, title, videoIds, description) => {
    if (byId.has(id)) {
      byId.get(id).videoIds = videoIds;
      return;
    }
    const entry = {
      id,
      title: title || 'Playlist',
      channel: '',
      description: description || '',
      videoIds: Array.from(new Set(videoIds || [])),
      source: 'takeout',
    };
    byId.set(id, entry);
    result.push(entry);
  };

  // Primero las que tienen metadatos (en su orden), aunque no tengan archivo de vídeos
  const metaList = [...meta.values()].sort((a, b) => a.order - b.order);
  for (const m of metaList) {
    const vids = combined.has(m.id) ? combined.get(m.id).videoIds : [];
    add(m.id, m.title, vids, m.description);
  }

  const assigned = new Set();
  const takeFileFor = (plId, videoIds) => {
    const e = byId.get(plId);
    if (!e) return;
    if (!e.videoIds.length) e.videoIds = videoIds;
    assigned.add(plId);
  };

  for (const vf of videoFiles) {
    if (vf.videoIds.length === 0) continue;
    // a) por ID de playlist dentro del nombre del archivo
    const m = vf.name.match(PLAYLIST_ID);
    if (m && byId.has(m[0])) {
      takeFileFor(m[0], vf.videoIds);
      continue;
    }
    // b) por coincidencia del título normalizado con el nombre del archivo
    const fileNorm = norm(vf.base.replace(/\.csv$/i, ''));
    let matched = null;
    for (const m2 of metaList) {
      if (assigned.has(m2.id)) continue;
      const tnorm = norm(m2.title);
      if (tnorm && tnorm.length >= 3 && (fileNorm.includes(tnorm) || tnorm.includes(fileNorm.replace(PLAYLIST_ID, '').trim()))) {
        matched = m2;
        break;
      }
    }
    if (matched) {
      takeFileFor(matched.id, vf.videoIds);
      continue;
    }
    // c) playlist sin metadatos: usar el ID si aparece en el nombre, o uno local
    let id = m ? m[0] : null;
    if (!id) {
      const base = vf.base.replace(/\.csv$/i, '').replace(PLAYLIST_ID, '').replace(/[-_ ]+$/, '').trim();
      id = 'takeout-' + shortHash(vf.base);
      add(id, base || 'Playlist importada', vf.videoIds, '');
    } else if (!byId.has(id)) {
      const base = vf.base.replace(/\.csv$/i, '').replace(id, '').replace(/[-_ ]+$/, '').trim();
      add(id, base || 'Playlist importada', vf.videoIds, '');
    } else {
      takeFileFor(id, vf.videoIds);
    }
    assigned.add(id);
  }

  return result;
}

async function parseTakeoutZip(zipPath) {
  const files = await readTakeoutCsvs(zipPath);
  const subscriptions = parseSubscriptions(files);
  const playlists = parsePlaylists(files);
  return { subscriptions, playlists, filesRead: files.length };
}

module.exports = { parseTakeoutZip, parseCsv, parseSubscriptions, parsePlaylists };
