// What the notices (notices.js) have told on this device, for the bell in the top bar and its page: the
// latest ones, per user, each with whether it has been read.
import { ctx } from './context.js';
import { store } from './store.js';

const KEEP = 60;
const key = () => `noticeLog:${ctx.server?.id}:${ctx.api?.userId}`;
const save = (list) => { store.set(key(), list); window.dispatchEvent(new Event('lumen-notices')); };

export const loggedNotices = () => store.get(key(), []);
export const unreadNotices = () => loggedNotices().filter((n) => !n.read).length;

// The same notice isn't kept twice: one that never got to the screen is told again the next time.
export function logNotices(notices) {
  const list = loggedNotices();
  const fresh = notices.filter((n) => !list.some((o) => o.id === n.id));
  if (!fresh.length) return;
  save([...fresh.map((n) => ({
    id: n.id, title: n.title, text: n.text || '', hash: n.hash || '', at: n.at || new Date().toISOString(),
    // Without the server's address, which changes between home and away.
    image: (n.image || '').replace(ctx.api.url, ''),
  })), ...list].sort((a, b) => b.at.localeCompare(a.at)).slice(0, KEEP));
}

// ids: only those; without them, all.
export function readNotices(ids) {
  const list = loggedNotices();
  if (list.some((n) => !n.read && (!ids || ids.includes(n.id)))) save(list.map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n)));
}

export const clearNotices = () => save([]);
