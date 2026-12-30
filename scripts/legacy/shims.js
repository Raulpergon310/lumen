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
  // In a webOS app the page itself never scrolls (the app manager fixes the viewport). #view stays still too
  // and the page inside it is moved as a layer (extra.css): scrolling a box paints the whole screen again,
  // some 240 ms per frame on a 2017 TV, and moving a layer about 50. The app's window.scrollY / scrollTo /
  // scrollBy / 'scroll' are sent here. Rows of cards move the same way.
  if (window.PalmSystem) {
    var view = document.getElementById('view');
    var ROW = '.row-track, .episodes';
    var GLIDE = 180;
    var y = 0;
    var gliding = null;
    var place = function (el, x, top, smooth) {
      el.style.webkitTransition = smooth ? '-webkit-transform ' + GLIDE + 'ms ease-out' : 'none';
      el.style.webkitTransform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(top) + 'px,0)';
    };
    var paint = function (smooth) {
      for (var el = view.firstElementChild; el; el = el.nextElementSibling) {
        place(el, 0, -y, smooth);
        // The page's background picture stays put while the page moves over it.
        var bg = el.querySelector('.detail-backdrop');
        if (bg) place(bg, 0, y, smooth);
      }
    };
    var maxY = function () {
      var h = 0;
      for (var el = view.firstElementChild; el; el = el.nextElementSibling) h = Math.max(h, el.offsetTop + el.offsetHeight);
      return Math.max(0, h - view.clientHeight);
    };
    // Where the page is right now, also half way through a glide.
    var yOf = function () {
      var el = gliding && view.firstElementChild;
      return el ? el.offsetTop - el.getBoundingClientRect().top : y;
    };
    // The lazy pictures and the app hear about it once, when the page is in its place.
    var tell = function () { gliding = null; view.dispatchEvent(new Event('scroll')); };
    var moveTo = function (to, smooth) {
      to = Math.round(Math.max(0, Math.min(to, maxY())));
      if (to === y) return;
      y = to;
      clearTimeout(gliding);
      gliding = setTimeout(tell, smooth ? GLIDE + 20 : 0);
      paint(smooth);
    };
    // Another page: it starts wherever the app says (it scrolls to 0 or to the remembered place next).
    new MutationObserver(function () { y = Math.min(y, maxY()); paint(false); }).observe(view, { childList: true });
    ['scrollY', 'pageYOffset'].forEach(function (name) {
      try { Object.defineProperty(window, name, { configurable: true, get: yOf }); } catch (e) { /* ignore */ }
    });
    window.scrollTo = function (a, b) {
      if (a && typeof a === 'object') { if (a.top !== undefined) moveTo(a.top, a.behavior === 'smooth'); } else moveTo(b || 0, false);
    };
    window.scrollBy = function (a, b) {
      if (a && typeof a === 'object') moveTo(y + (a.top || 0), a.behavior === 'smooth'); else moveTo(y + (b || 0), false);
    };
    view.addEventListener('scroll', function () {
      if (view.scrollTop) view.scrollTop = 0;
      if (view.scrollLeft) view.scrollLeft = 0;
      window.dispatchEvent(new Event('scroll'));
    });
    // The wheel of the Magic Remote.
    view.addEventListener('wheel', function (e) { if (e.deltaY) moveTo(y + (e.deltaY > 0 ? 300 : -300), true); });

    // Rows: dx to the right.
    var moveRow = function (row, dx, smooth) {
      var last = row.lastElementChild;
      if (!last) return;
      var from = row.__x || 0;
      var max = Math.max(0, last.offsetLeft + last.offsetWidth + 78 - row.clientWidth);
      row.__x = Math.max(0, Math.min(from + dx, max));
      if (row.__x !== from) { place(row, -row.__x, 0, smooth); setTimeout(function () { view.dispatchEvent(new Event('scroll')); }, smooth ? GLIDE + 20 : 0); }
    };
    var scrollBox = EP.scrollBy;
    EP.scrollBy = function (a, b) {
      if (!this.matches(ROW)) return scrollBox.call(this, a, b);
      if (a && typeof a === 'object') moveRow(this, a.left || 0, a.behavior === 'smooth'); else moveRow(this, a || 0, false);
      return undefined;
    };

    // Focusing something out of sight makes the browser scroll to it by itself: the app decides that.
    var focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function () {
      focus.call(this);
      if (view.scrollTop) view.scrollTop = 0;
      if (view.scrollLeft) view.scrollLeft = 0;
    };

    // Shown in the page: the element's box, moved into the visible part of #view.
    EP.scrollIntoView = function (opt) {
      var r = this.getBoundingClientRect();
      var o = opt && typeof opt === 'object' ? opt : {};
      var smooth = o.behavior === 'smooth';
      var row = this.closest(ROW);
      if (row && row !== this) {
        var pad = 78;
        var w = window.innerWidth;
        if (o.inline === 'start' || r.left < pad) moveRow(row, r.left - pad, smooth);
        else if (r.right > w - pad) moveRow(row, r.right - w + pad, smooth);
      } else {
        var box = scrollParent(this);
        if (box && box !== view) {
          var b = box.getBoundingClientRect();
          if (r.left < b.left) box.scrollLeft -= b.left - r.left;
          else if (r.right > b.right) box.scrollLeft += r.right - b.right;
        }
      }
      var h = window.innerHeight;
      var block = o.block || (opt === false ? 'end' : 'start');
      var top = yOf();
      var target = block === 'center' ? top + r.top - (h - r.height) / 2
        : block === 'end' ? top + r.bottom - h
          : block === 'nearest' ? (r.top < 0 ? top + r.top : r.bottom > h ? top + r.bottom - h : top)
            : top + r.top;
      moveTo(target, smooth);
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
