// Rewrites app.css for old webOS TVs (webOS 3.x: Chromium 38, 2014). That browser has no CSS variables,
// grid, flex "gap", inset, aspect-ratio, clamp()/min()/max(), :focus-visible or 550-style font weights.
// The TV app always runs full screen at 1920x1080, so vw/vh and the math functions can be worked out
// here once; grid layouts become flexbox, and gaps become margins on the children.
// Like the Android TV app (a 1280-wide page on a 1080p screen), the layout is worked out for a
// 1280x720 page and every px is then multiplied by 1.5: the same size from the sofa, drawn sharp.
const postcss = require('postcss');
const autoprefixer = require('autoprefixer');

const VW = 1280 / 100;
const VH = 720 / 100;
const SCALE = 1920 / 1280;

// ---------- custom properties ----------
function collectVars(root) {
  const vars = {};
  root.walkDecls(/^--/, (d) => { vars[d.prop] = d.value.trim(); });
  return vars;
}

function resolveVars(value, vars, depth = 0) {
  if (!value.includes('var(') || depth > 10) return value;
  let out = '';
  let i = 0;
  while (i < value.length) {
    const at = value.indexOf('var(', i);
    if (at < 0) { out += value.slice(i); break; }
    out += value.slice(i, at);
    let d = 0;
    let j = at + 3;
    for (; j < value.length; j++) {
      if (value[j] === '(') d++;
      else if (value[j] === ')' && --d === 0) break;
    }
    const inner = value.slice(at + 4, j);
    const comma = inner.indexOf(',');
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    const fallback = comma < 0 ? '' : inner.slice(comma + 1).trim();
    out += vars[name] ?? fallback;
    i = j + 1;
  }
  return resolveVars(out, vars, depth + 1);
}

// ---------- math: calc(), min(), max(), clamp() and vw/vh ----------
// A value is a sum of terms by unit, e.g. { px: 12, '%': 100 }.
const UNIT = /^(-?(?:\d+\.?\d*|\.\d+))(px|%|ms|s|deg|em|rem|vw|vh)?/;

function parseExpr(src) {
  let pos = 0;
  const ws = () => { while (src[pos] === ' ') pos++; };
  function primary() {
    ws();
    if (src[pos] === '(') { pos++; const v = sum(); ws(); pos++; return v; }
    if (src[pos] === '-' && !UNIT.test(src.slice(pos))) { pos++; return scale(primary(), -1); }
    const m = UNIT.exec(src.slice(pos));
    if (!m) throw new Error(`no se entiende "${src}"`);
    pos += m[0].length;
    const n = parseFloat(m[1]);
    const u = m[2] || '';
    if (u === 'vw') return { px: n * VW };
    if (u === 'vh') return { px: n * VH };
    return { [u]: n };
  }
  function product() {
    let v = primary();
    for (;;) {
      ws();
      const op = src[pos];
      if (op !== '*' && op !== '/') return v;
      pos++;
      const r = primary();
      const k = Object.keys(r);
      if (k.length === 1 && k[0] === '') v = scale(v, op === '*' ? r[''] : 1 / r['']);
      else if (op === '*' && Object.keys(v).length === 1 && v[''] !== undefined) v = scale(r, v['']);
      else throw new Error(`producto no soportado en "${src}"`);
    }
  }
  function sum() {
    let v = product();
    for (;;) {
      ws();
      const op = src[pos];
      if (op !== '+' && op !== '-') return v;
      pos++;
      v = add(v, scale(product(), op === '-' ? -1 : 1));
    }
  }
  const v = sum();
  ws();
  if (pos !== src.length) throw new Error(`sobra texto en "${src}"`);
  return v;
}
const scale = (v, k) => Object.fromEntries(Object.entries(v).map(([u, n]) => [u, n * k]));
function add(a, b) {
  const out = { ...a };
  for (const [u, n] of Object.entries(b)) out[u] = (out[u] || 0) + n;
  for (const u of Object.keys(out)) if (Math.abs(out[u]) < 1e-9 && Object.keys(out).length > 1) delete out[u];
  return out;
}
const round = (n) => String(Math.round(n * 100) / 100);
function print(v) {
  const terms = Object.entries(v);
  if (terms.length === 1) return round(terms[0][1]) + terms[0][0];
  return `CALC_(${terms.map(([u, n], i) => (i === 0 ? round(n) + u : `${n < 0 ? '-' : '+'} ${round(Math.abs(n))}${u}`)).join(' ')})`;
}

// Splits a function's arguments at top-level commas.
function args(s) {
  const out = [];
  let d = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') d++;
    else if (s[i] === ')') d--;
    else if (s[i] === ',' && d === 0) { out.push(s.slice(start, i).trim()); start = i + 1; }
  }
  out.push(s.slice(start).trim());
  return out;
}

