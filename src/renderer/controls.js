'use strict';

/* Barra de controles que se muestra sobre el video en pantalla completa.
   Corre en su propia ventana (controls.html) controlada por el proceso principal. */

const $ = (sel) => document.querySelector(sel);
const API = window.api;

const ICONS = {
  play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4" width="4.5" height="16" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.2" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.8" fill="currentColor" stroke="none"/>',
  prev: '<path d="M6 5v14" stroke-width="2.2"/><path d="M20 5v14L9 12z" fill="currentColor" stroke="none"/>',
  next: '<path d="M18 5v14" stroke-width="2.2"/><path d="M4 5v14l11-7z" fill="currentColor" stroke="none"/>',
  minimize: '<path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/>',
};

function icon(name, size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

function fmtDuration(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) return '';
  const s = Math.max(0, Math.floor(Number(sec)));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p = (x) => String(x).padStart(2, '0');
  return hh > 0 ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
}

let st = null;
let queue = { active: false, hasPrev: false, hasNext: false, index: 0, total: 0, title: '' };
let dragging = false;
let lastActivity = 0;

function render() {
  if (!st || !st.video) return;
  $('#thumb').src = st.video.thumbnail || '';
  $('#title').textContent = st.video.title || '';
  const qOn = !!(queue && queue.active && queue.total > 0);
  const subParts = [];
  if (st.status === 'loading') subParts.push('Resolviendo video con yt-dlp…');
  else if (st.video.channel) subParts.push(st.video.channel);
  if (qOn) subParts.push(`${queue.title} · ${queue.index + 1}/${queue.total}`);
  $('#sub').textContent = subParts.join(' · ');
  const prev = $('#prev');
  const next = $('#next');
  prev.style.display = qOn ? '' : 'none';
  next.style.display = qOn ? '' : 'none';
  prev.disabled = !qOn || !queue.hasPrev;
  next.disabled = !qOn || !queue.hasNext;
  prev.title = qOn && queue.hasPrev ? 'Anterior en la playlist' : 'No hay anterior';
  next.title = qOn && queue.hasNext ? 'Siguiente en la playlist' : 'No hay siguiente';

  const loading = st.status === 'loading';
  const toggle = $('#toggle');
  toggle.disabled = loading;
  toggle.innerHTML = loading ? '<span class="spinner"></span>' : icon(st.paused ? 'play' : 'pause', 22);
  toggle.title = st.paused ? 'Reanudar (Espacio)' : 'Pausar (Espacio)';

  const dur = st.duration || st.video.duration || 0;
  const timeEl = $('#time');
  if (st.video.live) {
    $('#pos').textContent = '';
    $('#sep').style.display = 'none';
    $('#dur').textContent = '● EN VIVO';
    timeEl.classList.add('live');
    $('#fill').style.width = '0%';
  } else {
    $('#sep').style.display = '';
    timeEl.classList.remove('live');
    $('#pos').textContent = fmtDuration(st.position || 0);
    $('#dur').textContent = fmtDuration(dur);
    $('#fill').style.width = dur > 0 ? Math.min(100, ((st.position || 0) / dur) * 100) + '%' : '0%';
  }
  if (!dragging) $('#vol').value = Math.round((st.volume ?? 0.85) * 100);

  const audioBtn = $('#audio');
  const subsBtn = $('#subs');
  const audioTracks = st.audioTracks || [];
  audioBtn.disabled = loading || !audioTracks.length;
  audioBtn.title = st.audioLabel ? `Pista de audio: ${st.audioLabel}` : 'Pista de audio';
  subsBtn.disabled = loading;
  subsBtn.title = st.subtitleLabel ? `Subtítulos: ${st.subtitleLabel}` : 'Subtítulos (desactivados)';
  subsBtn.classList.toggle('active', !!st.subtitleTrackId);
}

function activity() {
  const now = Date.now();
  if (now - lastActivity < 400) return;
  lastActivity = now;
  API.controlsActivity().catch(() => {});
}

window.addEventListener('DOMContentLoaded', async () => {
  $('#stop').innerHTML = icon('stop', 18);
  $('#exit').innerHTML = icon('minimize', 18);
  $('#volIcon').innerHTML = icon('volume', 18);
  $('#toggle').innerHTML = icon('play', 22);
  $('#prev').innerHTML = icon('prev', 18);
  $('#next').innerHTML = icon('next', 18);

  $('#toggle').addEventListener('click', () => {
    activity();
    API.playerTogglePause().catch(() => {});
  });
  $('#prev').addEventListener('click', () => {
    activity();
    API.playerQueueStep(-1).catch(() => {});
  });
  $('#next').addEventListener('click', () => {
    activity();
    API.playerQueueStep(1).catch(() => {});
  });
  $('#stop').addEventListener('click', () => API.playerStop().catch(() => {}));
  $('#audio').addEventListener('click', () => {
    activity();
    API.playerAudioMenu().catch(() => {});
  });
  $('#subs').addEventListener('click', () => {
    activity();
    API.playerSubtitleMenu().catch(() => {});
  });
  $('#exit').addEventListener('click', () => API.playerSetFullscreen(false).catch(() => {}));

  const vol = $('#vol');
  vol.addEventListener('pointerdown', () => { dragging = true; });
  vol.addEventListener('input', () => {
    activity();
    API.playerSetVolume(Number(vol.value)).catch(() => {});
  });
  const stopDrag = () => { dragging = false; };
  vol.addEventListener('change', stopDrag);
  vol.addEventListener('pointerup', stopDrag);
  vol.addEventListener('blur', stopDrag);

  document.addEventListener('mousemove', activity);
  document.addEventListener('pointerdown', activity);

  try {
    st = await API.playerState();
  } catch { /* ignore */ }
  try {
    const q = await API.playerQueueState();
    if (q) queue = q;
  } catch { /* ignore */ }
  render();
  API.onPlayerState((next) => {
    st = next;
    render();
  });
  API.onQueue((q) => {
    queue = q || queue;
    render();
  });
});
