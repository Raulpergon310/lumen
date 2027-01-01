// Sound for files whose picture the app plays as-is but whose audio Chromium can't decode (Dolby
// Digital / Dolby Digital Plus). The <video> plays the original file, silent; this reads the same
// file's audio track, decodes it here (WebAssembly) and plays it through Web Audio, following the
// video's clock. Nothing is converted on the server, so playback starts as fast as a direct play.
const AHEAD = 10; // seconds of sound kept scheduled ahead of the picture (rides out short network drops)
const CACHE = 192 * 1024 * 1024; // of the file, kept in memory by the sound's reader
// The reader drops what was used longest ago, and what is read ahead waits there until it is played: the
// cache must hold nearly twice the reserve, with room for scenes heavier than the average.
const RESERVE_BYTES = 80 * 1024 * 1024;
const RESERVE = 60; // seconds of the file read ahead for the sound (less when the cache can't hold them)
const NO_DATA = 6000; // ms a connection may go without delivering anything before it is replaced
const SLOW_WINDOW = 4000; // ms of reading over which a connection's speed is judged
const SLOW_WINDOW_MAX = 12000;
const PARKED = 30000; // ms an open connection waits for the reader to carry on with it
const SILENCE = 10; // seconds without sound while the picture plays: the next best player takes over
const START_LIMIT = 25000; // ms for the sound to be ready to play
const HARD_RESYNC = 0.25; // further off than this: start the sound again at the picture's position
const DEADBAND = 0.012;
const MAX_NUDGE = 0.02; // the picture's speed is nudged by at most 2 % to stay on the sound

let libs = null;
function loadLibs() {
  libs ||= (async () => {
    const mb = await import('mediabunny');
    const ac3 = await import('@mediabunny/ac3');
    ac3.registerAc3Decoder();
    return mb;
  })();
  libs.catch(() => { libs = null; });
  return libs;
}

// How 5.1 is folded into two speakers. The browser's own fold-down ('standard') leaves voices low
// next to music and effects, which is what small laptop speakers suffer most from.
//  - 'dialog': voices (centre) about 6 dB up relative to the rest, surround lower; a limiter catches peaks.
//  - 'night':  the same, plus loud and quiet parts brought closer together.
// Gains per channel: [front, centre, surround]; the subwoofer channel is dropped (as the standard does).
export const MIXES = {
  standard: null,
  dialog: { gains: [0.6, 0.85, 0.4] },
  night: { gains: [0.6, 0.85, 0.4], compress: true },
};

// Builds the chain for a mix between `input` (connect sources here) and `output`. Works on any
// BaseAudioContext, so it can be measured offline. channels: of the track being played.
export function buildMix(ctx, mixName, channels, output) {
  const mix = MIXES[mixName] || null;
  const stereoOut = ctx.destination.channelCount <= 2;
  if (!mix || !stereoOut) return output;
  let tail = output;
  const chain = (node) => { node.connect(tail); tail = node; };

  const limiter = ctx.createDynamicsCompressor();
  Object.entries({ threshold: -4, knee: 0, ratio: 20, attack: 0.003, release: 0.1 }).forEach(([k, v]) => { limiter[k].value = v; });
  chain(limiter);
  if (mix.compress) {
    // (The compressor node raises its own output to make up for what it takes off the peaks.)
    const comp = ctx.createDynamicsCompressor();
    Object.entries({ threshold: -32, knee: 12, ratio: 5, attack: 0.01, release: 0.3 }).forEach(([k, v]) => { comp[k].value = v; });
    chain(comp);
  }
  if (channels < 6) return mix.compress ? tail : output; // stereo/mono: nothing to fold, only the night mode applies

  // Channel order of the decoded sound: L R C LFE Ls Rs (then the rear pair on 7.1).
  const [front, centre, surround] = mix.gains;
  const merger = ctx.createChannelMerger(2);
  merger.connect(tail);
  const splitter = ctx.createChannelSplitter(Math.max(6, channels));
  splitter.channelCountMode = 'explicit';
  splitter.channelCount = Math.max(6, channels);
  splitter.channelInterpretation = 'discrete';
  const route = (from, to, gain) => {
    const g = ctx.createGain();
    g.gain.value = gain;
    splitter.connect(g, from);
    g.connect(merger, 0, to);
  };
  route(0, 0, front);
  route(1, 1, front);
  route(2, 0, centre);
  route(2, 1, centre);
  route(4, 0, surround);
  route(5, 1, surround);
  if (channels >= 8) { route(6, 0, surround); route(7, 1, surround); }
  return splitter;
}

