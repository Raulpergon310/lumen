// Notices inside Lumen, on every device (LG and Android TVs can't get the browser's own, push.js):
// new films and episodes, friends' recommendations, requests and their answers. They show one at a time
// at the top right, never over a film: what arrives meanwhile waits until the player is closed. Something
// only counts as told once it has really been on screen. All of them stay in the bell's list (notice-log.js).
import { ctx } from './context.js';
import { h, button, image } from './ui.js';
import { store, log } from './store.js';
import { social } from './social.js';
import { requestBadge } from './nav.js';
import { posterSrc } from './media.js';
import { loggedNotices, logNotices, readNotices } from './notice-log.js';

const LOOK_MS = 2 * 60 * 1000;
const NEWS_MS = 6 * 60 * 1000; // new titles: asked less often, it's the NAS that answers
const REMEMBER = 60;
const SHOW_MS = 12000;

let queue = [];
let showing = null;
let lookTimer = null;
let queueTimer = null;
let look = null;
let lastNews = 0;
let lastLook = 0;
const lookedUp = new Set(); // recommendations already looked for

// Per user: two people sharing a TV each get their own.
const keyOf = (name) => `${name}:${ctx.server?.id}:${ctx.api?.userId}`;
const enabled = () => store.get('notices', true);
const poster = (api, item) => posterSrc(api, item, 160);
// In the background: a server that doesn't answer isn't worth a message here.
const ask = (api, query) => api.reqAlt(['/Items', `/Users/${api.userId}/Items`], { query: { userId: api.userId, Recursive: true, ...query }, quiet: true });
const plainId = (id) => String(id || '').replace(/-/g, '').toLowerCase();

// id: the same thing isn't queued twice. shown: called when it appears on screen.
// parts: what goes in the bell's list, when one card sums up several things.
function add(n, parts = [n]) {
  logNotices(parts);
  if (!enabled() || location.hash.startsWith('#/notices')) { n.shown?.(); return; } // no cards: just the bell
  n.parts = parts.map((p) => p.id);
  if (showing?.id === n.id || queue.some((q) => q.id === n.id)) return;
  queue.push(n);
  next();
}

function busyScreen() {
  return !!(ctx.launch || document.getElementById('player-root')?.childElementCount
    || document.querySelector('.update-banner, .sheet-backdrop'));
}

function next() {
  clearTimeout(queueTimer);
  if (showing || !queue.length) return;
  // In the Windows app a notice also reaches the desktop, so it doesn't wait for the window to be looked at.
  if (busyScreen() || (document.hidden && !window.lumenHost)) { queueTimer = setTimeout(next, 1500); return; }
  show(queue.shift());
}

function show(n) {
  let timer = null;
  const close = () => {
    clearTimeout(timer);
    el.remove();
    if (showing !== n) return;
    showing = null;
    queueTimer = setTimeout(next, 600);
  };
  const el = h('div', { class: 'notice-card', role: 'status' },
    n.image ? image(n.image, { cls: 'notice-img' }) : null,
    h('div', { class: 'notice-text' }, h('strong', null, n.title), n.text ? h('div', { class: 'muted small' }, n.text) : null),
    n.label ? button(n.label, { kind: 'primary', cls: 'small', onclick: () => { close(); readNotices(n.parts); location.hash = n.hash; } }) : null,
    h('button', { class: 'icon-btn', title: 'Cerrar', 'aria-label': 'Cerrar aviso', html: '&times;', onclick: close }));
  // Not taken away while it's being pointed at or chosen with the remote.
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (el.matches(':hover') || el.contains(document.activeElement) ? arm() : close()), SHOW_MS);
  };
  showing = n;
  n.close = close;
  document.body.append(el);
  arm();
  if (!document.hasFocus()) window.lumenHost?.notify?.({ title: n.title, body: n.text || '', hash: n.hash || '#/home' });
  try { n.shown?.(); } catch (e) { log(`avisos: ${e.message}`); }
}

function clearAll() {
  queue = [];
  clearTimeout(queueTimer);
  showing?.close();
  clearTimeout(queueTimer);
}

// Looking at the bell's list: the cards that were waiting count as told.
export function dropCards() {
  const waiting = queue;
  clearAll();
  for (const n of waiting) n.shown?.();
}

export function stopNotices() {
  clearInterval(lookTimer);
  look = null;
  clearAll();
}

export function setNotices(on) {
  store.set('notices', on);
  if (!on) clearAll();
  else look?.(true);
}

