'use strict';

/* Prueba rápida del backend sin Electron: node scripts/backend-test.js */

const YT = require('../src/main/ytdlp');
const Library = require('../src/main/library');
const { buildFormat } = require('../src/main/player');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

(async () => {
  console.log('binarios:', { ytdlp: YT.ytdlpPath(), mpv: YT.mpvPath() });
  console.log('formato 1080:', buildFormat(1080));

  const t = async (label, fn) => {
    const t0 = Date.now();
    try {
      const r = await fn();
      console.log(`\n[OK] ${label} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      return r;
    } catch (e) {
      console.log(`\n[FAIL] ${label}: ${e.message}`);
      return null;
    }
  };

  const search = await t('search', async () => {
    const r = await YT.search('lofi hip hop', 5);
    console.log(r.map((v) => `${v.id} | ${v.title.slice(0, 40)} | ${v.channel} | ${v.duration ?? 'live'}`).join('\n'));
    return r;
  });

  const video = await t('getVideoInfo', async () => {
    const r = await YT.getVideoInfo('dQw4w9WgXcQ');
    console.log({ id: r.id, title: r.title, channel: r.channel, channelId: r.channelId, duration: r.duration, views: r.views, likes: r.likes, date: r.uploadDate, chapters: r.chapters.length, desc: r.description.slice(0, 60) });
    return r;
  });

  const ch = await t('getChannelByUrl @handle', async () => {
    const r = await YT.getChannelByUrl('https://www.youtube.com/@LofiGirl', { limit: 3 });
    console.log({ channelId: r.channelId, title: r.title, videos: r.videos.map((v) => v.title.slice(0, 40)) });
    return r;
  });

  if (ch && ch.channelId) {
    await t('getChannel id', async () => {
      const r = await YT.getChannel(ch.channelId, { limit: 3 });
      console.log({ channelId: r.channelId, title: r.title, n: r.videos.length });
      return r;
    });
  }

  await t('getPlaylist', async () => {
    const r = await YT.getPlaylist('https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI', { limit: 5 });
    console.log({ id: r.id, title: r.title, channel: r.channel, count: r.count, videos: r.videos.map((v) => `${v.id} ${v.title.slice(0, 30)}`) });
    return r;
  });

  await t('classifyUrl', async () => {
    console.log([
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ?t=10',
      'https://www.youtube.com/shorts/abcDEF12345',
      'https://www.youtube.com/playlist?list=PL123',
      'https://www.youtube.com/channel/UCabc',
      'https://www.youtube.com/@LofiGirl',
      'https://www.youtube.com/watch?v=abc&list=PLxyz',
      'https://example.com/foo',
    ].map((u) => `${u} -> ${JSON.stringify(YT.classifyUrl(u))}`).join('\n'));
  });

  await t('versions', async () => {
    const v = await YT.versions();
    console.log(v);
    return v;
  });

  await t('library', async () => {
    const file = path.join(os.tmpdir(), `mattube-test-${Date.now()}.json`);
    const lib = new Library(file);
    lib.toggleSubscription({ id: 'UC1234567890', name: 'Canal Test' });
    lib.addHistory({ id: 'vid1', title: 'Video 1', channel: 'Canal Test', duration: 600, thumbnail: 'x' });
    lib.touchProgress('vid1', 120, 600);
    lib.addPlaylist({ id: 'PL1', title: 'Lista', channel: 'C', count: 10 });
    lib.setSettings({ maxHeight: 2160, volume: 50 });
    const lib2 = new Library(file);
    console.log(JSON.stringify(lib2.snapshot()));
    fs.unlinkSync(file);
    return true;
  });
})();