export function softAudioSupported() {
  return typeof WebAssembly === 'object' && !!(window.AudioContext || window.webkitAudioContext)
    && typeof HTMLScriptElement.supports === 'function' && HTMLScriptElement.supports('importmap');
}

export class SoftAudio {
  // ordinal: position of the wanted track among the file's audio tracks (0 = first).
  // bitrate: of the whole file, in bits per second; tells a choked connection from a merely busy one.
  constructor(video, { url, ordinal = 0, mix = 'standard', bitrate = 0, onError, log = () => {} }) {
    this.byteRate = bitrate / 8;
    this.reserve = this.byteRate ? Math.max(AHEAD, Math.min(RESERVE, RESERVE_BYTES / this.byteRate)) : AHEAD;
    this.slowWindow = SLOW_WINDOW;
    this.silence = 0;
    this.mix = mix;
    this.video = video;
    this.url = url;
    this.ordinal = ordinal;
    this.onError = onError;
    this.log = log;
    this.gen = 0;
    this.nodes = new Set();
    this.closed = false;
    this.ready = false;
    this.err = 0;
  }

  async start() {
    this.startTimer = setTimeout(() => {
      if (!this.ready && !this.closed) this.onError?.(new Error('el sonido no llega'));
    }, START_LIMIT);
    const mb = await loadLibs();
    if (this.closed) return;
    this.input = new mb.Input({
      // Kept out of the browser's cache: while the <video> is loading the same file, a second reader
      // going through the cache is refused ("Failed to fetch"). A hiccup is retried a few times.
      source: new mb.UrlSource(this.url, {
        maxCacheSize: CACHE,
        fetchFn: (url, init) => this.steadyFetch(url, init),
        requestInit: { cache: 'no-store' },
        // In seconds, not milliseconds. Gives up after some 10 s, when the next best player takes over.
        getRetryDelay: (attempts) => (attempts <= 7 ? Math.min(2, 0.25 * 2 ** (attempts - 1)) : null),
      }),
      formats: mb.ALL_FORMATS,
    });
    const tracks = await this.input.getAudioTracks();
    const track = tracks[this.ordinal] || tracks[0];
    if (!track) throw new Error('el archivo no tiene pista de audio');
    if (!(await track.canDecode())) throw new Error(`audio ${track.codec || 'desconocido'} no decodificable`);
    if (this.closed) return;
    this.sink = new mb.AudioBufferSink(track);
    this.packets = new mb.EncodedPacketSink(track);

    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx({ latencyHint: 'playback', sampleRate: track.sampleRate || undefined });
    // Real surround when the output has the speakers for it; otherwise Web Audio mixes down to stereo.
    try {
      const max = this.ctx.destination.maxChannelCount;
      if (max >= 6 && track.numberOfChannels >= 6) this.ctx.destination.channelCount = Math.min(max, track.numberOfChannels);
    } catch {}
    this.gain = this.ctx.createGain();
    this.gain.connect(this.ctx.destination);
    this.entry = buildMix(this.ctx, this.mix, track.numberOfChannels, this.gain);

    const v = this.video;
    const on = (ev, fn) => {
      v.addEventListener(ev, fn);
      (this.offs ||= []).push(() => v.removeEventListener(ev, fn));
    };
    on('playing', () => this.run());
    on('pause', () => this.halt());
    on('waiting', () => this.halt());
    on('seeking', () => this.halt());
    on('ended', () => this.halt());
    on('volumechange', () => this.applyVolume());
    this.applyVolume();
    this.ready = true;
    this.watch = setInterval(() => this.follow(), 250);
    if (!v.paused && v.readyState >= 3 && !v.seeking) this.run();
  }

  // fetch() that gives up on a connection that has stopped delivering, or that is too slow to keep up
  // while others on the same line are fine (it happens after a moment of congestion, and can last
  // minutes). The reader then carries on from the same byte over a new connection.
  // The reader hangs up after every few MB and asks again from the next byte. Now and then a new
  // connection is born slow on a perfectly good line, so the open one is kept and carried on with.
  async steadyFetch(url, init = {}) {
    const from = Number(/^bytes=(\d+)-$/.exec(new Headers(init.headers).get('range') || '')?.[1] ?? NaN);
    const kept = this.parked;
    if (kept && kept.pos === from && !init.signal?.aborted) {
      this.unpark();
      return this.steadyBody(kept, init.signal);
    }
    const ac = new AbortController();
    const hangUp = () => ac.abort();
    if (init.signal?.aborted) ac.abort();
    else init.signal?.addEventListener('abort', hangUp, { once: true });
    const noAnswer = setTimeout(() => ac.abort(), NO_DATA);
    let res;
    try {
      res = await fetch(url, { ...init, signal: ac.signal });
    } finally {
      clearTimeout(noAnswer);
    }
    if (!res.body) return res;
    init.signal?.removeEventListener('abort', hangUp);
    return this.steadyBody({ res, ac, reader: res.body.getReader(), pos: res.status === 206 ? from : NaN }, init.signal);
  }

