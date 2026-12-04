// Copies the Lumen interface (src/) with the libraries it loads into a folder: the web version (build-web.js)
// and the LG webOS app (build-webos.js) serve the same files.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function copyApp(dest, { version, repo = '' }) {
  fs.cpSync(path.join(root, 'src'), dest, { recursive: true, filter: (f) => !/overlay(\.html|\.js)$/.test(f) });
  fs.mkdirSync(path.join(dest, 'vendor', 'hls'), { recursive: true });
  fs.copyFileSync(path.join(root, 'node_modules/hls.js/dist/hls.min.js'), path.join(dest, 'vendor/hls/hls.min.js'));
  fs.cpSync(path.join(root, 'node_modules/jassub/dist'), path.join(dest, 'vendor/jassub'), { recursive: true });
  for (const [dir, from] of [['mediabunny', 'node_modules/mediabunny/dist/bundles/mediabunny.min.mjs'], ['mediabunny-ac3', 'node_modules/@mediabunny/ac3/dist/bundles/mediabunny-ac3.min.mjs']]) {
    fs.mkdirSync(path.join(dest, 'vendor', dir), { recursive: true });
    fs.copyFileSync(path.join(root, from), path.join(dest, 'vendor', dir, path.basename(from)));
  }
  fs.writeFileSync(path.join(dest, 'js/build-info.js'), `export const BUILD = { version: '${version}', repo: '${repo}' };\n`);
}

module.exports = { copyApp };
