#!/usr/bin/env node
/* ============================================================
   Compila el APK de MatTube (Android / Android TV / Fire TV) sin Gradle:
   aapt2 (recursos) + javac + D8 (r8.jar) + aapt (empaquetar) +
   fix_zip.py + zipalign + apksigner.

   Uso:  node android/build.mjs
   Salida: android/MatTube.apk  y  android/MatTube-v<versión>.apk
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const APP = path.join(HERE, 'app', 'src', 'main');
const BUILD = path.join(HERE, 'build');
const KEYSTORE_DIR = path.join(HERE, 'keystore');
const KEYSTORE = path.join(KEYSTORE_DIR, 'mattube.jks');
const KS_PASS = 'mattube123';
const KS_ALIAS = 'mattube';

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION_NAME = pkg.version || '0.5.1';
const VERSION_CODE = Number(VERSION_NAME.split('.').map((n) => parseInt(n, 10) || 0).reduce((a, b) => a * 100 + b, 0)) || 5;
const MIN_SDK = 22; // Android 5.1 / Fire OS 5
const OUT_NAME = `MatTube-v${VERSION_NAME}.apk`;

const log = (...a) => console.log('•', ...a);

// ---------- SDK ----------
const SDK =
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  path.join(process.env.LOCALAPPDATA || process.env.HOME || '', 'Android', 'Sdk');
const BT = fs.existsSync(path.join(SDK, 'build-tools', '34.0.0')) ? path.join(SDK, 'build-tools', '34.0.0') : path.join(SDK, 'build-tools', fs.readdirSync(path.join(SDK, 'build-tools')).sort().pop());
const ANDROID_JAR = path.join(SDK, 'platforms', 'android-34', 'android.jar');
const AAPT2 = path.join(BT, 'aapt2.exe');
const AAPT = path.join(BT, 'aapt.exe');
const ZIPALIGN = path.join(BT, 'zipalign.exe');
const APKSIGNER_JAR = path.join(BT, 'lib', 'apksigner.jar');

// ---------- JDK 17 portátil (android/build/jdk17) ----------
function findJdk() {
  const candidates = [];
  const portable = path.join(BUILD, 'jdk17');
  if (fs.existsSync(path.join(portable, 'bin', 'javac.exe'))) candidates.push(portable);
  if (process.env.JAVA_HOME) candidates.push(process.env.JAVA_HOME);
  for (const p of ['C:/Program Files/Android/Android Studio/jbr', 'C:/Program Files/Android/openjdk', 'C:/Program Files/Android/jdk']) {
    if (fs.existsSync(path.join(p, 'bin', 'javac.exe'))) candidates.push(p);
  }
  if (!candidates.length) throw new Error('No se encontró un JDK 17 (android/build/jdk17).');
  return candidates[0];
}
const JDK = findJdk();
const JAVA = path.join(JDK, 'bin', 'java.exe');
const JAVAC = path.join(JDK, 'bin', 'javac.exe');
const KEYTOOL = path.join(JDK, 'bin', 'keytool.exe');
log(`JDK: ${JDK}`);

const R8_JARS = fs.existsSync(path.join(BUILD)) ? fs.readdirSync(path.join(BUILD)).filter((f) => /^r8-[\d.]+\.jar$/.test(f)) : [];
if (!R8_JARS.length) throw new Error('Falta r8-*.jar en android/build (D8 moderno para bytecode Java 17).');
const R8_JAR = path.join(BUILD, R8_JARS.sort().pop());

for (const [label, p] of [['android.jar', ANDROID_JAR], ['aapt2.exe', AAPT2], ['aapt.exe', AAPT], ['zipalign.exe', ZIPALIGN], ['apksigner.jar', APKSIGNER_JAR], ['r8.jar', R8_JAR]]) {
  if (!fs.existsSync(p)) throw new Error(`Falta ${label}: ${p}`);
}

function run(exe, args, opts = {}) {
  try {
    return execFileSync(exe, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  } catch (err) {
    const out = `${err.stdout || ''}\n${err.stderr || ''}`.trim();
    throw new Error(`Falló ${path.basename(exe)}:\n${out || err.message}`);
  }
}

// ---------- librerías: elegir la versión más alta de cada artefacto ----------
function cmpVer(a, b) {
  const pa = String(a).split(/[.\-]/), pb = String(b).split(/[.\-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '0', y = pb[i] ?? '0';
    const nx = Number(x), ny = Number(y);
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) { if (nx !== ny) return nx - ny; }
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
function collectLibs() {
  const dirs = [path.join(BUILD, 'libs-src'), path.join(BUILD, 'libs-src', 'exo')];
  const best = new Map(); // base -> {ver, file}
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.jar')) continue;
      const m = f.replace(/\.jar$/, '').match(/^(.*?)-(\d[\w.\-]*)$/);
      const base = (m ? m[1] : f.replace(/\.jar$/, '')).toLowerCase();
      const ver = m ? m[2] : '0';
      const cur = best.get(base);
      if (!cur || cmpVer(ver, cur.ver) > 0) best.set(base, { ver, file: path.join(dir, f) });
    }
  }
  return [...best.values()].map((x) => x.file);
}

function allFiles(dir, ext, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) allFiles(p, ext, out);
    else if (p.endsWith(ext)) out.push(p);
  }
  return out;
}

// Parchea NewPipeExtractor para Android < 13: Utils usa URLEncoder/URLDecoder con Charset
// (API 33) y String.isBlank() (API 33), que provocan NoSuchMethodError en TV antiguos.
function patchLibs(work, libs) {
  const patchJava = path.join(HERE, 'patches', 'newpipe', 'org', 'schabi', 'newpipe', 'extractor', 'utils', 'Utils.java');
  if (!fs.existsSync(patchJava)) return libs;
  log('compilando parche de NewPipeExtractor (compatibilidad Android < 13).');
  const patchClasses = path.join(work, 'patchclasses');
  fs.mkdirSync(patchClasses, { recursive: true });
  const patchClass = path.join(patchClasses, 'org', 'schabi', 'newpipe', 'extractor', 'utils', 'Utils.class');
  run(JAVAC, ['--release', '8', '-encoding', 'UTF-8', '-nowarn', '-classpath', [ANDROID_JAR, ...libs].join(';'), '-d', patchClasses, patchJava]);
  let python = 'python';
  try { run(python, ['--version']); } catch { python = 'py'; }
  const patchedDir = path.join(work, 'libs');
  fs.mkdirSync(patchedDir, { recursive: true });
  return libs.map((jar) => {
    if (!/^NewPipeExtractor-.*\.jar$/.test(path.basename(jar))) return jar;
    const out = path.join(patchedDir, path.basename(jar));
    run(python, [path.join(HERE, 'tools', 'patch_newpipe.py'), jar, patchClass, out]);
    return out;
  });
}

function buildApk() {
  fs.rmSync(path.join(BUILD, 'apk'), { recursive: true, force: true });
  const work = path.join(BUILD, 'apk');
  const gen = path.join(work, 'gen'), classes = path.join(work, 'classes'), dex = path.join(work, 'dex');
  for (const d of [gen, classes, dex]) fs.mkdirSync(d, { recursive: true });
  fs.mkdirSync(KEYSTORE_DIR, { recursive: true });

  const libs = collectLibs();
  log(`Librerías (${libs.length}): ${libs.map((f) => path.basename(f)).join(', ')}`);

  log('aapt2 compile…');
  run(AAPT2, ['compile', '--dir', path.join(APP, 'res'), '-o', path.join(work, 'res.zip')]);

  log('aapt2 link…');
  run(AAPT2, [
    'link',
    '-o', path.join(work, 'base.apk'),
    '-I', ANDROID_JAR,
    '--manifest', path.join(APP, 'AndroidManifest.xml'),
    '-R', path.join(work, 'res.zip'),
    '-A', path.join(APP, 'assets'),
    '--java', gen,
    '--min-sdk-version', String(MIN_SDK),
    '--target-sdk-version', '34',
    '--version-code', String(VERSION_CODE),
    '--version-name', VERSION_NAME,
    '--auto-add-overlay',
  ]);

  log('javac…');
  const rJava = path.join(gen, 'com', 'mat', 'tube', 'R.java');
  const javaFiles = fs.existsSync(rJava) ? [rJava, ...allFiles(path.join(APP, 'java'), '.java')] : allFiles(path.join(APP, 'java'), '.java');
  const classpath = [ANDROID_JAR, ...libs].join(';');
  run(JAVAC, ['--release', '8', '-encoding', 'UTF-8', '-nowarn', '-classpath', classpath, '-d', classes, ...javaFiles]);

  const dexLibs = patchLibs(work, libs);

  log('D8 (dex)…');
  const classFiles = allFiles(classes, '.class');
  run(JAVA, ['-Xmx2g', '-cp', R8_JAR, 'com.android.tools.r8.D8', '--release', '--lib', ANDROID_JAR, '--min-api', String(MIN_SDK), '--output', dex, ...classFiles, ...dexLibs]);
  const dexFiles = fs.readdirSync(dex).filter((f) => f.endsWith('.dex'));
  log(`DEX generados: ${dexFiles.join(', ')}`);

  log('empaquetando…');
  fs.copyFileSync(path.join(work, 'base.apk'), path.join(work, 'unsigned.apk'));
  for (const d of dexFiles) run(AAPT, ['add', path.join(work, 'unsigned.apk'), d], { cwd: dex });

  log('fix_zip.py…');
  let python = 'python';
  try { run(python, ['--version']); } catch { python = 'py'; }
  const fixOut = run(python, [path.join(HERE, 'tools', 'fix_zip.py'), path.join(work, 'unsigned.apk'), path.join(work, 'fixed.apk')]);
  if (fixOut.trim()) log(fixOut.trim());

  log('zipalign…');
  run(ZIPALIGN, ['-f', '-p', '4', path.join(work, 'fixed.apk'), path.join(work, 'aligned.apk')]);

  if (!fs.existsSync(KEYSTORE)) {
    log('creando keystore…');
    run(KEYTOOL, ['-genkeypair', '-keystore', KEYSTORE, '-storepass', KS_PASS, '-keypass', KS_PASS, '-alias', KS_ALIAS, '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=MatTube, OU=Android, O=MatTube, C=DO']);
  }

  log('apksigner sign…');
  const signed = path.join(work, OUT_NAME);
  run(JAVA, ['-jar', APKSIGNER_JAR, 'sign', '--ks', KEYSTORE, '--ks-key-alias', KS_ALIAS, '--ks-pass', `pass:${KS_PASS}`, '--key-pass', `pass:${KS_PASS}`, '--min-sdk-version', String(MIN_SDK), '--out', signed, path.join(work, 'aligned.apk')]);

  const verify = run(JAVA, ['-jar', APKSIGNER_JAR, 'verify', '--verbose', signed]);
  if (!/Verifies/.test(verify)) throw new Error('Firma inválida:\n' + verify);

  fs.copyFileSync(signed, path.join(HERE, OUT_NAME));
  fs.copyFileSync(signed, path.join(HERE, 'MatTube.apk'));
  const mb = (fs.statSync(signed).size / 1024 / 1024).toFixed(2);
  log(`APK listo: ${path.join(HERE, OUT_NAME)} (${mb} MB)`);

  try {
    const badging = run(AAPT, ['dump', 'badging', path.join(HERE, 'MatTube.apk')]);
    const lines = badging.split(/\r?\n/).filter((l) => /^(package|sdkVersion|targetSdkVersion|application-label|launchable-activity|uses-permission)/.test(l));
    console.log('\n' + lines.join('\n'));
    if (!/label='MatTube'/.test(badging)) throw new Error('La etiqueta de la aplicación no es MatTube');
  } catch (e) {
    console.warn('No se pudo leer el badging:', e.message);
  }
}

buildApk();
