// Explorar: what's popular or well rated that isn't on the server yet, worldwide and from Spain, from
// TMDB (https://www.themoviedb.org). Needs TMDB's key, free with an account: the short key or the
// long read token, either works. Without it the rest of the service carries on as always.
'use strict';

const HOUR = 3600 * 1000;
const WANTED = 18; // titles per answer, once those already on the server are out
const MAX_PAGES = 4; // of TMDB's (20 titles each) looked through for them

// Not series to discover: news, reality, daily soaps and talk shows.
const NO_SHOWS = '10763|10764|10766|10767';

const LISTS = {
  Movie: {
    trending: ['/trending/movie/week'],
    spain: ['/discover/movie', { with_origin_country: 'ES', sort_by: 'popularity.desc' }],
    now: ['/movie/now_playing', { region: 'ES' }],
    spainBest: ['/discover/movie', { with_origin_country: 'ES', sort_by: 'vote_average.desc', 'vote_count.gte': 150 }],
    top: ['/movie/top_rated'],
    gems: ['/discover/movie', { sort_by: 'vote_average.desc', 'vote_average.gte': 7.2, 'vote_count.gte': 200, 'vote_count.lte': 1200 }],
  },
  Series: {
    trending: ['/trending/tv/week'],
    spain: ['/discover/tv', { with_origin_country: 'ES', without_genres: NO_SHOWS, sort_by: 'popularity.desc' }],
    spainBest: ['/discover/tv', { with_origin_country: 'ES', without_genres: NO_SHOWS, sort_by: 'vote_average.desc', 'vote_count.gte': 60 }],
    top: ['/tv/top_rated'],
  },
};

const fail = (status, message) => Object.assign(new Error(message), { status });
const picture = (p, size) => (p ? `https://image.tmdb.org/t/p/${size}${p}` : null);

function createExplore({ key: keyNow, base = 'https://api.themoviedb.org/3' }) {
  const cache = new Map();

  function tmdb(path, query = {}, ttl = 6 * HOUR) {
    const key = keyNow();
    if (!key) throw fail(503, 'Falta la clave de TMDB en el servidor');
    const u = new URL(base + path);
    for (const [k, v] of Object.entries({ language: 'es-ES', ...query })) u.searchParams.set(k, v);
    const id = `${key.slice(-6)} ${u}`; // another key asks again
    const hit = cache.get(id);
    if (hit && Date.now() - hit.t < ttl) return hit.p;
    const long = key.length > 40;
    if (!long) u.searchParams.set('api_key', key);
    const p = fetch(u, { headers: long ? { Authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(10000) })
      .catch(() => { throw fail(502, 'TMDB no contesta ahora mismo'); })
      .then((r) => {
        if (r.status === 401) throw fail(503, 'TMDB no acepta la clave del servidor');
        if (!r.ok) throw fail(502, `TMDB no ha podido responder (${r.status})`);
        return r.json();
      });
    cache.set(id, { t: Date.now(), p });
    p.catch(() => cache.delete(id));
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return p;
  }

  const brief = (t, kind) => ({
    kind, name: String(t.title || t.name || '').slice(0, 200), year: Number(String(t.release_date || t.first_air_date || '').slice(0, 4)) || null,
    overview: String(t.overview || '').slice(0, 600), poster: picture(t.poster_path, 'w342'),
    rating: t.vote_count >= 10 ? Math.round(t.vote_average * 10) / 10 : null, providerIds: { Tmdb: String(t.id) },
  });

  return {
    // owned(kind, providerIds): already on the server. from: TMDB's page to start at.
    async list(name, kind, from, owned) {
      const def = Object.hasOwn(LISTS[kind], name) && LISTS[kind][name];
      if (!def) throw fail(404, 'Esa lista no existe');
      const items = [];
      const seen = new Set();
      let page = from;
      let more = true;
      for (let n = 0; n < MAX_PAGES && more && items.length < WANTED; n++, page++) {
        const r = await tmdb(def[0], { ...def[1], page });
        for (const t of r.results || []) {
          const b = brief(t, kind);
          if (!b.name || !b.poster || seen.has(t.id) || owned(kind, b.providerIds)) continue;
          seen.add(t.id);
          items.push(b);
        }
        more = page < Math.min(r.total_pages || 1, 500);
      }
      return { items, next: more ? page : null };
    },

    // One title: what the card has no room for, and where it can be watched in Spain.
    async title(kind, id) {
      const t = await tmdb(`/${kind === 'Series' ? 'tv' : 'movie'}/${id}`, { append_to_response: 'credits,watch/providers' }, 24 * HOUR);
      const es = t['watch/providers']?.results?.ES || {};
      const names = (list) => [...new Set((list || []).map((p) => p.provider_name))].slice(0, 6);
      const makers = kind === 'Series' ? t.created_by : (t.credits?.crew || []).filter((c) => c.job === 'Director');
      return {
        ...brief(t, kind), overview: String(t.overview || ''),
        runtime: t.runtime || null, seasons: t.number_of_seasons || null,
        genres: (t.genres || []).map((g) => g.name).slice(0, 4),
        makers: (makers || []).map((c) => c.name).slice(0, 3),
        cast: (t.credits?.cast || []).map((c) => c.name).slice(0, 5),
        stream: names([...(es.flatrate || []), ...(es.free || []), ...(es.ads || [])]), rent: names([...(es.rent || []), ...(es.buy || [])]),
      };
    },
  };
}

module.exports = { createExplore };
