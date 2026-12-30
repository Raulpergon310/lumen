// "Se ha quitado": films and series that are no longer on the server, for everyone who could open them.
//
// Once a title is gone Jellyfin can't say anything about it, so what each user can see is noted down
// beforehand (removed.json in DATA_DIR). Only whole titles count, never single episodes: those come and
// go when a file is replaced.
'use strict';
const fs = require('fs');
const path = require('path');

const CHECK_MS = 10 * 60 * 1000;
const KEEP_MS = 30 * 24 * 3600 * 1000;
const SEPARATE = 3; // up to this many titles, a notice each; more than that, a single summary
// A disk that isn't mounted or a library being rebuilt looks just like deleting nearly everything.
const TOO_MANY = 0.4;
const BELIEVE_MS = 24 * 3600 * 1000; // still like that a day later: it's how things are now, start from there

const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const plainId = (s) => String(s || '').replace(/-/g, '').toLowerCase();

// Any of them in common is the same title: moved, corrected, or replaced by a better copy.
function keysOf(it) {
  const out = [`i|${plainId(it.Id)}`];
  for (const [k, v] of Object.entries(it.ProviderIds || {})) if (v && /^(tmdb|imdb|tvdb)$/i.test(k)) out.push(`${it.Type}|${k.toLowerCase()}|${String(v).toLowerCase()}`);
  if (plain(it.Name)) out.push(`${it.Type}|${plain(it.Name)}|${it.ProductionYear || ''}`);
  return out;
}

// titlesFor(userId): the films and series that user can open. users(): the enabled users.
// notify(userIds, message): sends the browser notices.
function createRemoved({ dataDir, users, titlesFor, notify, now = Date.now }) {
  const file = path.join(dataDir, 'removed.json');
  // titles: what there was, id → { name, year, kind, keys, who }; null = not looked yet.
  let state = { titles: null, removed: [] };
  try {
    state = { ...state, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (e) {
    if (e.code !== 'ENOENT') { console.error(`No se puede leer ${file}: ${e.message}`); process.exit(1); }
  }
  let missing = new Set(); // gone at the last look: told if they are still gone at the next one
  let emptySince = 0;
  let running = null;

  function save() {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  async function snapshot() {
    const titles = {};
    for (const u of await users()) { // one after another: the NAS has other things to do
      for (const it of await titlesFor(u.id)) {
        const t = (titles[plainId(it.Id)] ||= { name: it.Name, year: it.ProductionYear || null, kind: it.Type, keys: keysOf(it), who: [] });
        t.who.push(u.id);
      }
    }
    return titles;
  }

  function messagesFor(list) {
    if (list.length <= SEPARATE) return list.map((r) => ({ title: `Se ha quitado ${r.name}`, body: `${r.kind === 'Movie' ? 'La película' : 'La serie'} ya no está en el servidor.`, url: '#/home', tag: `quitada-${r.id}` }));
    const names = list.slice(0, 6).map((r) => r.name).join(', ');
    return [{ title: `Se han quitado ${list.length} títulos`, body: list.length > 6 ? `${names} y ${list.length - 6} más` : names, url: '#/home', tag: 'quitados' }];
  }

  async function check() {
    const titles = await snapshot(); // any failure stops here, with nothing changed
    const before = state.titles;
    if (!before) { state.titles = titles; save(); return; }
    const present = new Set(Object.values(titles).flatMap((t) => t.keys));
    const gone = Object.entries(before).filter(([, t]) => !t.keys.some((k) => present.has(k)));
    const total = Object.keys(before).length;
    if (gone.length > 5 && gone.length > total * TOO_MANY) {
      console.error(`borrados: faltan ${gone.length} de ${total} títulos de golpe; no se avisa`);
      emptySince ||= now();
      if (now() - emptySince > BELIEVE_MS) { state.titles = titles; missing = new Set(); emptySince = 0; save(); }
      return;
    }
    emptySince = 0;
    const sure = gone.filter(([id]) => missing.has(id));
    missing = new Set(gone.map(([id]) => id).filter((id) => !sure.some(([s]) => s === id)));
    const at = new Date(now()).toISOString();
    const fresh = sure.map(([id, t]) => ({ id, name: t.name, year: t.year, kind: t.kind, who: t.who, at }));
    // Those not sure yet stay noted, to be looked at again.
    const next = { ...titles, ...Object.fromEntries(gone.filter(([id]) => missing.has(id))) };
    // Back on the server: it's no longer true that it was taken away.
    const kept = state.removed.filter((r) => now() - Date.parse(r.at) < KEEP_MS && !titles[r.id] && !present.has(`${r.kind}|${plain(r.name)}|${r.year || ''}`));
    const changed = fresh.length || kept.length !== state.removed.length || JSON.stringify(next) !== JSON.stringify(before);
    state = { titles: next, removed: [...kept, ...fresh] };
    if (changed) save(); // before sending: a restart halfway must not repeat the notices
    if (!fresh.length) return;
    for (const userId of new Set(fresh.flatMap((r) => r.who))) {
      for (const m of messagesFor(fresh.filter((r) => r.who.includes(userId)))) await notify([userId], m);
    }
  }

  function tick() {
    running ||= check().catch((e) => console.error(`borrados: ${e.message}`)).finally(() => { running = null; });
    return running;
  }

  return {
    tick,
    start() { setInterval(tick, CHECK_MS).unref(); tick(); },
    // Newest first, only what that user could open.
    forUser: (userId) => state.removed.filter((r) => r.who.includes(userId) && now() - Date.parse(r.at) < KEEP_MS)
      .sort((a, b) => b.at.localeCompare(a.at)).map(({ who, ...r }) => r),
  };
}

module.exports = { createRemoved };
