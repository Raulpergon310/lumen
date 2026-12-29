// Builds the static site for GitHub Pages into site/:
//   /        landing page (web/index.html): open in the browser, Windows installer, Android TV
//   /app/    the Lumen web app (same UI as desktop and TV, plays in the browser)
//   /tv      short address for the TV "Downloader" app: forwards to the latest APK
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = require('../package.json');
const { copyApp } = require('./app-files');
const repo = pkg.lumen?.githubRepo || '';
const out = path.join(root, 'site');
const app = path.join(out, 'app');

fs.rmSync(out, { recursive: true, force: true });
copyApp(app, { version: pkg.version, repo });

const fill = (s) => s.replaceAll('{{REPO}}', repo).replaceAll('{{VERSION}}', pkg.version);
fs.writeFileSync(path.join(out, 'index.html'), fill(fs.readFileSync(path.join(root, 'web/index.html'), 'utf8')));
fs.copyFileSync(path.join(root, 'build/icon.png'), path.join(out, 'icon.png'));
fs.copyFileSync(path.join(root, 'src/favicon.png'), path.join(out, 'favicon.png'));
fs.copyFileSync(path.join(root, 'build/icon.png'), path.join(app, 'icon.png')); // home screen and notices
const apk = `https://github.com/${repo}/releases/latest/download/Lumen-tv.apk`;
fs.mkdirSync(path.join(out, 'tv'), { recursive: true });
fs.writeFileSync(path.join(out, 'tv/index.html'),
  `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=${apk}"><title>Lumen TV</title><a href="${apk}">Descargar Lumen para Android TV</a>\n`);
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log(`site/ listo (Lumen ${pkg.version}, ${repo || 'sin repo'})`);
