// Explorar: popular and well rated titles that aren't on the server, worldwide and from Spain (TMDB,
// through social/explore.js). Only for whoever looks after the library (canEditMedia). "La quiero" puts
// a title with the requests, so it's ticked off, and told, when it arrives.
import { h, toast, button, image, spinner } from '../ui.js';
import { icons } from '../icons.js';
import { canEditMedia } from '../context.js';
import { rowOf } from '../cards.js';
import { configured, waitForSocial, social } from '../social.js';
import { pendingSwitch } from './pending.js';

const LISTS = {
  Movie: [['trending', 'Populares esta semana'], ['spain', 'Españolas populares'], ['now', 'Estrenos en España'],
    ['spainBest', 'Las mejores españolas'], ['gems', 'Joyas poco conocidas'], ['top', 'Las mejor valoradas']],
  Series: [['trending', 'Populares esta semana'], ['spain', 'Españolas populares'], ['spainBest', 'Las mejores españolas'], ['top', 'Las mejor valoradas']],
};

export function exploreView({ query, isStale }) {
  if (!canEditMedia()) { location.replace('#/pending'); return h('div'); }
  let kind = query.kind === 'Series' ? 'Series' : 'Movie';
  let turn = 0;
  const segs = h('div', { class: 'wv-segs' });
  const rows = h('div', { class: 'explore-rows' }, spinner());
  const say = (text) => rows.replaceChildren(h('p', { class: 'muted explore-say' }, text));

  const paintSegs = () => segs.replaceChildren(...[['Movie', 'Películas'], ['Series', 'Series']].map(([k, label]) =>
    h('button', { class: `wv-seg ${kind === k ? 'on' : ''}`, onclick: () => { if (kind === k) return; kind = k; paintSegs(); load(); segs.querySelector('.on').focus(); } }, label)));
  paintSegs();

  async function load() {
    const my = ++turn;
    const gone = () => my !== turn || isStale();
    rows.replaceChildren(spinner());
    const shown = new Set(); // a title in several lists: only in the first
    let first = true;
    // One after another, in order: the page fills from the top and TMDB isn't asked for everything at once.
    for (const [list, title] of LISTS[kind]) {
      let r;
      try {
        r = await social.explore(list, kind);
      } catch (e) {
        if (gone()) return;
        if (first) { say(/clave/.test(e.message) ? `${e.message}. Hay que ponerla una vez en el servicio de amigos (TMDB_API_KEY).` : e.message); return; }
        continue;
      }
      if (gone()) return;
      if (first) rows.replaceChildren();
      first = false;
      const items = r.items.filter((t) => !shown.has(t.providerIds.Tmdb));
      for (const t of items) shown.add(t.providerIds.Tmdb);
      if (items.length) rows.append(exploreRow(title, items, list, r.next, shown));
    }
    if (!rows.childElementCount) say('No hay nada que enseñar ahora mismo.');
    else rows.append(h('p', { class: 'muted small explore-say' }, 'Datos de TMDB; dónde verlas, de JustWatch. Lumen usa la API de TMDB, pero TMDB no lo avala ni lo certifica.'));
  }

  waitForSocial({ isStale }).then((url) => {
    if (isStale()) return;
    if (url) load();
    else say(configured() ? 'El servicio de amigos no contesta. Comprueba que está encendido en el servidor.' : 'Para explorar hace falta el servicio de amigos junto a Jellyfin (Ajustes → Amigos).');
  });

  return h('div', { class: 'page requests explore' },
    h('div', { class: 'req-head' }, pendingSwitch('explore'), h('h1', null, 'Explorar'),
      h('p', { class: 'muted' }, 'Lo popular y lo mejor valorado que todavía no tienes. Solo lo ves tú.'),
      h('div', { class: 'req-search' }, segs)),
    rows);
}

function exploreRow(title, items, list, next, shown) {
  const { kind } = items[0];
  const row = rowOf(title, items.map(exploreCard));
  const track = row.querySelector('.row-track');
  const more = h('button', { class: 'card card-poster explore-more', onclick: async () => {
    more.disabled = true;
    try {
      const r = await social.explore(list, kind, next);
      next = r.next;
      const cards = r.items.filter((t) => !shown.has(t.providerIds.Tmdb)).map((t) => { shown.add(t.providerIds.Tmdb); return exploreCard(t); });
      more.before(...cards);
      cards[0]?.focus();
    } catch (e) { toast(e.message, 'error'); }
    more.disabled = false;
    if (!next) more.remove();
  } }, h('div', { class: 'card-art' }, h('span', null, 'Ver más')));
  if (next) track.append(more);
  return row;
}