  // conn: { res, ac, reader, pos }; pos is the next byte of the file it will deliver.
  steadyBody(conn, signal) {
    const { res, ac, reader } = conn;
    let reading = false;
    const leave = () => {
      if (reading || this.closed || ac.signal.aborted || !(conn.pos >= 0)) ac.abort();
      else this.park(conn);
    };
    if (signal?.aborted) leave();
    else signal?.addEventListener('abort', leave, { once: true });
    let waited = 0;
    let got = 0;
    const body = new ReadableStream({
      pull: async (out) => {
        let timer;
        reading = true;
        try {
          const asked = performance.now();
          const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('conexión parada')), NO_DATA); });
          const { done, value } = await Promise.race([reader.read(), late]);
          if (done) return out.close();
          // Only the time spent waiting for data counts: with the reserve full, nobody is reading.
          waited += performance.now() - asked;
          got += value.length;
          conn.pos += value.length;
          // With next to nothing in hand, just keeping up isn't enough, and there's less time to find out.
          const dry = this.running && this.readTo - this.video.currentTime < AHEAD;
          if (waited >= this.slowWindow * (dry ? 0.6 : 1)) {
            const slow = got / (waited / 1000) < this.byteRate * (dry ? 2 : 1.1);
            waited = 0;
            got = 0;
            if (slow && this.runningShort()) {
              // If the line itself is slow, a new connection won't help: each one is given longer.
              if (this.running) this.slowWindow = Math.min(SLOW_WINDOW_MAX, this.slowWindow * 2);
              throw new Error('conexión demasiado lenta');
            }
            if (!slow) this.slowWindow = SLOW_WINDOW;
          }
          out.enqueue(value);
        } catch (e) {
          if (!ac.signal.aborted) this.log(`soft audio: ${e.message}, se abre otra`);
          ac.abort();
          throw e;
        } finally {
          reading = false;
          clearTimeout(timer);
        }
      },
      cancel: () => ac.abort(),
    }, { highWaterMark: 0 });
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  }

  park(conn) {
    this.unpark()?.ac.abort();
    this.parked = conn;
    this.parkTimer = setTimeout(() => this.unpark()?.ac.abort(), PARKED);
  }

  unpark() {
    const conn = this.parked;
    this.parked = null;
    clearTimeout(this.parkTimer);
    return conn;
  }

  runningShort() {
    return !this.ready || (this.readTo ?? 0) - this.video.currentTime < this.reserve * 0.75;
  }

  // Reads the file well ahead of the sound being decoded, so that it waits in the reader's cache: the
  // picture has close to a minute in hand, and the sound must last as long when the network drops.
  async readAhead(gen, from) {
    try {
      let p = (await this.packets.getPacket(from)) || (await this.packets.getFirstPacket());
      while (p && gen === this.gen) {
        this.readTo = p.timestamp;
        while (gen === this.gen && p.timestamp - this.video.currentTime > this.reserve) await sleep(500);
        if (gen === this.gen) p = await this.packets.getNextPacket(p);
      }
    } catch {} // the sound's own reading meets the same error and deals with it
  }

  applyVolume() {
    const v = this.video;
    if (this.gain) this.gain.gain.value = v.muted ? 0 : v.volume;
  }

  // Where the sound is, in the file's time.
  audioPos() {
    return this.anchorMedia + (this.ctx.currentTime - this.anchorCtx);
  }

  latency() {
    return (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0);
  }

  halt() {
    this.gen++;
    this.running = false;
    this.soundEnd = 0;
    for (const n of this.nodes) { try { n.stop(); } catch {} }
    this.nodes.clear();
    this.setRate(1);
  }

  async run() {
    if (!this.ready || this.closed) return;
    this.halt();
    const gen = this.gen;
    const v = this.video;
    try {
      if (this.ctx.state !== 'running') await this.ctx.resume();
      // The sound card can take a second to start, "running" but with its clock still: tying the picture
      // to a stopped clock would put the sound late and force a restart moments later.
      const still = this.ctx.currentTime;
      for (let i = 0; i < 150 && gen === this.gen && this.ctx.currentTime === still; i++) await sleep(20);
      if (gen !== this.gen) return;
      // The picture keeps moving while the first sound is fetched and decoded, so the anchor ties
      // "now" on the audio clock to "now" on the picture; late buffers start part-way in.
      // A frame's own timing is exact; currentTime alone is off by a few tenths while playback starts.
      const frame = await nextFrame(v);
      if (gen !== this.gen) return;
      if (frame) {
        this.anchorCtx = this.ctx.currentTime + (frame.expectedDisplayTime - performance.now()) / 1000;
        this.anchorMedia = frame.mediaTime;
      } else {
        this.anchorCtx = this.ctx.currentTime;
        this.anchorMedia = v.currentTime;
      }
      this.err = 0;
      this.off = 0;
      this.running = true;
      this.finished = false;
      this.readTo = v.currentTime;
      this.slowWindow = SLOW_WINDOW;
      this.readAhead(gen, v.currentTime);
      // Read once: the browser's estimate wobbles, and applying it anew to each 32 ms piece would leave
      // tiny holes and overlaps between them.
      const latency = this.latency();
      let next = null; // where the previous piece ends, on the audio clock
      for await (const { buffer, timestamp, duration } of this.sink.buffers(Math.max(0, v.currentTime - 0.1))) {
        if (gen !== this.gen) return;
        let when = this.anchorCtx + (timestamp - this.anchorMedia) - latency;
        // The file's timestamps are rounded (1 ms in MKV): pieces that follow each other are joined exactly.
        if (next !== null && Math.abs(when - next) < 0.005) when = next;
        next = when + buffer.duration;
        const now = this.ctx.currentTime;
        if (when + duration > now) {
          const node = this.ctx.createBufferSource();
          node.buffer = buffer;
          node.connect(this.entry);
          node.onended = () => this.nodes.delete(node);
          if (when >= now) node.start(when);
          else node.start(now, now - when);
          this.nodes.add(node);
          this.soundEnd = when + duration;
        }
        while (gen === this.gen && timestamp - this.audioPos() > AHEAD) await sleep(150);
      }
      if (gen === this.gen) this.finished = true;
    } catch (e) {
      if (gen !== this.gen || this.closed) return;
      this.log(`soft audio: ${e.message}`);
      this.onError?.(e);
    }
  }

  // The picture runs on the system clock and the sound on the sound card's: they drift apart slowly.
  // The picture's speed is nudged imperceptibly to stay on the sound; a big gap restarts the sound.
  follow() {
    const v = this.video;
    const at = performance.now();
    const elapsed = Math.min(2, (at - (this.lastLook ?? at)) / 1000);
    this.lastLook = at;
    if (!this.running || v.paused || v.seeking || v.readyState < 3) return;
    // The picture goes on but the sound has run dry.
    this.silence = this.finished || this.soundEnd > this.ctx.currentTime ? 0 : this.silence + elapsed;
    if (this.silence > SILENCE) {
      this.silence = 0;
      this.onError?.(new Error('el sonido no llega'));
      return;
    }
    const raw = v.currentTime - this.audioPos();
    this.err = this.err * 0.8 + raw * 0.2;
    // Two readings in a row: a single odd one (the picture's clock hiccups when it starts) is ignored.
    this.off = Math.abs(raw) > HARD_RESYNC ? (this.off || 0) + 1 : 0;
    if (this.off >= 2) {
      this.off = 0;
      this.log(`soft audio: resincroniza (${raw.toFixed(3)} s)`);
      this.run();
      return;
    }
    const e = this.err;
    this.setRate(Math.abs(e) < DEADBAND ? 1 : 1 - Math.max(-MAX_NUDGE, Math.min(MAX_NUDGE, e * 0.5)));
  }

  setRate(r) {
    const v = this.video;
    if (Math.abs(v.playbackRate - r) > 0.0005) v.playbackRate = r;
  }

  // For checks from outside (tests, the log): how far the picture is from the sound, in seconds.
  drift() {
    return this.running ? this.video.currentTime - this.audioPos() : null;
  }

  destroy() {
    if (this.closed) return;
    this.closed = true;
    this.halt();
    clearInterval(this.watch);
    clearTimeout(this.startTimer);
    this.unpark()?.ac.abort();
    for (const off of this.offs || []) off();
    try { this.input?.dispose(); } catch {}
    this.ctx?.close().catch(() => {});
  }
}

// The next picture frame's timing ({ mediaTime, expectedDisplayTime }), or null where the browser can't tell.
function nextFrame(video) {
  if (!video.requestVideoFrameCallback) return Promise.resolve(null);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), 400);
    video.requestVideoFrameCallback((_now, meta) => { clearTimeout(t); resolve(meta); });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
