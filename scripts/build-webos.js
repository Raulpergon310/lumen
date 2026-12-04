// Builds the Lumen app for LG TVs (webOS) into dist/:
//   dist/webos/                         the app folder (what `ares-package` would take)
//   dist/app.lumen.jellyfin_<v>_all.ipk the package to install with `ares-install` (TV in Developer Mode)
// With --legacy (npm run webos3) it is built for old TVs, webOS 3.x to 6.x (2016–2021, Chromium 38–79):
// the code is turned into ES5 with polyfills and the CSS into what that browser knows (scripts/legacy/).
// That one goes to dist/webos3/ and app.lumen.jellyfin_<v>_all-webos3.ipk.
// The .ipk is written here directly (an "ar" archive with two .tar.gz inside, the same layout as
// ares-package makes), so building it needs nothing beyond Node.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { copyApp } = require('./app-files');

const root = path.join(__dirname, '..');
const pkg = require('../package.json');
const ID = 'app.lumen.jellyfin';
const version = pkg.version;
const legacy = process.argv.includes('--legacy');
const out = path.join(root, 'dist', legacy ? 'webos3' : 'webos');

async function main() {

// ---------- the app folder ----------
emptyDir(out);
copyApp(out, { version, repo: pkg.lumen?.githubRepo || '' });
fs.copyFileSync(path.join(root, 'webos/icon.png'), path.join(out, 'icon.png'));
fs.copyFileSync(path.join(root, 'webos/largeIcon.png'), path.join(out, 'largeIcon.png'));

// A webOS app runs from file://: the page's security policy has to allow its own files.
const indexPath = path.join(out, 'index.html');
const html = fs.readFileSync(indexPath, 'utf8');
const fixed = html.replace(/(default-src|script-src|worker-src|style-src) 'self' app:/g, "$1 'self' app: file:");
if (fixed === html) throw new Error('index.html: no se encontró la política de seguridad que hay que adaptar');
fs.writeFileSync(indexPath, fixed);
if (legacy) await makeLegacy();

const appinfo = {
  id: ID,
  version,
  vendor: 'Lumen',
  type: 'web',
  main: 'index.html',
  title: 'Lumen',
  icon: 'icon.png',
  largeIcon: 'largeIcon.png',
  resolution: '1920x1080',
  bgColor: '#0a0a0c',
  iconColor: '#0a0a0c',
  // Back on the remote goes to the app (tv.js), which closes menus, the player, and finally the app.
  disableBackHistoryAPI: true,
};
fs.writeFileSync(path.join(out, 'appinfo.json'), JSON.stringify(appinfo, null, 2) + '\n');
writeIpk();
}

// Empties a folder, keeping the folders themselves: on Windows a folder that is some terminal's
// current folder can't be deleted, only its contents.
function emptyDir(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      emptyDir(p);
      try { fs.rmdirSync(p); } catch {}
    } else fs.rmSync(p, { force: true });
  }
}

// ---------- old TVs ----------
async function makeLegacy() {
  const { buildLegacyJs } = require('./legacy/js');
  const { legacyCss } = require('./legacy/css');
  await buildLegacyJs(out);
  // Only the two finished scripts stay; the modules and what needs WebAssembly go.
  for (const f of fs.readdirSync(path.join(out, 'js'))) {
    if (['polyfills.js', 'app.legacy.js'].includes(f)) continue;
    const p = path.join(out, 'js', f);
    if (fs.statSync(p).isDirectory()) { emptyDir(p); try { fs.rmdirSync(p); } catch {} } else fs.rmSync(p, { force: true });
  }
  for (const d of ['jassub', 'mediabunny', 'mediabunny-ac3']) fs.rmSync(path.join(out, 'vendor', d), { recursive: true, force: true });

  const cssPath = path.join(out, 'css', 'app.css');
  const extra = fs.readFileSync(path.join(__dirname, 'legacy', 'extra.css'), 'utf8');
  const { css, notes } = legacyCss(fs.readFileSync(cssPath, 'utf8'), { extra });
  fs.writeFileSync(cssPath, css);
  for (const n of notes.filter((x) => !/columnas/.test(x))) console.log(`  css: ${n}`);

  const indexPath = path.join(out, 'index.html');
  const before = fs.readFileSync(indexPath, 'utf8');
  const html = before
    .replace(/\s*<!--[^>]*soft-audio[^>]*-->/, '')
    .replace(/\s*<script type="importmap">[^<]*<\/script>/, '')
    .replace('<script src="vendor/hls/hls.min.js"></script>', '<script src="js/polyfills.js"></script>\n  <script src="vendor/hls/hls.min.js"></script>')
    .replace('<script type="module" src="js/app.js"></script>', '<script src="js/app.legacy.js"></script>');
  if (/type="module"|importmap/.test(html) || !html.includes('js/polyfills.js') || !html.includes('app.legacy.js')) {
    throw new Error('index.html: no se pudo adaptar para webOS antiguo');
  }
  fs.writeFileSync(indexPath, html);
}