function exploreCard(t) {
  const sub = h('div', { class: 'card-sub' });
  const paint = () => { sub.textContent = t.wanted ? 'La quieres' : [t.year, t.rating ? `★ ${String(t.rating).replace('.', ',')}` : ''].filter(Boolean).join(' · '); };
  paint();
  return h('button', { class: 'card card-poster explore-card', onclick: () => openTitle(t, paint) },
    h('div', { class: 'card-art' }, image(t.poster, { placeholder: t.name })),
    h('div', { class: 'card-title', title: t.name }, t.name), sub);
}

function openTitle(t, onChange) {
  const before = document.activeElement;
  const facts = h('div', { class: 'explore-facts' }, h('span', { class: 'mini-spinner' }));
  const overview = h('p', { class: 'muted req-sheet-overview' }, t.overview);
  const want = button('', { kind: 'primary' });
  const paint = () => { want.replaceChildren(h('span', { class: 'btn-icon', html: t.wanted ? icons.check : icons.bookmark }), h('span', null, t.wanted ? 'La quieres' : 'La quiero')); want.disabled = !!t.wanted; };
  paint();
  want.onclick = async () => {
    want.disabled = true;
    try {
      await social.request({ kind: t.kind, name: t.name, year: t.year, providerIds: t.providerIds, poster: t.poster, overview: t.overview });
      t.wanted = true;
      toast(`${t.name} está en Peticiones. Te avisaremos cuando llegue.`);
      onChange();
    } catch (e) { toast(e.message, 'error'); }
    paint();
    if (t.wanted) closeBtn.focus();
  };
  const closeBtn = h('button', { class: 'round-btn', title: 'Cerrar', 'aria-label': 'Cerrar', html: icons.close, onclick: () => close() });
  const sheet = h('div', { class: 'sheet-backdrop', onclick: (e) => { if (e.target === sheet) close(); } },
    h('div', { class: 'sheet glass sheet-narrow' },
      h('div', { class: 'sheet-head' },
        h('div', null, h('h2', null, t.name), h('p', { class: 'muted' }, [t.year, t.kind === 'Series' ? 'Serie' : 'Película', t.rating ? `★ ${String(t.rating).replace('.', ',')}` : ''].filter(Boolean).join(' · '))),
        h('div', { class: 'sheet-tools' }, closeBtn)),
      h('div', { class: 'sheet-body' },
        h('div', { class: 'req-sheet-info' }, image(t.poster, { cls: 'req-sheet-poster', placeholder: t.name }), overview),
        facts, h('div', { class: 'actions' }, want))));
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  document.body.append(sheet);
  want.focus();
  function close() {
    document.removeEventListener('keydown', onKey, true);
    sheet.remove();
    before?.focus?.();
  }

  const line = (label, value) => (value ? h('p', null, h('span', { class: 'muted' }, `${label}: `), value) : null);
  social.exploreTitle(t.kind, t.providerIds.Tmdb).then((d) => {
    if (d.overview) overview.textContent = d.overview;
    facts.replaceChildren(...[
      line('Género', d.genres.join(', ')),
      line(t.kind === 'Series' ? 'Creada por' : 'Dirección', d.makers.join(', ')),
      line('Reparto', d.cast.join(', ')),
      line('Duración', t.kind === 'Series' ? (d.seasons ? `${d.seasons} ${d.seasons === 1 ? 'temporada' : 'temporadas'}` : '') : d.runtime ? `${Math.floor(d.runtime / 60)} h ${d.runtime % 60} min` : ''),
      line('Incluida en', d.stream.join(', ')),
      line('Alquiler o compra', d.rent.join(', ')),
      d.stream.length || d.rent.length ? null : h('p', { class: 'muted' }, 'No consta en ninguna plataforma en España.'),
    ].filter(Boolean));
  }).catch((e) => facts.replaceChildren(h('p', { class: 'muted small' }, e.message)));
}
