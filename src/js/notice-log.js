// What the notices (notices.js) have told on this device, for the bell in the top bar and its page: the
// latest ones, per user, each with whether it has been read.
import { ctx } from './context.js';
import { store } from './store.js';

const KEEP = 60; // of each kind
const WEEK = 7 * 864e5;
const key = () => `noticeLog:${ctx.server?.id}:${ctx.api?.userId}`;
// Titles taken off the server have their own part of the page, and are emptied apart.
export const isGone = (n) => n.id.startsWith('gone:');
const clearedKey = (gone) => `noticeLogCleared${gone ? 'Gone' : ''}:${ctx.server?.id}:${ctx.api?.userId}`;
const save = (list) => { store.set(key(), list); window.dispatchEvent(new Event('lumen-notices')); };

export const loggedNotices = () => store.get(key(), []);
export const unreadNotices = () => loggedNotices().filter((n) => !n.read).length;

// at: when it happened, if it isn't now. Told again at every look, so each device fills its list by itself:
// what's already there, or was there when the list was emptied, is left out; over a week old, it comes in read.
export function logNotices(notices) {
  const list = loggedNotices();
  const fresh = notices.filter((n) => !list.some((o) => o.id === n.id) && !(n.at && n.at <= store.get(clearedKey(isGone(n)), '')));
  if (!fresh.length) return;
  const kept = { true: 0, false: 0 };
  const all = [...fresh.map((n) => ({
    id: n.id, title: n.title, text: n.text || '', hash: n.hash || '', at: n.at || new Date().toISOString(),
    // Without the server's address, which changes between home and away.
    image: (n.image || '').replace(ctx.api.url, ''),
    read: !!n.at && Date.now() - Date.parse(n.at) > WEEK,
  })), ...list].sort((a, b) => b.at.localeCompare(a.at)).filter((n) => ++kept[isGone(n)] <= KEEP);
  // Too old to fit: nothing has changed.
  if (all.some((n) => fresh.some((f) => f.id === n.id))) save(all);
}

// ids: only those; without them, all.
export function readNotices(ids) {
  const list = loggedNotices();
  if (list.some((n) => !n.read && (!ids || ids.includes(n.id)))) save(list.map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n)));
}

export function clearNotices(gone) {
  store.set(clearedKey(gone), new Date().toISOString());
  save(loggedNotices().filter((n) => isGone(n) !== gone));
}
