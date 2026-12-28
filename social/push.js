// "Ha llegado algo nuevo": web push notices for the users who asked for them in the web version.
//
// No dependencies: the messages are encrypted here (RFC 8291) and signed with this server's own key
// (VAPID, RFC 8292), created on first use. The browser makers' push services only see encrypted bytes.
// Everything is kept in push.json in DATA_DIR. With nobody subscribed, Jellyfin is never asked anything.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CHECK_MS = 5 * 60 * 1000;
const FULL_MS = 6 * 3600 * 1000; // a full look now and then, in case a change didn't move the summary
const SETTLE_MAX_MS = 3600 * 1000; // a long copy is announced in parts at most this often
const MAX_DEVICES = 10;
// A subscription made a moment ago may not be known yet to Google's service (seen: it answered "gone").
const WELCOME_RETRIES = [1000, 2000, 3000];
const SEPARATE = 3; // up to this many titles, a notice each; more than that, a single summary
// The only places a browser's subscription can point to. The address comes from the user, so without
// this the service could be used to make requests to other machines on the home network.
const PUSH_HOSTS = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*notify\.windows\.com)$/i;

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const b64 = (buf) => Buffer.from(buf).toString('base64url');
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const noDashes = (s) => String(s || '').replace(/-/g, '').toLowerCase();

function validSubscription(sub) {
  let url;
  try { url = new URL(String(sub?.endpoint)); } catch { throw bad('Suscripción no válida'); }
  if (url.protocol !== 'https:' || url.port || url.username || !PUSH_HOSTS.test(url.hostname) || url.href.length > 1500) throw bad('Este navegador usa un servicio de avisos que no conozco');
  const p256dh = Buffer.from(String(sub.keys?.p256dh || ''), 'base64url');
  const auth = Buffer.from(String(sub.keys?.auth || ''), 'base64url');
  if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length !== 16) throw bad('Suscripción no válida');
  return { endpoint: url.href, p256dh: b64(p256dh), auth: b64(auth) };
}