function writeIpk() {

// ---------- the .ipk ----------
// tar (ustar) of a list of { name, data } (data null = folder).
function tar(entries) {
  const blocks = [];
  const mtime = Math.floor(Date.now() / 1000);
  for (const { name, data } of entries) {
    const h = Buffer.alloc(512);
    const isDir = data === null;
    let nm = name;
    let prefix = '';
    if (Buffer.byteLength(nm) > 100) { // ustar splits a long path at a slash: prefix (≤155) / name (≤100)
      let at = -1;
      for (let i = nm.indexOf('/'); i > 0; i = nm.indexOf('/', i + 1)) {
        if (i <= 155 && Buffer.byteLength(nm.slice(i + 1)) <= 100) { at = i; break; }
      }
      if (at < 0) throw new Error(`ruta demasiado larga: ${name}`);
      prefix = nm.slice(0, at);
      nm = nm.slice(at + 1);
    }
    const oct = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
    h.write(nm, 0);
    h.write(oct(isDir ? 0o755 : 0o644, 8), 100);
    h.write(oct(0, 8), 108);
    h.write(oct(0, 8), 116);
    h.write(oct(isDir ? 0 : data.length, 12), 124);
    h.write(oct(mtime, 12), 136);
    h.write('        ', 148);
    h.write(isDir ? '5' : '0', 156);
    h.write('ustar\0', 257);
    h.write('00', 263);
    h.write('root', 265);
    h.write('root', 297);
    h.write(prefix, 345);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(h);
    if (!isDir) {
      blocks.push(data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad) blocks.push(Buffer.alloc(pad));
    }
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks), { level: 9 });
}

// Every file and folder under dir, as tar entries under base.
function walk(dir, base, list = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, e.name);
    const name = `${base}/${e.name}`;
    if (e.isDirectory()) { list.push({ name: name + '/', data: null }); walk(full, name, list); }
    else list.push({ name, data: fs.readFileSync(full) });
  }
  return list;
}

function dirs(p) {
  const parts = p.split('/');
  return parts.map((_, i) => ({ name: parts.slice(0, i + 1).join('/') + '/', data: null }));
}

const appDir = `./usr/palm/applications/${ID}`;
const pkgDir = `./usr/palm/packages/${ID}`;
const packageinfo = { app: ID, id: ID, loc_name: 'Lumen', package_format_version: 2, vendor: 'Lumen', version };
const dataEntries = [
  { name: './', data: null },
  ...dirs('./usr/palm/applications').slice(1),
  { name: appDir + '/', data: null },
  ...walk(out, appDir),
  { name: './usr/palm/packages/', data: null },
  { name: pkgDir + '/', data: null },
  { name: `${pkgDir}/packageinfo.json`, data: Buffer.from(JSON.stringify(packageinfo, null, 2) + '\n') },
];
const installedSize = dataEntries.reduce((n, e) => n + (e.data ? e.data.length : 0), 0);
const control = [
  `Package: ${ID}`,
  `Version: ${version}`,
  'Section: misc',
  'Priority: optional',
  'Architecture: all',
  `Installed-Size: ${installedSize}`,
  'Maintainer: Lumen',
  `Description: ${pkg.description}`,
  'webOS-Package-Format-Version: 2',
  'webOS-Packager-Version: x.y.x',
  '',
].join('\n');

// ar archive: "!<arch>\n", then for each member a 60-byte header and the data padded to an even length.
function ar(members) {
  const parts = [Buffer.from('!<arch>\n')];
  const mtime = String(Math.floor(Date.now() / 1000));
  for (const { name, data } of members) {
    const h = `${name}/`.padEnd(16) + mtime.padEnd(12) + '0'.padEnd(6) + '0'.padEnd(6) + '100644'.padEnd(8) + String(data.length).padEnd(10) + '`\n';
    parts.push(Buffer.from(h), data);
    if (data.length % 2) parts.push(Buffer.from('\n'));
  }
  return Buffer.concat(parts);
}

const ipk = ar([
  { name: 'debian-binary', data: Buffer.from('2.0\n') },
  { name: 'control.tar.gz', data: tar([{ name: './', data: null }, { name: './control', data: Buffer.from(control) }]) },
  { name: 'data.tar.gz', data: tar(dataEntries) },
]);
const file = path.join(root, 'dist', `${ID}_${version}_all${legacy ? '-webos3' : ''}.ipk`);
fs.writeFileSync(file, ipk);
console.log(`${path.relative(root, file)} listo (Lumen ${version} para LG webOS${legacy ? ' 3–6' : ''}, ${(ipk.length / 1048576).toFixed(1)} MB)`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
