// DOM pieces old webOS TVs (Chromium 38) lack and core-js doesn't cover. Loaded before the app in the
// legacy webOS build only. Each one is installed only where it is missing.
/* eslint-disable no-extend-native */
(function () {
  var EP = Element.prototype;
  var CDP = CharacterData.prototype;
  var DP = Document.prototype;
  var DFP = DocumentFragment.prototype;

  function nodes(args) {
    var frag = document.createDocumentFragment();
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      frag.appendChild(a instanceof Node ? a : document.createTextNode(String(a)));
    }
    return frag;
  }
  function define(protos, name, fn) {
    protos.forEach(function (p) {
      if (!(name in p)) Object.defineProperty(p, name, { value: fn, configurable: true, writable: true });
    });
  }

  // ---------- ChildNode / ParentNode (Chrome 54, replaceChildren 86) ----------
  define([EP, DP, DFP], 'append', function () { this.appendChild(nodes(arguments)); });
  define([EP, DP, DFP], 'prepend', function () { this.insertBefore(nodes(arguments), this.firstChild); });
  define([EP, DP, DFP], 'replaceChildren', function () {
    var f = nodes(arguments);
    while (this.lastChild) this.removeChild(this.lastChild);
    this.appendChild(f);
  });
  define([EP, CDP], 'before', function () { if (this.parentNode) this.parentNode.insertBefore(nodes(arguments), this); });
  define([EP, CDP], 'after', function () { if (this.parentNode) this.parentNode.insertBefore(nodes(arguments), this.nextSibling); });
  define([EP, CDP], 'replaceWith', function () { if (this.parentNode) this.parentNode.replaceChild(nodes(arguments), this); });
  define([EP, CDP], 'remove', function () { if (this.parentNode) this.parentNode.removeChild(this); });
  define([EP], 'closest', function (sel) {
    var el = this;
    while (el && el.nodeType === 1) { if (el.matches(sel)) return el; el = el.parentElement; }
    return null;
  });
  define([EP], 'toggleAttribute', function (name, force) {
    var on = force === undefined ? !this.hasAttribute(name) : !!force;
    if (on) this.setAttribute(name, ''); else this.removeAttribute(name);
    return on;
  });
  if (!('isConnected' in Node.prototype)) {
    Object.defineProperty(Node.prototype, 'isConnected', {
      configurable: true,
      get: function () { return this.ownerDocument ? this.ownerDocument.documentElement.contains(this) : false; },
    });
  }
  if (!window.CSS) window.CSS = {};
  if (!CSS.escape) {
    CSS.escape = function (s) { return String(s).replace(/[^a-zA-Z0-9_ -￿-]/g, function (c) { return '\\' + c; }); };
  }

  // ---------- scrolling with options (Chrome 61) ----------
  var smoothOk = 'scrollBehavior' in document.documentElement.style;
  if (!smoothOk) {
    var winTo = window.scrollTo;
    var winBy = window.scrollBy;
    window.scrollTo = function (a, b) {
      if (a && typeof a === 'object') winTo.call(window, a.left !== undefined ? a.left : window.pageXOffset, a.top !== undefined ? a.top : window.pageYOffset);
      else winTo.call(window, a, b);
    };
    window.scrollBy = function (a, b) {
      if (a && typeof a === 'object') winBy.call(window, a.left || 0, a.top || 0);
      else winBy.call(window, a, b);
    };
    EP.scrollTo = function (a, b) {
      if (a && typeof a === 'object') {
        if (a.left !== undefined) this.scrollLeft = a.left;
        if (a.top !== undefined) this.scrollTop = a.top;
      } else { this.scrollLeft = a; this.scrollTop = b; }
    };
    EP.scrollBy = function (a, b) {
      if (a && typeof a === 'object') { this.scrollLeft += a.left || 0; this.scrollTop += a.top || 0; }
      else { this.scrollLeft += a; this.scrollTop += b; }
    };
    // scrollIntoView({ block: 'center' }): the old browser only knows true/false (top/bottom).
    var intoView = EP.scrollIntoView;
    EP.scrollIntoView = function (opt) {
      if (!opt || typeof opt !== 'object') return intoView.call(this, opt !== false);
      var r = this.getBoundingClientRect();
      var box = scrollParent(this);
      if (box) {
        var b = box.getBoundingClientRect();
        if (opt.inline === 'nearest' || opt.inline === undefined) {
          if (r.left < b.left) box.scrollLeft -= b.left - r.left;
          else if (r.right > b.right) box.scrollLeft += r.right - b.right;
        }
      }
      var h = window.innerHeight;
      var target;
      if (opt.block === 'center') target = window.pageYOffset + r.top - (h - r.height) / 2;
      else if (opt.block === 'end') target = window.pageYOffset + r.bottom - h;
      else if (opt.block === 'nearest') target = r.top < 0 ? window.pageYOffset + r.top : r.bottom > h ? window.pageYOffset + r.bottom - h : window.pageYOffset;
      else target = window.pageYOffset + r.top;
      winTo.call(window, window.pageXOffset, Math.max(0, target));
    };
  }
  function scrollParent(el) {
    for (var p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      var s = getComputedStyle(p);
      if (/auto|scroll/.test(s.overflowX) && p.scrollWidth > p.clientWidth) return p;
    }
    return null;
  }

  // ---------- addEventListener options: { capture, once, passive, signal } (Chrome 49–90) ----------
  // The old browser reads an options object as `capture = true`.
  var supportsOptions = false;
  try {
    var probe = Object.defineProperty({}, 'capture', { get: function () { supportsOptions = true; return false; } });
    window.addEventListener('lumen-probe', null, probe);
    window.removeEventListener('lumen-probe', null, probe);
  } catch (e) { /* ignore */ }
  // In old Blink addEventListener may live on Node/Window rather than on EventTarget.prototype.
  var targets = window.EventTarget && EventTarget.prototype.addEventListener
    ? [EventTarget.prototype]
    : [Node.prototype, Window.prototype, XMLHttpRequest.prototype];
  if (!supportsOptions) targets.forEach(patchListeners);
  function patchListeners(proto) {
    var add = proto.addEventListener;
    var remove = proto.removeEventListener;
    var wrapped = new WeakMap();
    var key = function (type, capture) { return type + (capture ? '/c' : '/b'); };
    proto.addEventListener = function (type, fn, opts) {
      if (!fn || !opts || typeof opts !== 'object') return add.call(this, type, fn, opts);
      var capture = !!opts.capture;
      if (opts.signal && opts.signal.aborted) return undefined;
      var target = this;
      var real = fn;
      if (opts.once) {
        real = function (e) {
          remove.call(target, type, real, capture);
          return typeof fn === 'function' ? fn.call(this, e) : fn.handleEvent(e);
        };
        var map = wrapped.get(fn) || {};
        map[key(type, capture)] = real;
        wrapped.set(fn, map);
      }
      add.call(this, type, real, capture);
      if (opts.signal) opts.signal.addEventListener('abort', function () { remove.call(target, type, real, capture); });
      return undefined;
    };
    proto.removeEventListener = function (type, fn, opts) {
      var capture = opts && typeof opts === 'object' ? !!opts.capture : !!opts;
      var map = fn && typeof fn === 'object' || typeof fn === 'function' ? wrapped.get(fn) : null;
      var real = (map && map[key(type, capture)]) || fn;
      return remove.call(this, type, real, capture);
    };
  }

  // ---------- webOS: the window doesn't scroll ----------
  // In a webOS app the page itself never scrolls (the app manager fixes the viewport), so #view is the
  // scrolling box (extra.css) and the app's window.scrollY / scrollTo / scrollBy / 'scroll' are sent
  // to it. Moves glide for a short moment, as smooth scrolling does in newer browsers.
  if (window.PalmSystem) {
    var view = document.getElementById('view');
    var glide = null;
    var moveTo = function (y, smooth) {
      y = Math.max(0, Math.min(y, view.scrollHeight - view.clientHeight));
      if (glide) { cancelAnimationFrame(glide); glide = null; }
      var from = view.scrollTop;
      if (!smooth || Math.abs(y - from) < 2) { view.scrollTop = y; return; }
      var start = 0;
      var step = function (t) {
        if (!start) start = t;
        var k = Math.min(1, (t - start) / 220);
        view.scrollTop = from + (y - from) * (1 - Math.pow(1 - k, 3));
        glide = k < 1 ? requestAnimationFrame(step) : null;
      };
      glide = requestAnimationFrame(step);
    };
    var yOf = function () { return view.scrollTop; };
    ['scrollY', 'pageYOffset'].forEach(function (name) {
      try { Object.defineProperty(window, name, { configurable: true, get: yOf }); } catch (e) { /* ignore */ }
    });
    window.scrollTo = function (a, b) {
      if (a && typeof a === 'object') { if (a.top !== undefined) moveTo(a.top, a.behavior === 'smooth'); } else moveTo(b || 0, false);
    };
    window.scrollBy = function (a, b) {
      if (a && typeof a === 'object') moveTo(view.scrollTop + (a.top || 0), a.behavior === 'smooth'); else moveTo(view.scrollTop + (b || 0), false);
    };
    view.addEventListener('scroll', function () { window.dispatchEvent(new Event('scroll')); });
    // Shown in the page: the element's box, moved into the visible part of #view.
    EP.scrollIntoView = function (opt) {
      var r = this.getBoundingClientRect();
      var box = scrollParent(this);
      if (box && box !== view) {
        var b = box.getBoundingClientRect();
        if (r.left < b.left) box.scrollLeft -= b.left - r.left;
        else if (r.right > b.right) box.scrollLeft += r.right - b.right;
      }
      var h = window.innerHeight;
      var block = opt && typeof opt === 'object' ? opt.block : opt === false ? 'end' : 'start';
      var top = view.scrollTop;
      var target = block === 'center' ? top + r.top - (h - r.height) / 2
        : block === 'end' ? top + r.bottom - h
          : block === 'nearest' ? (r.top < 0 ? top + r.top : r.bottom > h ? top + r.bottom - h : top)
            : top + r.top;
      moveTo(target, !!(opt && opt.behavior === 'smooth'));
    };
  }

  // ---------- media: play() returns a promise since Chrome 50 ----------
  var play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    var r = play.apply(this, arguments);
    return r && typeof r.then === 'function' ? r : Promise.resolve();
  };

  // ---------- KeyboardEvent.key (Chrome 51) ----------
  var KEYS = {
    8: 'Backspace', 9: 'Tab', 13: 'Enter', 16: 'Shift', 17: 'Control', 18: 'Alt', 19: 'MediaPause', 27: 'Escape', 32: ' ',
    33: 'PageUp', 34: 'PageDown', 35: 'End', 36: 'Home', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown',
    46: 'Delete', 93: 'ContextMenu', 179: 'MediaPlayPause', 412: 'MediaRewind', 413: 'MediaStop', 415: 'MediaPlay',
    417: 'MediaFastForward', 461: 'GoBack', 10252: 'MediaPlayPause',
    186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'",
  };
  if (!('key' in KeyboardEvent.prototype)) {
    Object.defineProperty(KeyboardEvent.prototype, 'key', {
      configurable: true,
      get: function () {
        var c = this.keyCode || this.which;
        if (this.type === 'keypress' && c) return String.fromCharCode(c);
        if (KEYS[c]) return KEYS[c];
        if (c >= 65 && c <= 90) return String.fromCharCode(this.shiftKey ? c : c + 32);
        if (c >= 48 && c <= 57) return String.fromCharCode(c);
        if (c >= 96 && c <= 105) return String.fromCharCode(c - 48);
        if (c >= 112 && c <= 123) return 'F' + (c - 111);
        return 'Unidentified';
      },
    });
    // new KeyboardEvent('keydown', { key }) — the app makes these for the remote and controllers.
    var KE = window.KeyboardEvent;
    var Patched = function KeyboardEvent(type, init) {
      var e;
      try { e = new KE(type, init); } catch (err) {
        e = document.createEvent('Event');
        e.initEvent(type, !!(init && init.bubbles), !!(init && init.cancelable));
      }
      if (init && init.key !== undefined) Object.defineProperty(e, 'key', { value: init.key, configurable: true });
      return e;
    };
    Patched.prototype = KE.prototype;
    window.KeyboardEvent = Patched;
  }
})();
