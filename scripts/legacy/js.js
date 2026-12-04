// JavaScript for old webOS TVs (webOS 3.x: Chromium 38, 2014): no modules, no ES2015 syntax, no fetch.
// esbuild puts the app (ES modules, dynamic imports included) into one script; SWC turns it into ES5;
// polyfills.js (core-js, fetch, AbortController, IntersectionObserver and shims.js) loads before it.
// acorn checks that what comes out really is ES5, so a mistake shows here and not as a black TV screen.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const swc = require('@swc/core');
const acorn = require('acorn');

const root = path.join(__dirname, '..', '..');

// Things that need WebAssembly (styled ASS subtitles, Dolby audio decoded by the app): not on these
// TVs. The code already falls back (subtitles as plain text, audio converted by the server).
const PATCHES = {
  'player.js': [
    ["await import(JASSUB_BASE + 'jassub.es.js')", "await Promise.reject(new Error('sin WebAssembly en esta tele'))"],
    ["new URL('../vendor/jassub/', import.meta.url).href", "''"],
  ],
  'soft-audio.js': [
    ["await import('mediabunny')", "await Promise.reject(new Error('sin WebAssembly en esta tele'))"],
    ["await import('@mediabunny/ac3')", 'null'],
  ],
};

const patchPlugin = {
  name: 'legacy-patches',
  setup(build) {
    build.onLoad({ filter: /\.js$/ }, (args) => {
      if (/node_modules/.test(args.path)) return undefined;
      let code = fs.readFileSync(args.path, 'utf8');
      for (const [from, to] of PATCHES[path.basename(args.path)] || []) {
        if (!code.includes(from)) throw new Error(`${path.basename(args.path)}: ya no contiene «${from}»; revisa scripts/legacy/js.js`);
        code = code.replace(from, to);
      }
      return { contents: code, loader: 'js' };
    });
  },
};

// polyfills: core-js is already ES5, and SWC's typeof-symbol rewrite breaks its own Symbol on
// Chromium 38 ("Incompatible receiver, Symbol required"), so for it only what Chrome 38 lacks changes.
function toEs5(code, file, { polyfills = false } = {}) {
  const out = swc.transformSync(code, {
    filename: file,
    isModule: false,
    sourceMaps: false,
    // Minified: the 2017 TV's CPU takes seconds to read megabytes of script. LUMEN_DEBUG=1 keeps it
    // readable for ares-inspect.
    minify: !process.env.LUMEN_DEBUG,
    ...(polyfills ? { env: { targets: { chrome: '38' }, exclude: ['transform-typeof-symbol'] } } : {}),
    jsc: {
      ...(polyfills ? {} : { target: 'es5' }),
      parser: { syntax: 'ecmascript' }, externalHelpers: false, loose: false,
      minify: process.env.LUMEN_DEBUG ? undefined : { compress: { ecma: 5 }, mangle: true },
    },
  }).code;
  try {
    acorn.parse(out, { ecmaVersion: 5, sourceType: 'script' });
  } catch (e) {
    const lines = out.split('\n');
    const at = e.loc ? lines[e.loc.line - 1].slice(Math.max(0, e.loc.column - 60), e.loc.column + 60) : '';
    throw new Error(`${file} no es ES5 (${e.message}): …${at}…`);
  }
  return out;
}

async function bundle(options) {
  const r = await esbuild.build({ bundle: true, write: false, format: 'iife', target: 'es2017', logLevel: 'silent', ...options });
  return r.outputFiles[0].text;
}

// Writes polyfills.js, app.js and vendor/hls/hls.min.js (ES5) into dest/js.
async function buildLegacyJs(dest) {
  const poly = await bundle({
    stdin: {
      contents: [
        "import 'core-js/stable';",
        "import 'whatwg-fetch';",
        "import 'abortcontroller-polyfill/dist/polyfill-patch-fetch';",
        "import 'intersection-observer';",
        "import './shims.js';",
      ].join('\n'),
      resolveDir: __dirname,
      sourcefile: 'polyfills.js',
    },
  });
  fs.writeFileSync(path.join(dest, 'js', 'polyfills.js'), toEs5(poly, 'polyfills.js', { polyfills: true }));

  const app = await bundle({
    entryPoints: [path.join(dest, 'js', 'app.js')],
    plugins: [patchPlugin],
    // The app only ever loads its own files; nothing is fetched as a module at run time.
    external: [],
    define: { 'import.meta.url': 'document.baseURI' },
  });
  fs.writeFileSync(path.join(dest, 'js', 'app.legacy.js'), toEs5(app, 'app.js'));

  const hlsPath = path.join(dest, 'vendor', 'hls', 'hls.min.js');
  fs.writeFileSync(hlsPath, toEs5(fs.readFileSync(path.join(root, 'node_modules/hls.js/dist/hls.min.js'), 'utf8'), 'hls.min.js'));
}

module.exports = { buildLegacyJs };
