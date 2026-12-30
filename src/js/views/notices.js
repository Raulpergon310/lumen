// Avisos: what the bell in the top bar opens. Opening it counts as reading them all.
import { h, button, image, emptyState } from '../ui.js';
import { icons } from '../icons.js';
import { ctx } from '../context.js';
import { loggedNotices, readNotices, clearNotices } from '../notice-log.js';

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
  const clear = button('Vaciar', { cls: 'small', onclick: () => clearNotices() });
  const fresh = new Set(); // stay marked as new while the page is open

  const render = () => {
    const list = loggedNotices();
    for (const n of list) if (!n.read) fresh.add(n.id);
    clear.hidden = !list.length;
    body.replaceChildren(...(list.length ? list.map((n) => h(n.hash ? 'a' : 'div', {
      class: `notice-row ${fresh.has(n.id) ? 'fresh' : ''}`, href: n.hash || null, tabindex: n.hash ? null : '0',
    },
    n.image ? image(ctx.api.abs(n.image), { cls: 'notice-img' }) : h('span', { class: 'notice-img notice-icon', html: icons.bell }),
    h('div', { class: 'notice-text' },
      h('strong', null, n.title),
      n.text ? h('div', { class: 'muted small' }, n.text) : null,
      h('div', { class: 'notice-when small' }, when(n.at))))) : [emptyState('No hay avisos', 'Aquí se quedan las películas y episodios nuevos, lo que se quita del servidor, las recomendaciones y las peticiones.')]));
  };
  const onNews = () => {
    render();
    if (loggedNotices().some((n) => !n.read)) readNotices();
  };
  window.addEventListener('lumen-notices', onNews);
  onNews();
  import('../notices.js').then((m) => m.dropCards()).catch(() => {}); // they are all in the list
  return {
    node: h('div', { class: 'page library notices' }, h('div', { class: 'lib-head' }, h('h1', null, 'Avisos'), clear), body),
    cleanup: () => window.removeEventListener('lumen-notices', onNews),
  };
}
