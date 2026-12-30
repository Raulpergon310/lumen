// Avisos: what the bell in the top bar opens, in two parts: what's new, and what was taken off the
// server. Opening it counts as reading them all; each part says how many of its own were new.
import { h, button, image, emptyState } from '../ui.js';
import { icons } from '../icons.js';
import { ctx } from '../context.js';
import { loggedNotices, readNotices, clearNotices, isGone } from '../notice-log.js';

function when(at) {
  const min = Math.floor((Date.now() - Date.parse(at)) / 60000);
  if (!(min >= 1)) return 'ahora mismo';
  if (min < 60) return `hace ${min} min`;
  if (min < 24 * 60) return `hace ${Math.floor(min / 60)} h`;
  const days = Math.floor(min / 1440);
  if (days < 7) return days === 1 ? 'hace 1 día' : `hace ${days} días`;
  return new Date(at).toLocaleDateString('es', { day: 'numeric', month: 'short' });
}

export function noticesView() {
  const body = h('div', { class: 'notice-list' });
  const clear = button('Vaciar', { cls: 'small', onclick: () => { clearNotices(gone); tabs[gone ? 1 : 0].focus(); } });
  const fresh = new Set(); // stay marked as new while the page is open

  // Only deletions to show: straight to them.
  let gone = loggedNotices().length > 0 && loggedNotices().every(isGone);
  const LABELS = ['Novedades', 'Eliminado recientemente'];
  const tabs = LABELS.map((_, i) => h('button', { class: 'wv-seg', onclick: () => { gone = i === 1; render(); } }));

  const render = () => {
    const every = loggedNotices();
    for (const n of every) if (!n.read) fresh.add(n.id);
    tabs.forEach((tab, i) => {
      const news = every.filter((n) => isGone(n) === (i === 1) && fresh.has(n.id)).length;
      tab.classList.toggle('on', gone === (i === 1));
      tab.setAttribute('aria-pressed', String(gone === (i === 1)));
      tab.textContent = news ? `${LABELS[i]} (${news})` : LABELS[i];
    });
    const list = every.filter((n) => isGone(n) === gone);
    clear.hidden = !list.length;
    body.replaceChildren(...(list.length ? list.map((n) => h(n.hash ? 'a' : 'div', {
      class: `notice-row ${fresh.has(n.id) ? 'fresh' : ''}`, href: n.hash || null, tabindex: n.hash ? null : '0',
    },
    n.image ? image(ctx.api.abs(n.image), { cls: 'notice-img' }) : h('span', { class: 'notice-img notice-icon', html: icons.bell }),
    h('div', { class: 'notice-text' },
      h('strong', null, n.title),
      n.text ? h('div', { class: 'muted small' }, n.text) : null,
      h('div', { class: 'notice-when small' }, when(n.at))))) : [gone
      ? emptyState('No se ha eliminado nada', 'Aquí aparecen las películas y series que se quitan del servidor.')
      : emptyState('No hay novedades', 'Aquí se quedan las películas y episodios nuevos, las recomendaciones y las peticiones.')]));
  };
  const onNews = () => {
    render();
    if (loggedNotices().some((n) => !n.read)) readNotices();
  };
  window.addEventListener('lumen-notices', onNews);
  onNews();
  import('../notices.js').then((m) => m.dropCards()).catch(() => {}); // they are all in the list
  return {
    node: h('div', { class: 'page library notices' }, h('div', { class: 'lib-head' }, h('h1', null, 'Avisos'), clear), h('div', { class: 'wv-segs notice-tabs' }, tabs), body),
    cleanup: () => window.removeEventListener('lumen-notices', onNews),
  };
}