// Looks on opening the app, every couple of minutes, and on coming back to it.
export function startNotices() {
  stopNotices();
  const api = ctx.api;
  let busy = false;
  lastNews = 0;
  lookedUp.clear();
  const mine = (look = async (quick) => {
    if (ctx.api !== api) { if (look === mine) stopNotices(); return; }
    if (busy || (document.hidden && !window.lumenHost)) return;
    busy = true;
    lastLook = Date.now();
    try {
      // Each on its own: without the friends service, new titles are still told.
      const inbox = await social.inbox(quick).catch(() => null);
      if (inbox && ctx.api === api) {
        requestBadge((inbox.requestsPending || []).length);
        await tellInbox(inbox, api);
      }
      if (ctx.api === api && !ctx.player && Date.now() - lastNews > NEWS_MS) {
        await tellNews(api, (inbox?.requestsAnswered || []).map((r) => plainId(r.itemId)));
        lastNews = Date.now();
      }
    } catch (e) { log(`avisos: ${e.message}`); } finally { busy = false; }
  });
  lookTimer = setInterval(() => mine(true), LOOK_MS);
  return mine(false);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && look && Date.now() - lastLook > 30000) look(false);
});

const later = (a, b) => (a > b ? a : b);

async function tellInbox(inbox, api) {
  // For the administrator: what friends ask for.
  const reqKey = keyOf('requestsSeen');
  const reqSeen = store.get(reqKey) ?? store.get(`requestsSeen:${ctx.server?.id}`, '');
  const reqNotice = (r) => ({ id: `req:${r.id}`, title: `${r.by} te pide ${r.name}`, hash: '#/requests', at: r.at });
  logNotices((inbox.requestsPending || []).map(reqNotice));
  const asked = (inbox.requestsPending || []).filter((r) => r.at > reqSeen);
  if (asked.length) {
    const last = asked.reduce((a, r) => later(r.at, a), '');
    add({
      id: `req:${last}`,
      title: asked.length === 1 ? `${asked[0].by} te pide ${asked[0].name}` : `Tienes ${asked.length} peticiones nuevas`,
      text: asked.length === 1 ? 'Está en Pendientes → Peticiones.' : asked.slice(0, 3).map((r) => `${r.name} (${r.by})`).join(', '),
      label: 'Ver', hash: '#/requests',
      shown: () => store.set(reqKey, later(last, store.get(reqKey, ''))),
    }, asked.map(reqNotice));
  }

  for (const r of inbox.requestsAnswered || []) {
    const done = r.status === 'done';
    add({
      id: `answer:${r.id}`,
      title: done ? `Ya está: ${r.name}` : `${r.name} no se va a añadir`,
      text: done ? 'Lo que pediste ya está en el servidor.' : r.reply ? `«${r.reply}»` : 'El administrador ha respondido a tu petición.',
      image: done && r.itemId ? api.image(r.itemId, 'Primary', { width: 160 }) : null,
      label: 'Ver', hash: done && r.itemId ? `#/item/${r.itemId}` : '#/requests',
      shown: () => social.requestSeen(r.id).catch(() => {}),
    });
  }

  // Titles taken off the server (an older service doesn't tell). The first time, those of the last week.
  if (inbox.removed) {
    const goneKey = keyOf('removedSeen');
    const goneSeen = store.get(goneKey, new Date(Date.now() - 7 * 864e5).toISOString());
    const goneNotice = (r) => ({ id: `gone:${r.id}:${r.at}`, title: `Se ha quitado ${r.name}${r.year ? ` (${r.year})` : ''}`, text: 'Ya no está en el servidor.', at: r.at });
    logNotices(inbox.removed.map(goneNotice));
    const gone = inbox.removed.filter((r) => r.at > goneSeen);
    const lastGone = gone.reduce((a, r) => later(r.at, a), '');
    if (gone.length) {
      add({
        id: `gone:${lastGone}`,
        title: gone.length === 1 ? `Se ha quitado ${gone[0].name}` : `Se han quitado ${gone.length} títulos`,
        text: gone.length === 1 ? 'Ya no está en el servidor.' : `${gone.slice(0, 3).map((r) => r.name).join(', ')}${gone.length > 3 ? '…' : ''}`,
        shown: () => store.set(goneKey, later(lastGone, store.get(goneKey, ''))),
      }, gone.map(goneNotice));
    }
  }

  const recKey = keyOf('recsSeen');
  const recSeen = store.get(recKey) ?? store.get(`recsSeen:${ctx.server?.id}`, '');
  const recId = (r) => `rec:${r.id || `${r.itemId}:${r.from.name}`}`;
  // Those the bell's list doesn't have yet are looked up too, once.
  const missing = (inbox.recommendations || []).filter((r) => !lookedUp.has(recId(r)) && !loggedNotices().some((n) => n.id === recId(r)));
  const recs = (inbox.recommendations || []).filter((r) => r.at > recSeen);
  if (!recs.length && !missing.length) return;
  const last = recs.reduce((a, r) => later(r.at, a), '');
  const seen = () => store.set(recKey, later(last, store.get(recKey, '')));
  // First time on this device with a pile of old ones: they are in Pendientes, no need to announce them.
  const pile = !recSeen && recs.length > 3;
  if (pile) seen();
  const found = await ask(api, { Ids: [...recs, ...missing].map((x) => x.itemId).join(',') });
  const itemOf = (r) => (found.Items || []).find((i) => plainId(i.Id) === plainId(r.itemId));
  const recNotice = (r) => ({ id: recId(r), title: `${r.from.name} te recomienda ${itemOf(r).Name}`, text: r.note ? `«${r.note}»` : '', image: poster(api, itemOf(r)), hash: `#/item/${itemOf(r).Id}`, at: r.at });
  const unseen = (r) => itemOf(r) && !itemOf(r).UserData?.Played;
  for (const r of missing) lookedUp.add(recId(r));
  logNotices(missing.filter(unseen).map(recNotice));
  if (pile || !recs.length) return;
  const known = recs.filter(unseen);
  if (!known.length) { seen(); return; }
  const [first] = known;
  const item = itemOf(first);
  add(known.length === 1
    ? { id: `rec:${last}`, title: `${first.from.name} te recomienda ${item.Name}`, text: first.note ? `«${first.note}»` : '', image: poster(api, item), label: 'Ver', hash: `#/item/${item.Id}`, shown: seen }
    : { id: `rec:${last}`, title: `Tienes ${known.length} recomendaciones nuevas`, text: known.slice(0, 3).map((r) => `${itemOf(r).Name} (${r.from.name})`).join(', '), label: 'Ver', hash: '#/pending', shown: seen },
  known.map(recNotice));
}

