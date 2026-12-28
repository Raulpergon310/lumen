// The audio and subtitles chosen by hand in one episode are used in every episode of that series.
// Track numbers change from file to file, so what is remembered is what the track is (language, title,
// forced…) and each episode looks for its own equivalent. Kept per user and series on this device and,
// with the friends service, shared with the user's other devices.
import { ctx } from './context.js';
import { store, log } from './store.js';

const KEY = 'seriesTracks';
const MAX_SERIES = 400;
const SAME_LANG = {
  es: 'spa', esp: 'spa', en: 'eng', ja: 'jpn', fr: 'fre', fra: 'fre', de: 'ger', deu: 'ger', it: 'ita', pt: 'por',
  ko: 'kor', zh: 'chi', zho: 'chi', ru: 'rus', ca: 'cat', eu: 'baq', eus: 'baq', gl: 'glg', und: '',
};

const text = (s) => `${s.Title || ''} ${s.DisplayTitle || ''}`;
const streamsOf = (ms, type) => (ms?.MediaStreams || []).filter((s) => s.Type === type);

function langOf(s) {
  const code = (s.Language || '').toLowerCase().split('-')[0];
  const lang = SAME_LANG[code] ?? code;
  return lang || (/espa[ñn]ol|castellano|spanish|latino/i.test(text(s)) ? 'spa' : '');
}

function describe(s, list) {
  const t = text(s);
  return {
    lang: langOf(s),
    title: (s.Title || '').trim().toLowerCase(),
    variant: /latino|latam|mexic|es-419/i.test(`${t} ${s.Language || ''}`) ? 'lat' : /castellano|espa[ñn]a|es-es|european/i.test(`${t} ${s.Language || ''}`) ? 'cas' : '',
    forced: !!s.IsForced || /forz|forced/i.test(t),
    sdh: !!s.IsHearingImpaired || /sdh|\bcc\b|hearing|sordos/i.test(t),
    comment: /coment|commentary/i.test(t),
    codec: (s.Codec || '').toLowerCase(),
    channels: s.Channels || 0,
    nth: list.indexOf(s),
    of: list.length,
  };
}

// This file's track equivalent to the remembered one, or undefined when it has none.
function match(want, list) {
  let found;
  let top = -1;
  for (const s of list) {
    const d = describe(s, list);
    if (d.lang !== want.lang || d.forced !== want.forced || d.comment !== want.comment) continue;
    const sameTitle = !!want.title && d.title === want.title;
    const samePlace = d.nth === want.nth && d.of === want.of;
    if (!want.lang && !sameTitle && !samePlace) continue; // no language tag: only a sure match
    const score = (d.variant === want.variant ? 8 : 0) + (sameTitle ? 4 : 0) + (d.sdh === want.sdh ? 2 : 0)
      + (d.codec === want.codec ? 1 : 0) + (d.channels === want.channels ? 1 : 0) + (samePlace ? 0.5 : 0);
    if (score > top) { top = score; found = s; }
  }
  return found;
}

const noDashes = (id) => String(id).replace(/-/g, '').toLowerCase();
const keyOf = (item) => (item?.Type === 'Episode' && item.SeriesId && ctx.api ? `${ctx.api.userId}:${noDashes(item.SeriesId)}` : null);
const choiceOf = (item) => { const k = keyOf(item); return k ? store.get(KEY, {})[k] : undefined; };

// type: 'Audio' | 'Subtitle'. index: the stream chosen, -1 = no subtitles, undefined = back to automatic.
// True when it was kept for the whole series.
export function rememberTrack(item, ms, type, index) {
  const key = keyOf(item);
  if (!key) return false;
  const list = streamsOf(ms, type);
  const stream = list.find((s) => s.Index === index);
  if (!stream && index !== undefined && !(type === 'Subtitle' && index === -1)) return false;
  const all = { ...store.get(KEY, {}) };
  const entry = { ...all[key], at: Date.now(), synced: false };
  const field = type === 'Audio' ? 'audio' : 'sub';
  if (index === undefined) delete entry[field];
  else entry[field] = stream ? describe(stream, list) : 'none';
  all[key] = entry;
  saveAll(all);
  sendPending();
  return true;
}

function saveAll(all) {
  store.set(KEY, Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_SERIES)));
}

// ---------- the same on every device ----------
// synced: the service has this choice. What isn't sent yet wins over what the service says, so nothing
// chosen without connection is lost; otherwise the service has the latest one.
let sending = null;
function sendPending() {
  sending ||= send().catch((e) => log(`pistas por serie: ${e.message}`)).finally(() => { sending = null; });
  return sending;
}

async function send() {
  const api = ctx.api;
  const prefix = `${api.userId}:`;
  const { social } = await import('./social.js');
  for (;;) {
    const next = Object.entries(store.get(KEY, {})).find(([k, e]) => k.startsWith(prefix) && !e.synced);
    if (!next || ctx.api !== api) return;
    const [key, entry] = next;
    await social.setTracks(key.slice(prefix.length), entry);
    const all = { ...store.get(KEY, {}) };
    // Changed again while it was being sent: the new one goes in the next round.
    if (all[key]?.at === entry.at) { all[key] = { ...entry, synced: true }; saveAll(all); }
  }
}

const FRESH_MS = 30 * 1000;
let pulled = { api: null, at: 0, p: null };

// Brings what was chosen on other devices. Asked at most every half minute; never fails.
export function refreshTracks() {
  const api = ctx.api;
  if (!api) return Promise.resolve();
  if (pulled.api === api && Date.now() - pulled.at < FRESH_MS) return pulled.p;
  const p = pull(api).catch((e) => log(`pistas por serie: ${e.message}`));
  pulled = { api, at: Date.now(), p };
  return p;
}

async function pull(api) {
  const { social, socialUrl } = await import('./social.js');
  if (!(await socialUrl())) return;
  const remote = await social.tracks();
  if (ctx.api !== api) return;
  const all = { ...store.get(KEY, {}) };
  let changed = false;
  for (const [seriesId, e] of Object.entries(remote)) {
    const key = `${api.userId}:${seriesId}`;
    if (all[key] && !all[key].synced) continue;
    if (all[key] && JSON.stringify([all[key].audio, all[key].sub]) === JSON.stringify([e.audio, e.sub])) continue;
    all[key] = { audio: e.audio, sub: e.sub, at: e.at, synced: true };
    changed = true;
  }
  if (changed) saveAll(all);
  await sendPending();
}

// Makes the series' audio this file's default track, so every later decision (player, subtitles) uses it.
export function applySeriesAudio(item, ms) {
  const want = choiceOf(item)?.audio;
  const s = want && match(want, streamsOf(ms, 'Audio'));
  if (s) ms.DefaultAudioStreamIndex = s.Index;
  return ms;
}

// The series' subtitles in this file: stream index, -1 = none, undefined = nothing chosen (or not here).
export function seriesSubtitle(item, ms) {
  const want = choiceOf(item)?.sub;
  if (!want) return undefined;
  return want === 'none' ? -1 : match(want, streamsOf(ms, 'Subtitle'))?.Index;
}