// RFC 8291 (aes128gcm): only the browser that subscribed can read it.
function encrypt(sub, text) {
  const uaPublic = Buffer.from(sub.p256dh, 'base64url');
  const ecdh = crypto.createECDH('prime256v1');
  const asPublic = ecdh.generateKeys();
  const hkdf = (key, salt, info, len) => Buffer.from(crypto.hkdfSync('sha256', key, salt, info, len));
  const ikm = hkdf(ecdh.computeSecret(uaPublic), Buffer.from(sub.auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const salt = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const head = Buffer.alloc(5);
  head.writeUInt32BE(4096, 0);
  head[4] = asPublic.length;
  return Buffer.concat([salt, head, asPublic, body]);
}

// jf(path, timeout): asks Jellyfin with the admin key. userItem(userId, itemId): the item as that user
// sees it (fails when they have no access). users(): the enabled users.
// beforeNews(): runs before announcing, so a title someone asked for is told to them as theirs.
function createPush({ dataDir, jf, userItem, users, contact, beforeNews = async () => {}, deliver = fetch }) {
  const file = path.join(dataDir, 'push.json');
  // known: keys of everything already on the server; null = not looked yet.
  let state = { vapid: null, subs: {}, known: null, sig: '' };
  try {
    state = { ...state, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (e) {
    if (e.code !== 'ENOENT') { console.error(`No se puede leer ${file}: ${e.message}`); process.exit(1); }
  }
  let known = state.known && new Set(state.known);
  let lastFull = 0;
  let settling = null; // { sig, since }: something is arriving; wait until it stops
  let running = null;
  const told = new Set(); // `user|item` already told personally: left out of the general notices

  function save() {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ ...state, known: known && [...known] }), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  function vapid() {
    if (!state.vapid) {
      const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
      state.vapid = privateKey.export({ format: 'jwk' });
      save();
    }
    const { x, y } = state.vapid;
    return {
      key: crypto.createPrivateKey({ key: state.vapid, format: 'jwk' }),
      publicKey: b64(Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')])),
    };
  }

  function authorization(endpoint) {
    const { key, publicKey } = vapid();
    const part = (o) => b64(JSON.stringify(o));
    const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })}`;
    return `vapid t=${unsigned}.${b64(crypto.sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }))}, k=${publicKey}`;
  }

  function drop(endpoint, onlyUser) {
    let changed = false;
    for (const [userId, list] of Object.entries(state.subs)) {
      if (onlyUser && userId !== onlyUser) continue;
      const left = list.filter((s) => s.endpoint !== endpoint);
      if (left.length === list.length) continue;
      changed = true;
      if (left.length) state.subs[userId] = left;
      else delete state.subs[userId];
    }
    return changed;
  }

  // retries: waits (ms) before trying again when the push service says the subscription doesn't exist.
  async function sendTo(sub, message, retries = []) {
    try {
      const r = await deliver(sub.endpoint, {
        method: 'POST',
        redirect: 'manual',
        headers: { Authorization: authorization(sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(3 * 24 * 3600), Urgency: 'normal' },
        body: encrypt(sub, JSON.stringify(message)),
        signal: AbortSignal.timeout(15000),
      });
      // Gone: the user cleared the browser's data or took the permission back.
      if (r.status === 404 || r.status === 410) {
        if (retries.length) {
          await new Promise((ok) => setTimeout(ok, retries[0]));
          return sendTo(sub, message, retries.slice(1));
        }
        console.log(`aviso: una suscripción ya no existe (${r.status}), se quita`);
        if (drop(sub.endpoint)) save();
        return false;
      }
      if (!r.ok) console.error(`aviso no entregado: ${new URL(sub.endpoint).hostname} respondió ${r.status}`);
      return r.ok;
    } catch (e) {
      console.error(`aviso no entregado: ${e.message}`);
      return false;
    }
  }

  // ---------- what's new ----------
  const QUERY = '/Items?Recursive=true&IncludeItemTypes=Movie,Episode&IsMissing=false&EnableImages=false&EnableUserData=false';

  // Cheap question asked every few minutes: how many there are and which came last.
  async function summary() {
    const r = await jf(`${QUERY}&SortBy=DateCreated&SortOrder=Descending&Limit=1`, 30000);
    return `${r.TotalRecordCount}|${r.Items?.[0]?.Id || ''}`;
  }

  // Several keys each, any of them counts as known: replacing a file with a better copy, moving a folder
  // or correcting a title doesn't announce it again.
  function keysOf(it) {
    const out = [`i|${noDashes(it.Id)}`];
    if (it.Type === 'Movie') {
      for (const [k, v] of Object.entries(it.ProviderIds || {})) if (v && /^(tmdb|imdb)$/i.test(k)) out.push(`m|${k.toLowerCase()}|${String(v).toLowerCase()}`);
      if (it.ProductionYear) out.push(`m|${plain(it.Name)}|${it.ProductionYear}`);
    } else if (it.IndexNumber != null) {
      const ep = `${it.ParentIndexNumber ?? ''}|${it.IndexNumber}`;
      if (it.SeriesId) out.push(`e|${noDashes(it.SeriesId)}|${ep}`);
      if (plain(it.SeriesName)) out.push(`e|${plain(it.SeriesName)}|${ep}`);
    }
    return out;
  }
  function seriesKeys(it) {
    return [it.SeriesId && `s|${noDashes(it.SeriesId)}`, plain(it.SeriesName) && `s|${plain(it.SeriesName)}`].filter(Boolean);
  }

  // Reads the whole library, adds it to `known` and returns what wasn't there, one entry per film or series.
  async function scan() {
    const r = await jf(`${QUERY}&Fields=ProviderIds`, 120000);
    const items = (r.Items || []).filter((it) => it.LocationType !== 'Virtual');
    const before = known;
    const next = new Set(before || []);
    const groups = new Map();
    for (const it of items) {
      const keys = keysOf(it);
      const isNew = !keys.some((k) => next.has(k));
      for (const k of keys) next.add(k);
      const sKeys = it.Type === 'Episode' ? seriesKeys(it) : [];
      if (isNew && before) {
        if (it.Type === 'Movie') groups.set(it.Id, { id: noDashes(it.Id), name: it.Name, year: it.ProductionYear });
        else {
          const id = noDashes(it.SeriesId || it.Id);
          if (!groups.has(id)) groups.set(id, { id, name: it.SeriesName || it.Name, episodes: [], newSeries: sKeys.length > 0 && !sKeys.some((k) => before.has(k)) });
          groups.get(id).episodes.push({ season: it.ParentIndexNumber, number: it.IndexNumber, name: it.Name });
        }
      }
      for (const k of sKeys) next.add(k);
    }
    known = next;
    lastFull = Date.now();
    return [...groups.values()];
  }

  function describe(g) {
    const url = `#/item/${g.id}`;
    if (!g.episodes) return { title: 'Nueva película', body: g.year ? `${g.name} (${g.year})` : g.name, url, tag: g.id };
    const n = g.episodes.length;
    const seasons = new Set(g.episodes.map((e) => e.season));
    const season = seasons.size === 1 ? g.episodes[0].season : null;
    let body;
    if (g.newSeries) body = `Serie nueva · ${n} ${n === 1 ? 'episodio' : 'episodios'}`;
    else if (n === 1) {
      const e = g.episodes[0];
      body = `Nuevo episodio${e.season != null && e.number != null ? `: T${e.season} E${e.number}` : ''}${e.name ? ` · ${e.name}` : ''}`;
    } else body = `${n} episodios nuevos${season != null ? ` de la temporada ${season}` : ''}`;
    return { title: g.name, body, url, tag: g.id };
  }

  function messagesFor(groups) {
    if (groups.length <= SEPARATE) return groups.map(describe);
    const names = groups.slice(0, 6).map((g) => g.name).join(', ');
    return [{ title: `${groups.length} novedades en Lumen`, body: groups.length > 6 ? `${names} y ${groups.length - 6} más` : names, url: '#/home', tag: 'novedades' }];
  }

  // Something for these users in particular: a recommendation, the answer to a request…
  // itemId: only for those who can open it. arrived: it's the news that this title is here, so the general
  // notice leaves it out. Resolves when sent; never fails.
  async function notify(userIds, message, { itemId, arrived = false } = {}) {
    try {
      const to = [...new Set(userIds)].filter((id) => state.subs[id]);
      if (!to.length) return;
      const enabled = new Set((await users()).map((u) => noDashes(u.id)));
      for (const userId of to) {
        if (!enabled.has(noDashes(userId))) continue;
        if (itemId && !(await userItem(userId, itemId).then((it) => !!it?.Id, () => false))) continue;
        if (arrived && itemId) told.add(`${userId}|${itemId}`);
        await Promise.all((state.subs[userId] || []).map((s) => sendTo(s, message)));
      }
    } catch (e) {
      console.error(`aviso personal: ${e.message}`);
    }
  }

  async function announce(groups) {
    await beforeNews().catch((e) => console.error(`peticiones: ${e.message}`));
    const enabled = new Set((await users()).map((u) => noDashes(u.id)));
    for (const [userId, list] of Object.entries(state.subs)) {
      if (!enabled.has(noDashes(userId))) continue;
      // Only what this user can open: libraries that aren't shared with them are never mentioned.
      const visible = [];
      for (const g of groups.slice(0, 200)) {
        if (told.has(`${userId}|${g.id}`)) continue;
        if (await userItem(userId, g.id).then((it) => !!it?.Id, () => false)) visible.push(g);
      }
      for (const m of messagesFor(visible)) await Promise.all(list.map((s) => sendTo(s, m)));
    }
    told.clear();
  }

  async function check() {
    if (!Object.keys(state.subs).length) {
      if (known) { known = null; state.sig = ''; save(); } // whoever joins later starts from what there is then
      return;
    }
    const sig = await summary();
    if (known && sig === state.sig && Date.now() - lastFull < FULL_MS) { settling = null; return; }
    // Still arriving (a season being copied): wait for it to stop, so it's one notice and not ten.
    if (known && sig !== state.sig && sig !== settling?.sig && Date.now() - (settling?.since ?? Date.now()) < SETTLE_MAX_MS) {
      settling = { sig, since: settling?.since ?? Date.now() };
      return;
    }
    const fresh = await scan();
    settling = null;
    state.sig = sig;
    save(); // before sending: a restart halfway must not repeat the notices
    if (fresh.length) await announce(fresh);
  }

  // One at a time; a failure (Jellyfin restarting) is simply tried again at the next turn.
  function tick() {
    running ||= check().catch((e) => console.error(`novedades: ${e.message}`)).finally(() => { running = null; });
    return running;
  }

  return {
    tick,
    notify,
    start() { setInterval(tick, CHECK_MS).unref(); tick(); },
    publicKey: () => vapid().publicKey,
    // welcome: just turned on, so a first notice shows that it works.
    async subscribe(userId, subscription, welcome) {
      const sub = validSubscription(subscription);
      drop(sub.endpoint); // the same browser with another user now: notices follow whoever is signed in
      state.subs[userId] = [...(state.subs[userId] || []), sub].slice(-MAX_DEVICES);
      save();
      if (!known) tick();
      const sent = welcome ? await sendTo(sub, { title: 'Avisos activados', body: 'Te avisaré aquí de lo nuevo, de tus peticiones y de lo que te recomienden.', url: '#/home', tag: 'bienvenida' }, WELCOME_RETRIES) : undefined;
      return { on: true, sent };
    },
    unsubscribe(userId, endpoint) {
      if (drop(String(endpoint || ''), userId)) save();
      return { on: false };
    },
  };
}

module.exports = { createPush, encrypt };