// min()/max() with a mix of % and px can't be known here: `prefer` picks which argument stays
// (the caller turns the other into max-width when it can).
function evalMath(value, unresolved = []) {
  for (;;) {
    const m = /\b(calc|min|max|clamp)\(/g;
    let found = null;
    let hit;
    // innermost function first: one whose arguments hold no further math function
    while ((hit = m.exec(value))) {
      let d = 0;
      let j = hit.index + hit[1].length;
      for (; j < value.length; j++) {
        if (value[j] === '(') d++;
        else if (value[j] === ')' && --d === 0) break;
      }
      const inner = value.slice(hit.index + hit[1].length + 1, j);
      if (!/\b(calc|min|max|clamp)\(/.test(inner)) { found = { fn: hit[1], start: hit.index, end: j + 1, inner }; break; }
    }
    if (!found) break;
    const vals = args(found.inner).map((a) => parseExpr(a));
    let res;
    if (found.fn === 'calc') res = print(vals[0]);
    else {
      const single = vals.every((v) => Object.keys(v).length === 1 && Object.keys(v)[0] === Object.keys(vals[0])[0]);
      if (single) {
        const u = Object.keys(vals[0])[0];
        const ns = vals.map((v) => v[u]);
        const n = found.fn === 'min' ? Math.min(...ns) : found.fn === 'max' ? Math.max(...ns)
          : Math.max(ns[0], Math.min(ns[1], ns[2]));
        res = round(n) + u;
      } else {
        // e.g. min(440px, 100%): keep the fixed size, and report it for the caller.
        const fixed = vals.find((v) => Object.keys(v).length === 1 && v.px !== undefined);
        const other = vals.find((v) => v !== fixed);
        if (!fixed || found.fn === 'clamp') throw new Error(`no se puede resolver ${found.fn}(${found.inner})`);
        unresolved.push({ fn: found.fn, fixed: print(fixed), other: print(other) });
        res = print(fixed);
      }
    }
    value = value.slice(0, found.start) + res + value.slice(found.end);
  }
  // Bare vw/vh outside functions. CALC_ marks a calc() already worked out (so it isn't read again).
  return value.replace(/CALC_\(/g, 'calc(').replace(/(-?(?:\d+\.?\d*|\.\d+))(vw|vh)\b/g, (_, n, u) => round(parseFloat(n) * (u === 'vw' ? VW : VH)) + 'px');
}

// ---------- the plugin ----------
const px = (s) => { const m = /^(-?[\d.]+)px$/.exec(String(s).trim()); return m ? parseFloat(m[1]) : null; };
// LG's font has no in-between weights: semibold headings would show as regular.
const WEIGHT = { 550: 500, 650: 700, 750: 800, 850: 800 };

// Width each auto-fill grid is laid out in on the TV's 1280-wide page (54px side padding). Columns are fixed
// at build time from these.
const GRID_WIDTH = {
  '.grid': 1172, '.grid-thumb': 1172, '.person-grid': 1172, '.req-grid': 1172,
  '.img-grid': 1048, '.img-grid-backdrop': 1048, '.img-grid-thumb': 1048, '.img-grid-logo': 1048, '.id-grid': 1048,
  '.panel-tiles': 1172, '.panel-columns': 1172, '.wv-charts': 1172, '.wv-kpis': 1172, '.wv-grid': 1172,
};

function legacyCss(css, { extra = '' } = {}) {
  const root = postcss.parse(css);
  // Phone layouts never apply on a TV, and their variables and gaps must not leak into its styles.
  root.walkAtRules('media', (a) => { if (/max-(width|height):\s*([1-6]?\d{2}|7[0-4]\d)px/.test(a.params)) a.remove(); });
  const vars = collectVars(root);
  const notes = [];
  const gapRules = []; // emitted first, so a child's own margin still wins on equal specificity
  const layout = {}; // selector -> { dir, wrap }

  // 1. variables, math, inset, font weights, selectors
  root.walkRules((rule) => {
    if (rule.parent.type === 'atrule' && /keyframes/.test(rule.parent.name)) return;
    rule.selectors = rule.selectors.map((s) => s.replace(/:focus-visible/g, ':focus'));
    // Selectors the old browser can't parse would drop the whole rule.
    const ok = rule.selectors.filter((s) => !/:focus-within|:has\(|:is\(|:where\(|::backdrop|:fullscreen/.test(s));
    if (!ok.length) { rule.remove(); return; }
    rule.selectors = ok;
  });
  root.walkDecls((d) => {
    if (d.prop.startsWith('--')) { d.remove(); return; }
    let v = resolveVars(d.value, vars);
    const unresolved = [];
    try { v = evalMath(v, unresolved); } catch (e) { notes.push(`${d.parent.selector} { ${d.prop} }: ${e.message}`); }
    d.value = v;
    for (const u of unresolved) {
      // width: min(440px, 100%) → width: 100%; max-width: 440px
      if (u.fn === 'min' && d.prop === 'width') { d.value = u.other; d.cloneAfter({ prop: 'max-width', value: u.fixed }); }
      else if (u.fn === 'max' && d.prop === 'width') { d.value = u.other; d.cloneAfter({ prop: 'min-width', value: u.fixed }); }
    }
    if (d.prop === 'font-weight' && WEIGHT[d.value]) d.value = String(WEIGHT[d.value]);
    if (d.prop === 'inset') {
      const [t, r = t, b = t, l = r] = d.value.split(/\s+/);
      d.replaceWith(
        postcss.decl({ prop: 'top', value: t }), postcss.decl({ prop: 'right', value: r }),
        postcss.decl({ prop: 'bottom', value: b }), postcss.decl({ prop: 'left', value: l }),
      );
      return;
    }
    if (/^(backdrop-filter|-webkit-backdrop-filter|content-visibility|contain-intrinsic-size|scroll-snap-type|scroll-snap-align|scroll-padding|overscroll-behavior.*|scrollbar-.*|color-scheme|font-variant-numeric|text-underline-offset|-webkit-app-region|touch-action|isolation)$/.test(d.prop)) d.remove();
  });

  // 2. grid → flexbox
  root.walkRules((rule) => {
    if (rule.parent.type === 'atrule' && /keyframes/.test(rule.parent.name)) return;
    const get = (p) => { let v; rule.walkDecls(p, (d) => { v = d.value; }); return v; };
    const drop = (re) => rule.walkDecls(re, (d) => d.remove());
    const set = (prop, value) => { rule.walkDecls(prop, (d) => d.remove()); rule.append({ prop, value }); };
    const display = get('display');
    const flow = get('grid-auto-flow');
    const cols = get('grid-template-columns');
    const autoCols = get('grid-auto-columns');
    const place = get('place-items');
    const placeContent = get('place-content');
    const justifyItems = get('justify-items');
    const gridColumn = get('grid-column');
    const sel = rule.selector;
    const setLayout = (v) => { for (const s of rule.selectors) layout[s] = v; };

    if (gridColumn) { drop('grid-column'); if (/1 \/ -1|span 2/.test(gridColumn)) { rule.append({ prop: 'width', value: '100%' }); rule.append({ prop: 'flex', value: '0 0 100%' }); } }

    if (display === 'grid' || display === 'inline-grid') {
      const inline = display === 'inline-grid';
      if (flow === 'column') {
        set('display', inline ? 'inline-flex' : 'flex');
        rule.append({ prop: 'flex-wrap', value: 'nowrap' });
        setLayout({ dir: 'row' });
      } else if (cols) {
        set('display', 'flex');
        rule.append({ prop: 'flex-wrap', value: 'wrap' });
        rule.append({ prop: 'align-content', value: 'flex-start' });
        setLayout({ dir: 'row', wrap: true, grid: true });
      } else {
        set('display', inline ? 'inline-flex' : 'flex');
        rule.append({ prop: 'flex-direction', value: 'column' });
        setLayout({ dir: 'column' });
      }
    }
    if (place || placeContent || justifyItems) {
      const p = (place || justifyItems || 'stretch').split(/\s+/)[0];
      const align = { center: 'center', start: 'flex-start', end: 'flex-end', stretch: 'stretch' }[p] || 'stretch';
      if (place || justifyItems) rule.append({ prop: 'align-items', value: align });
      const pc = (placeContent || place || '').split(/\s+/)[0];
      if (pc) rule.append({ prop: 'justify-content', value: { center: 'center', start: 'flex-start', end: 'flex-end' }[pc] || 'flex-start' });
    }
    drop(/^(place-items|place-content|justify-items|grid-auto-flow|grid-template-columns|grid-auto-columns)$/);

    // Children of a column-flow row: fixed width each.
    if (autoCols) {
      const w = autoCols.trim();
      rule.after(postcss.rule({ selector: rule.selectors.map((s) => `${s} > *`).join(', ') }).append({ prop: 'flex', value: `0 0 ${w}` }, { prop: 'width', value: w }));
    }
    // Children of an auto-fill grid: n columns, worked out for the width it has on the TV.
    if (cols) {
      const m = /repeat\(auto-(?:fill|fit),\s*minmax\(([^,]+),\s*1fr\)\)/.exec(cols);
      if (m) for (const s of rule.selectors) layout[s] = { ...(layout[s] || { dir: 'row', wrap: true }), grid: true, min: px(m[1]) };
      else for (const s of rule.selectors) layout[s] ||= { dir: 'row', wrap: true };
      if (!m) notes.push(`${sel}: columnas "${cols}" a mano (legacy-extra.css)`);
    }
  });

  // 3. gap → margins
  const flexDirOf = new Map();
  root.walkRules((rule) => {
    rule.walkDecls(/^(display|flex-direction|flex-wrap)$/, (d) => {
      for (const s of rule.selectors) {
        const cur = flexDirOf.get(s) || {};
        if (d.prop === 'display' && /flex/.test(d.value)) cur.flex = true;
        if (d.prop === 'flex-direction') cur.dir = /column/.test(d.value) ? (d.value.includes('reverse') ? 'column-reverse' : 'column') : 'row';
        if (d.prop === 'flex-wrap') cur.wrap = d.value === 'wrap';
        flexDirOf.set(s, cur);
      }
    });
  });
  // Columns of an auto-fill grid: n per line, worked out for the width it has on the TV. The
  // nth-child(n) reset lets a modifier (.grid-thumb on a .grid) replace the base grid's line breaks.
  const columns = (s, min, cg, rg) => {
    const width = GRID_WIDTH[s] ?? 1172;
    const n = Math.max(1, Math.floor((width + cg) / (min + cg)));
    gapRules.push(`${s} > * { width: calc((100% - ${(n - 1) * cg}px) / ${n}); margin: 0 ${cg}px ${rg}px 0; }`);
    gapRules.push(`${s} > :nth-child(n) { margin-right: ${cg}px; }`);
    gapRules.push(`${s} > :nth-child(${n}n) { margin-right: 0; }`);
    notes.push(`${s}: ${n} columnas`);
  };
  root.walkRules((rule) => {
    if (rule.parent.type === 'atrule' && /keyframes/.test(rule.parent.name)) return;
    let gap = null;
    rule.walkDecls('gap', (d) => { gap = d.value; d.remove(); });
    for (const s of rule.selectors) {
      const info = { ...(flexDirOf.get(s) || {}), ...(layout[s] || {}) };
      if (info.grid && info.min) {
        // Its own gap, or the one of the grid it modifies (.grid / .img-grid).
        const [rg, cg = rg] = (gap || '').split(/\s+/).map(px);
        const base = /img-grid|id-grid/.test(s) ? 16 : 20;
        columns(s, info.min, cg ?? base, rg ?? (/img-grid|id-grid/.test(s) ? 16 : 30));
        continue;
      }
      if (gap === null) continue;
      const [rg, cg = rg] = gap.split(/\s+/);
      if (!info.flex && !info.dir && !info.wrap) { notes.push(`${s}: gap sin flex conocido (a mano)`); continue; }
      if (info.wrap) gapRules.push(`${s} > * { margin-right: ${cg}; margin-bottom: ${rg}; }`);
      else if (info.dir === 'column') gapRules.push(`${s} > * + * { margin-top: ${rg}; }`);
      else if (info.dir === 'column-reverse') gapRules.push(`${s} > * + * { margin-bottom: ${rg}; }`);
      else gapRules.push(`${s} > * + * { margin-left: ${cg}; }`);
    }
  });

  // 4. aspect-ratio → fixed height, or the padding trick
  root.walkDecls('aspect-ratio', (d) => {
    const [a, b] = d.value.split('/').map((x) => parseFloat(x));
    const rule = d.parent;
    let width;
    rule.walkDecls('width', (w) => { width = w.value; });
    if (px(width) !== null) d.replaceWith({ prop: 'height', value: `${round(px(width) * b / a)}px` });
    else d.replaceWith({ prop: 'height', value: '0' }, { prop: 'padding-bottom', value: `${round(b / a * 100)}%` });
  });

  const out = postcss.parse(gapRules.join('\n') + '\n');
  out.append(root.nodes);
  if (extra) out.append(postcss.parse(extra).nodes);
  // 1280 → 1920: every px (and media query) × 1.5.
  const up = (v) => v.replace(/(-?(?:\d+\.?\d*|\.\d+))px\b/g, (_, n) => `${round(parseFloat(n) * SCALE)}px`);
  out.walkDecls((d) => { d.value = up(d.value); });
  out.walkAtRules('media', (a) => { a.params = up(a.params); });
  const result = postcss([autoprefixer({ overrideBrowserslist: ['Chrome 38'] })]).process(out, { from: undefined }).css;
  return { css: result, notes };
}

module.exports = { legacyCss, evalMath, resolveVars };
