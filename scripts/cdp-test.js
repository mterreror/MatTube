'use strict';

/* Prueba de UI por CDP (requiere la app abierta con MATTUBE_RDP=9222).
   node scripts/cdp-test.js <paso>
   pasos: search | video | play | state | pause | resume | stop | home | settings | screenshot <archivo>
*/

const fs = require('node:fs');
const path = require('node:path');

const RDP = 'http://127.0.0.1:' + (process.env.MATTUBE_RDP || '9222');
const SHOTS = path.join(__dirname, '..', 'shots');

async function main() {
  const [step, arg] = process.argv.slice(2);
  const targets = await (await fetch(RDP + '/json')).json();
  const targetFile = process.env.MATTUBE_TARGET || 'index.html';
  const page = targets.find((t) => t.type === 'page' && t.url.includes(targetFile));
  if (!page) throw new Error('No se encontró la ventana de la app');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message)); else resolve(m.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails));
    return r.result.value;
  };
  const shot = async (file) => {
    fs.mkdirSync(SHOTS, { recursive: true });
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const out = path.join(SHOTS, file);
    fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
    return out;
  };

  fs.mkdirSync(SHOTS, { recursive: true });

  switch (step) {
    case 'search': {
      await evaluate(`(() => { const i = document.querySelector('#search-input'); i.value = ${JSON.stringify(arg || 'lofi hip hop')}; document.querySelector('#search-form').requestSubmit(); })()`);
      // esperar a que aparezcan tarjetas reales
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 400));
        const n = await evaluate(`document.querySelectorAll('#view .card:not(.sk-card)').length`);
        if (n > 0) break;
      }
      const info = await evaluate(`({ title: document.querySelector('#view h1')?.textContent, cards: document.querySelectorAll('#view .card:not(.sk-card)').length, first: [...document.querySelectorAll('#view .card-title')].slice(0,3).map(e => e.textContent) })`);
      console.log('search:', JSON.stringify(info));
      console.log(await shot('02-search.png'));
      break;
    }
    case 'video': {
      await evaluate(`document.querySelectorAll('#view .card:not(.sk-card)')[${Number(arg) || 0}]?.click()`);
      for (let i = 0; i < 50; i++) {
        await new Promise((r) => setTimeout(r, 400));
        const ready = await evaluate(`!!document.querySelector('.video-title')`);
        if (ready) break;
      }
      const info = await evaluate(`({ title: document.querySelector('.video-title')?.textContent, meta: document.querySelector('.video-meta-row')?.textContent, channel: document.querySelector('.channel-name')?.textContent, hasStage: !!document.querySelector('.stage'), chapters: document.querySelectorAll('.chapter').length })`);
      console.log('video:', JSON.stringify(info));
      console.log(await shot('03-video.png'));
      break;
    }
    case 'play': {
      await evaluate(`document.querySelector('.stage-play')?.click()`);
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 500));
        const st = await evaluate(`window.api.playerState()`);
        if (st.status === 'playing' && st.position > 1.5) break;
      }
      const st = await evaluate(`window.api.playerState()`);
      console.log('state:', JSON.stringify(st));
      console.log(await shot('04-video-playing.png'));
      break;
    }
    case 'state': {
      console.log(JSON.stringify(await evaluate(`window.api.playerState()`)));
      break;
    }
    case 'pause': {
      await evaluate(`window.api.playerTogglePause()`);
      await new Promise((r) => setTimeout(r, 900));
      console.log('paused ->', JSON.stringify(await evaluate(`window.api.playerState()`)));
      break;
    }
    case 'resume': {
      await evaluate(`window.api.playerTogglePause()`);
      await new Promise((r) => setTimeout(r, 1500));
      console.log('resumed ->', JSON.stringify(await evaluate(`window.api.playerState()`)));
      break;
    }
    case 'stop': {
      await evaluate(`window.api.playerStop()`);
      await new Promise((r) => setTimeout(r, 600));
      console.log('stopped ->', JSON.stringify(await evaluate(`window.api.playerState()`)));
      console.log(await shot('05-after-stop.png'));
      break;
    }
    case 'home': {
      await evaluate(`document.querySelector('#nav .nav-item[data-nav="home"]').click()`);
      await new Promise((r) => setTimeout(r, 600));
      console.log(await shot(arg || '01-home.png'));
      break;
    }
    case 'settings': {
      await evaluate(`document.querySelector('#nav-bottom .nav-item[data-nav="settings"]').click()`);
      await new Promise((r) => setTimeout(r, 1800));
      console.log(await evaluate(`document.querySelector('.kv')?.textContent`));
      console.log(await shot('06-settings.png'));
      break;
    }
    case 'screenshot': {
      console.log(await shot(arg || 'shot.png'));
      break;
    }
    case 'history': {
      await evaluate(`document.querySelector('#nav .nav-item[data-nav="history"]').click()`);
      await new Promise((r) => setTimeout(r, 500));
      console.log(await evaluate(`({ rows: document.querySelectorAll('#view .row').length, titles: [...document.querySelectorAll('#view .row-title')].map(e => e.textContent), progress: document.querySelectorAll('#view .progress-fill').length })`));
      console.log(await shot('07-history.png'));
      break;
    }
    case 'key': {
      const keys = {
        space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
        esc: { key: 'Escape', code: 'Escape', vk: 27 },
        right: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
        left: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
        up: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
        down: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
        f: { key: 'f', code: 'KeyF', vk: 70, text: 'f' },
        a: { key: 'a', code: 'KeyA', vk: 65, text: 'a' },
      };
      const k = keys[arg] || { key: arg, code: '', vk: 0, text: arg };
      const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: k.text });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      console.log('key:', arg);
      break;
    }
    case 'eval': {
      console.log(JSON.stringify(await evaluate(arg)));
      break;
    }
    case 'errors': {
      const logs = await evaluate(`window.__errs || []`);
      console.log(JSON.stringify(logs));
      break;
    }
    default:
      console.log('paso desconocido:', step);
  }
  ws.close();
}

main().catch((err) => { console.error('FALLO:', err.message); process.exit(1); });