// The title, not its id: a file replaced by a better one gets a new id and isn't news.
const newsKey = (i) => (i.Type === 'Episode' ? `e|${i.SeriesId}|${i.ParentIndexNumber}|${i.IndexNumber}` : `m|${i.Name}|${i.ProductionYear || ''}`);

async function tellNews(api, already) {
  const key = keyOf('newsSeen');
  const { Items: list = [] } = await ask(api, {
    IncludeItemTypes: 'Movie,Episode', IsMissing: false,
    SortBy: 'DateCreated', SortOrder: 'Descending', Limit: REMEMBER, Fields: 'DateCreated', EnableTotalRecordCount: false,
  });
  if (ctx.api !== api || !list.length) return;
  const before = store.get(key);
  const now = { since: list[list.length - 1].DateCreated || '', keys: list.map(newsKey) };
  // The bell's list starts with what came in the last week, once per device.
  const filled = keyOf('newsLogged');
  if (!store.get(filled)) {
    const week = new Date(Date.now() - 7 * 864e5).toISOString();
    logNotices(newsEntries(api, list.filter((i) => (i.DateCreated || '') > week && !i.UserData?.Played && (!before || before.keys.includes(newsKey(i)))), true));
    store.set(filled, true);
  }
  if (!before) { store.set(key, now); return; } // first time: everything is new, nothing is news
  const known = new Set(before.keys);
  // Older than anything remembered: it came into the list because something else was deleted.
  const fresh = list.filter((i) => !known.has(newsKey(i)) && (i.DateCreated || '') >= before.since
    && !i.UserData?.Played && !already.includes(plainId(i.Id)));
  if (!fresh.length) { store.set(key, now); return; }

  const entries = newsEntries(api, fresh);
  const stamp = newsKey(fresh[0]);
  const shown = () => store.set(key, now);
  if (entries.length <= 2) entries.forEach((e, n) => add({ ...e, label: 'Ver', shown: n === entries.length - 1 ? shown : undefined }));
  else add({ id: `news:${stamp}`, title: `Hay ${entries.length} novedades`, text: `${entries.slice(0, 3).map((e) => e.name).join(', ')}${entries.length > 3 ? '…' : ''}`, label: 'Ver', hash: '#/notices', shown }, entries);
}

// One entry per film and per series. dated: with the day each came in, not now.
function newsEntries(api, list, dated) {
  const groups = new Map();
  for (const i of list) {
    const id = i.Type === 'Episode' ? i.SeriesId || i.Id : i.Id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(i);
  }
  return [...groups].map(([id, items]) => {
    const [i] = items;
    const id0 = { id: `news:${newsKey(i)}:${items.length}`, at: dated ? i.DateCreated : undefined };
    if (i.Type !== 'Episode') return { ...id0, name: i.Name, title: `Nueva película: ${i.Name}`, text: i.ProductionYear ? String(i.ProductionYear) : '', image: poster(api, i), hash: `#/item/${i.Id}` };
    const name = i.SeriesName || i.Name;
    return items.length === 1
      ? { ...id0, name, title: `Nuevo episodio de ${name}`, text: [i.ParentIndexNumber != null && i.IndexNumber != null ? `T${i.ParentIndexNumber} · E${i.IndexNumber}` : '', i.Name].filter(Boolean).join(' — '), image: poster(api, i), hash: `#/item/${i.Id}` }
      : { ...id0, name, title: `${items.length} episodios nuevos de ${name}`, text: '', image: poster(api, i), hash: `#/item/${id}` };
  });
}
