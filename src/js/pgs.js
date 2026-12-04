// PGS subtitles (the image subtitles of Blu-rays) drawn by the app over the video, so the server doesn't
// have to burn them into the picture (a full conversion of the film). Jellyfin hands the original
// stream over as-is (Stream.pgssub); here it is read once, and each subtitle image is decoded only when
// its time comes. Plain JavaScript and a <canvas>: it works on old TVs without WebAssembly.
//
// The format: segments "PG" + times + type. A display set is PCS (where and which objects), PDS
// (palette, YCbCr), ODS (the image, run-length encoded, possibly in several parts) and END.

const PCS = 0x16;
const PDS = 0x14;
const ODS = 0x15;
const END = 0x80;
const TICK_MS = 120;

let serial = 0;

// YCbCr (BT.709, limited range) + alpha → a pixel for a little-endian Uint32 view of ImageData (RGBA).
function rgba(y, cr, cb, a) {
  const l = 1.164 * (y - 16);
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  const r = clamp(l + 1.793 * (cr - 128));
  const g = clamp(l - 0.213 * (cb - 128) - 0.533 * (cr - 128));
  const b = clamp(l + 2.112 * (cb - 128));
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

// Display sets in time order: { pts, w, h, items: [{ x, y, crop, obj, pal }] } (no items = clear the screen).
export function parsePgs(b) {
  const events = [];
  let palettes = {};
  let objects = {};
  let pcs = null;
  let pos = 0;
  while (pos + 13 <= b.length) {
    if (b[pos] !== 0x50 || b[pos + 1] !== 0x47) { pos++; continue; } // "PG": resync if lost
    const pts = (b[pos + 2] * 16777216 + (b[pos + 3] << 16) + (b[pos + 4] << 8) + b[pos + 5]) / 90000;
    const type = b[pos + 10];
    const size = (b[pos + 11] << 8) | b[pos + 12];
    const d = pos + 13;
    pos = d + size;
    if (pos > b.length) break;
    if (type === PCS) {
      const n = b[d + 10];
      if (b[d + 7] & 0x80) { palettes = {}; objects = {}; } // epoch start: nothing earlier is reused
      const comps = [];
      let p = d + 11;
      for (let i = 0; i < n; i++) {
        const comp = { obj: (b[p] << 8) | b[p + 1], x: (b[p + 4] << 8) | b[p + 5], y: (b[p + 6] << 8) | b[p + 7], crop: null };
        const cropped = b[p + 3] & 0x80;
        p += 8;
        if (cropped) {
          comp.crop = { x: (b[p] << 8) | b[p + 1], y: (b[p + 2] << 8) | b[p + 3], w: (b[p + 4] << 8) | b[p + 5], h: (b[p + 6] << 8) | b[p + 7] };
          p += 8;
        }
        comps.push(comp);
      }
      pcs = { pts, w: (b[d] << 8) | b[d + 1], h: (b[d + 2] << 8) | b[d + 3], pal: b[d + 9], comps };
    } else if (type === PDS) {
      const id = b[d];
      // A new array each time: display sets already read keep the colours they had.
      const pal = new Uint32Array(256);
      if (palettes[id]) pal.set(palettes[id].colors);
      for (let p = d + 2; p + 5 <= d + size; p += 5) pal[b[p]] = rgba(b[p + 1], b[p + 2], b[p + 3], b[p + 4]);
      palettes[id] = { colors: pal, id: ++serial };
    } else if (type === ODS) {
      const id = (b[d] << 8) | b[d + 1];
      if (b[d + 3] & 0x80) {
        objects[id] = { w: (b[d + 7] << 8) | b[d + 8], h: (b[d + 9] << 8) | b[d + 10], chunks: [[d + 11, d + size]], id: ++serial };
      } else if (objects[id]) {
        objects[id] = { ...objects[id], chunks: objects[id].chunks.concat([[d + 4, d + size]]) };
      }
    } else if (type === END && pcs) {
      const items = [];
      for (const c of pcs.comps) {
        const obj = objects[c.obj];
        const pal = palettes[pcs.pal];
        if (obj && pal) items.push({ x: c.x, y: c.y, crop: c.crop, obj, pal });
      }
      events.push({ pts: pcs.pts, w: pcs.w, h: pcs.h, items });
      pcs = null;
    }
  }
  events.sort((a, c) => a.pts - c.pts);
  return events;
}

// Run-length decoding into a canvas of the object's size.
function decode(b, obj, pal) {
  let len = 0;
  for (const [s, e] of obj.chunks) len += e - s;
  const data = new Uint8Array(len);
  let at = 0;
  for (const [s, e] of obj.chunks) { data.set(b.subarray(s, e), at); at += e - s; }

  const { w, h } = obj;
  const out = new Uint32Array(w * h);
  const colors = pal.colors;
  let px = 0;
  let p = 0;
  while (p < data.length && px < out.length) {
    const c = data[p++];
    if (c) { out[px++] = colors[c]; continue; }
    const f = data[p++];
    if (f === 0) { const rem = px % w; if (rem) px += w - rem; continue; } // end of line
    let run = f & 0x3f;
    if (f & 0x40) run = (run << 8) | data[p++];
    const v = f & 0x80 ? colors[data[p++]] : colors[0];
    const stop = Math.min(px + run, out.length);
    while (px < stop) out[px++] = v;
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  new Uint32Array(img.data.buffer).set(out);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function download(url) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('GET', url);
    x.responseType = 'arraybuffer';
    x.onload = () => (x.status >= 200 && x.status < 300 && x.response ? resolve(x.response) : reject(new Error(`HTTP ${x.status}`)));
    x.onerror = () => reject(new Error('sin conexión'));
    x.send();
  });
}

