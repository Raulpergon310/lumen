import { h } from './ui.js';
import { icons, logo } from './icons.js';
import { ctx } from './context.js';
import { unreadNotices } from './notice-log.js';

const HIDDEN_TYPES = new Set(['music', 'books', 'photos', 'playlists', 'livetv', 'musicvideos']);
let outsideClick = null;

// Films, series, documentaries, whatever else there is, and collections; within each, the server's order.
// Jellyfin has no type for documentaries (they are films or series), so they are known by their name.
const rank = (v) => (/document/i.test(v.Name) ? 2 : { movies: 0, tvshows: 1, boxsets: 4 }[v.CollectionType] ?? 3);

export function renderNav(nav) {
  const libs = ctx.views.filter((v) => !HIDDEN_TYPES.has(v.CollectionType)).sort((a, b) => rank(a) - rank(b));
  const userName = ctx.user?.Name || '';

  const menu = h('div', { class: 'menu glass', hidden: true },
    h('div', { class: 'menu-head' },
      h('div', { class: 'menu-name' }, userName),
      h('div', { class: 'menu-sub' }, ctx.server?.name || '')),
    ctx.user?.Policy?.IsAdministrator ? h('a', { class: 'menu-item', href: '#/panel', html: `${icons.chart}<span>Panel</span>` }) : null,
    // Phones: libraries that don't fit in the bottom bar.
    barLibs(libs).rest.map((v) => h('a', { class: 'menu-item phone-only', href: `#/library/${v.Id}` }, h('span', { html: libIcon(v) }), h('span', null, v.Name))),
    h('a', { class: 'menu-item', href: '#/settings', html: `${icons.settings}<span>Ajustes</span>` }),
    h('button', { class: 'menu-item', html: `${icons.server}<span>Cambiar de servidor</span>`, onclick: () => ctx.showConnect({ serverId: ctx.server?.id }) }),
    h('button', { class: 'menu-item danger', html: `${icons.logout}<span>Cerrar sesión</span>`, onclick: () => ctx.signOut() }));

  const avatar = h('button', { class: 'avatar', title: userName, 'aria-label': 'Cuenta' },
    ctx.user?.PrimaryImageTag
      ? h('img', { src: ctx.api.userImage(), alt: '' })
      : (userName[0] || '?').toUpperCase());

  avatar.addEventListener('click', (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
  });
  waiting = 0; // another user or server: asked again (friends.js)
  outsideClick?.abort();
  outsideClick = new AbortController();
  document.addEventListener('click', () => { menu.hidden = true; }, { signal: outsideClick.signal });

  nav.replaceChildren(
    h('a', { class: 'brand', href: '#/home', title: 'Inicio', html: logo }),
    h('nav', { class: 'tabs' },
      h('a', { href: '#/home', dataset: { path: '/home' } }, 'Inicio'),
      libs.map((v) => h('a', { href: `#/library/${v.Id}`, dataset: { path: `/library/${v.Id}` } }, v.Name)),
      // Pendientes (your list, friends' tips and Peticiones) is always a tab of its own, the last one.
      h('a', { href: '#/pending', dataset: { path: '/pending', also: '/requests /explore' } }, 'Pendientes')),
    h('div', { class: 'nav-right' },
      h('a', { class: 'icon-btn', href: '#/search', title: 'Buscar', dataset: { path: '/search' }, html: icons.search }),
      h('a', { class: 'icon-btn bell', href: '#/notices', dataset: { path: '/notices' }, html: icons.bell }),
      h('div', { class: 'avatar-wrap' }, avatar, menu)),
  );
  renderTabbar(nav, libs);
  lightBell();
  lastPath = null; // a new logo: it lights up again
}

// Phones: the sections go in a bar at the bottom, within reach of the thumb (app.css shows it only
// there). It is a sibling of the top bar, whose blur would otherwise pin it to the top.
const BAR_LIBS = 2;
const libIcon = (v) => ({ movies: icons.film, tvshows: icons.tv }[v.CollectionType] || icons.folder);

function barLibs(libs) {
  // The first of films and the first of series; without one of them, whatever comes next.
  const main = ['movies', 'tvshows'].map((t) => libs.find((v) => v.CollectionType === t)).filter(Boolean);
  const shown = [...new Set([...main, ...libs])].slice(0, BAR_LIBS);
  return { shown, rest: libs.filter((v) => !shown.includes(v)) };
}

function renderTabbar(nav, libs) {
  const tab = (href, icon, label, also = '') => h('a', { href: `#${href}`, dataset: { path: href, also } },
    h('span', { class: 'tabbar-icon', html: icon }), h('span', { class: 'tabbar-label' }, label));
  document.getElementById('tabbar')?.remove();
  nav.after(h('nav', { id: 'tabbar', class: 'tabbar', 'aria-label': 'Secciones' },
    tab('/home', icons.home, 'Inicio'),
    barLibs(libs).shown.map((v) => tab(`/library/${v.Id}`, libIcon(v), v.Name)),
    tab('/pending', icons.bookmark, 'Pendientes', '/requests /explore'),
    tab('/search', icons.search, 'Buscar')));
}

// The bell, lit in the logo's colours while there are notices not read yet.
function lightBell() {
  const bell = document.querySelector('#nav .bell');
  if (!bell) return;
  const n = unreadNotices();
  bell.classList.toggle('lit', n > 0);
  bell.title = n ? `Avisos: ${n} ${n === 1 ? 'nuevo' : 'nuevos'}` : 'Avisos';
  bell.setAttribute('aria-label', bell.title);
}
window.addEventListener('lumen-notices', lightBell);

// How many requests wait for the administrator, on the Pendientes tab.
let waiting = 0;
export function requestBadge(n = waiting) {
  waiting = n;
  for (const a of document.querySelectorAll('#nav [data-path="/pending"], #tabbar [data-path="/pending"]')) {
    a.querySelector('.nav-badge')?.remove();
    if (n) a.append(h('span', { class: 'nav-badge', title: `${n} ${n === 1 ? 'petición' : 'peticiones'} por atender` }, n > 99 ? '99+' : String(n)));
  }
}

// The logo lights up for a moment on arriving at Inicio, which includes opening the app (app.css, .lit-up).
let lastPath = null;
function lightLogo(nav) {
  const brand = nav.querySelector('.brand');
  if (!brand) return;
  brand.classList.add('lit-up');
  brand.addEventListener('animationend', () => brand.classList.remove('lit-up'), { once: true });
}

export function updateNav(nav, path) {
  if (path === '/home' && lastPath !== path) lightLogo(nav);
  lastPath = path;
  for (const a of document.querySelectorAll('#nav [data-path], #tabbar [data-path]')) {
    a.classList.toggle('active', a.dataset.path === path || (a.dataset.also || '').split(' ').includes(path));
  }
}
