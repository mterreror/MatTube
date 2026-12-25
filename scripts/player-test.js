'use strict';

/* Prueba headless del reproductor (mpv + IPC): node scripts/player-test.js */

process.env.MATTUBE_MPV_EXTRA = '--vo=null --ao=null';

const { Player } = require('../src/main/player');
const YT = require('../src/main/ytdlp');

const player = new Player({
  mpvPath: YT.mpvPath,
  ytdlpPath: YT.ytdlpPath,
  getSettings: () => ({ maxHeight: 1080, volume: 60 }),
});

const result = { playing: false, maxPos: 0, paused: false, resumed: false, volume: null, ended: null, error: null, events: 0 };
let stage = 0;
let stageTime = Date.now();

player.on('error', (e) => { result.error = e.message; console.log('[error]', e.message); });
player.on('ended', (e) => { result.ended = { pos: Math.round(e.position), completed: e.completed }; });
player.on('state', (st) => {
  result.events++;
  if (st.status === 'playing') result.playing = true;
  if (typeof st.position === 'number' && st.position > result.maxPos) result.maxPos = st.position;
  if (st.status === 'playing' && st.paused === true) result.paused = true;
  if (result.paused && st.status === 'playing' && st.paused === false) result.resumed = true;
  if (typeof st.volume === 'number') result.volume = st.volume;
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, ms, label) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return true;
    await sleep(150);
  }
  console.log('[timeout]', label, JSON.stringify({ ...result, maxPos: Math.round(result.maxPos * 10) / 10 }));
  return false;
};

(async () => {
  const t0 = Date.now();
  console.log('▶ play dQw4w9WgXcQ (headless)…');
  player.play({ id: 'dQw4w9WgXcQ', title: 'Rick Astley - Never Gonna Give You Up', channel: 'Rick Astley', duration: 213 }, { start: 0 });

  if (!(await waitFor(() => result.maxPos >= 2.5, 30000, 'arranque/tiempo'))) { process.exit(1); }
  console.log(`✓ reproduce: pos=${result.maxPos.toFixed(1)}s a los ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  stage = 1;
  player.togglePause();
  if (!(await waitFor(() => result.paused, 5000, 'pausa'))) { process.exit(1); }
  const posAtPause = result.maxPos;
  await sleep(1200);
  if (result.maxPos > posAtPause + 0.8) { console.log('✗ el tiempo siguió avanzando en pausa'); process.exit(1); }
  console.log(`✓ pausa: pos congelada en ${result.maxPos.toFixed(1)}s`);

  player.setVolume(30);
  await sleep(300);
  console.log(`✓ volumen: ${Math.round((result.volume || 0) * 100)}%`);

  player.togglePause();
  if (!(await waitFor(() => result.maxPos > posAtPause + 1, 8000, 'reanudar'))) { process.exit(1); }
  console.log(`✓ reanudado: pos=${result.maxPos.toFixed(1)}s`);

  player.stop();
  await sleep(300);
  console.log('ended:', JSON.stringify(result.ended), '| error:', result.error);
  console.log(`✓ prueba completa en ${((Date.now() - t0) / 1000).toFixed(1)}s (eventos de estado: ${result.events})`);
  process.exit(result.ended && !result.error ? 0 : 1);
})();