export class PgsSubtitles {
  constructor(video, host) {
    this.video = video;
    this.canvas = document.createElement('canvas');
    // Over the picture, under the controls (like the text subtitles, .p-subs).
    this.canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;z-index:2;pointer-events:none';
    host.appendChild(this.canvas);
    this.events = [];
    this.shown = -2;
    this.cache = new Map();
    this.closed = false;
  }

  async load(url) {
    const buf = await download(url);
    if (this.closed) return;
    this.data = new Uint8Array(buf);
    this.events = parsePgs(this.data);
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.video.addEventListener('seeked', this.onSeek = () => this.tick());
    this.tick();
  }

  // The last display set that has started by now (binary search).
  find(t) {
    const ev = this.events;
    let lo = 0;
    let hi = ev.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ev[mid].pts <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
  }

  tick() {
    if (this.closed) return;
    const i = this.find(this.video.currentTime);
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    if (i === this.shown && cw === this.canvas.width && ch === this.canvas.height) return;
    this.shown = i;
    this.draw(i >= 0 ? this.events[i] : null, cw, ch);
  }

  draw(ev, cw, ch) {
    const c = this.canvas;
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);
    if (!ev || !ev.items.length || !ev.w || !ev.h) return;
    // The subtitle frame (e.g. 3840x2160, black bars included) fitted to the player like the video.
    const s = Math.min(cw / ev.w, ch / ev.h);
    const ox = (cw - ev.w * s) / 2;
    const oy = (ch - ev.h * s) / 2;
    for (const it of ev.items) {
      const key = `${it.obj.id}/${it.pal.id}`;
      let img = this.cache.get(key);
      if (!img) {
        if (this.cache.size > 12) this.cache.clear();
        img = decode(this.data, it.obj, it.pal);
        this.cache.set(key, img);
      }
      if (it.crop) ctx.drawImage(img, it.crop.x, it.crop.y, it.crop.w, it.crop.h, ox + it.x * s, oy + it.y * s, it.crop.w * s, it.crop.h * s);
      else ctx.drawImage(img, ox + it.x * s, oy + it.y * s, it.obj.w * s, it.obj.h * s);
    }
  }

  destroy() {
    this.closed = true;
    clearInterval(this.timer);
    if (this.onSeek) this.video.removeEventListener('seeked', this.onSeek);
    this.canvas.remove();
    this.cache.clear();
    this.data = null;
    this.events = [];
  }
}
