/* Vinyl Vault — Themes and Now Playing / Now Showing.
 * All js/*.js files share one global scope (plain scripts, no build step). index.html loads them in order;
 * see HANDOFF.md "Code layout". Never innerHTML with data. */
'use strict';

/* ---------------- Themes ---------------- */

var COPY = {
  spin: '▶ Spin it', undo: 'Undo', loading: 'Loading the crates…', emptyTitle: 'Your crate is empty',
  emptyBody: 'Tap “+ Add” to search, scan a barcode, or import a whole list.', nowPlaying: 'Now playing', done: 'Done',
  familyEmptyTitle: 'No records yet', addTitle: 'Add records', countLabel: 'records'
};

var THEMES = {
  dark: { name: 'Classic Dark', desc: 'The original: warm and simple.', color: '#16130f', swatch: ['#16130f', '#211d18', '#e4572e', '#f3ece0'], np: 'turntable', copy: {} },
  light: { name: 'Classic Light', desc: 'The original, on cream paper.', color: '#f6f1e7', swatch: ['#f6f1e7', '#fffaf2', '#c8431f', '#221d17'], np: 'turntable', copy: {} },
  vhs: {
    name: 'VHS Rental', desc: 'Late-night video store. Scanlines, static, Be Kind Rewind.', color: '#120B2E',
    swatch: ['#120B2E', '#FF2E88', '#00E5FF', '#FF8A00'], counter: 4, rec: true, np: 'vhs',
    copy: { spin: '▶ PLAY', undo: '◀◀ REWIND (UNDO)', loading: 'TRACKING…', emptyTitle: 'NO SIGNAL', emptyBody: 'Nothing on the shelves yet. Hit “+ Add” to stock the store.',
      nowPlaying: 'PLAY ▶', done: 'STOP ■', familyEmptyTitle: 'NO SIGNAL', addTitle: 'New arrivals', countLabel: 'tapes on the shelf' }
  },
  hifi: {
    name: '70s Hi-Fi', desc: 'Brushed aluminum receiver with amber displays and VU meters.', color: '#2a1a10',
    swatch: ['#2a1a10', '#d6d8da', '#ffb000', '#1a1a1a'], counter: 4, np: 'hifi',
    copy: { spin: '▶ PLAY', undo: '◀◀ UNDO', loading: 'Warming up the tubes…', emptyTitle: 'NO INPUT', emptyBody: 'The receiver is on but nothing is connected. Tap “+ Add” to patch in a record.',
      nowPlaying: 'NOW PLAYING', done: '■ STOP', familyEmptyTitle: 'NO INPUT', addTitle: 'Input select', countLabel: 'records' }
  },
  crate: {
    name: 'Crate Digger', desc: 'Dusty record store: kraft paper, marker dividers, price stickers.', color: '#c8a979',
    swatch: ['#c8a979', '#e9d9b9', '#c0392b', '#2b1d10'], np: 'turntable',
    copy: { spin: 'Drop the needle', undo: 'Lift the needle (undo)', loading: 'Digging through the crates…', emptyTitle: 'Empty crate',
      emptyBody: 'Nothing to dig through yet. Tap “+ Add” to fill it up.', nowPlaying: 'On the turntable', done: 'Done', familyEmptyTitle: 'Empty crates', addTitle: 'New finds', countLabel: 'records in the crate' }
  },
  mixtape: {
    name: 'Mixtape', desc: 'Handwritten J-cards, masking tape and spinning cassette reels.', color: '#f3efe6',
    swatch: ['#f3efe6', '#fffdf7', '#2f5bea', '#d7263d'], counter: 4, rec: true, np: 'cassette',
    copy: { spin: '▶ Press play', undo: '⏏ Eject (undo)', loading: 'Rewinding the tape…', emptyTitle: 'Blank tape',
      emptyBody: 'Side A is empty. Tap “+ Add” to start recording.', nowPlaying: 'Side A', done: '■ Stop', familyEmptyTitle: 'Blank tapes', addTitle: 'Record a track', countLabel: 'tracks on the tape' }
  },
  synthwave: {
    name: 'Synthwave', desc: 'Neon grid sunset, chrome and glow.', color: '#0d0221',
    swatch: ['#0d0221', '#ff2a6d', '#05d9e8', '#f9c80e'], np: 'synth',
    copy: { spin: '▶ PLAY', undo: 'Undo', loading: 'Booting up…', emptyTitle: 'Grid offline', emptyBody: 'No signal on the grid. Tap “+ Add” to light it up.',
      nowPlaying: 'Now playing', done: 'Done', familyEmptyTitle: 'Grid offline', addTitle: 'Add records', countLabel: 'records' }
  }
};
var DEFAULT_THEME = 'synthwave'; // Mat, 2026-11-29: default for everyone who hasn't picked a theme
var THEME_ORDER = ['synthwave', 'vhs', 'hifi', 'crate', 'mixtape', 'dark', 'light'];

function themeId() { var t = document.documentElement.getAttribute('data-theme'); return THEMES[t] ? t : DEFAULT_THEME; }
function theme() { return THEMES[themeId()]; }
// Movie wording: always used for these keys; theme wording is kept for the rest unless it's vinyl-only.
var MOVIE_COPY = {
  spin: '▶ Watch it', undo: 'Undo', nowPlaying: 'Now showing', emptyTitle: 'Your shelf is empty',
  emptyBody: 'Tap “+ Add” to search a title, scan a barcode, or import from blu-ray.com.', familyEmptyTitle: 'No movies yet',
  addTitle: 'Add movies', countLabel: 'movies', loading: 'Loading the shelves…'
};
var MOVIE_ALWAYS = { emptyTitle: 1, emptyBody: 1, familyEmptyTitle: 1, addTitle: 1, countLabel: 1 };
function T(key) {
  var c = theme().copy, v = c[key] !== undefined ? c[key] : COPY[key];
  // Themes that keep the default wording get the movie wording; theme-specific wording (VHS "PLAY ▶") stays unless it's vinyl-only.
  if (state.media === 'movie' && MOVIE_COPY[key] !== undefined && (MOVIE_ALWAYS[key] || v === COPY[key] || /needle|spin|turntable|side a|press play|crate|record/i.test(v))) return MOVIE_COPY[key];
  return v;
}
function reducedMotion() { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }

function applyTheme(t) {
  if (!THEMES[t]) t = DEFAULT_THEME;
  document.documentElement.setAttribute('data-theme', t);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEMES[t].color);
}

function setTheme(t) {
  store.set('theme', t);
  applyTheme(t);
  render();
}

function openThemePicker() {
  var grid = h('div', { class: 'theme-grid' });
  function draw() {
    clear(grid);
    THEME_ORDER.forEach(function (id) {
      var th = THEMES[id];
      var btn = h('button', { type: 'button', class: 'theme-card' + (id === themeId() ? ' selected' : ''), 'aria-pressed': id === themeId() ? 'true' : 'false',
        onclick: function () { setTheme(id); draw(); } },
        h('div', { class: 'theme-preview', 'data-preview': id },
          h('span', { class: 'tp-title', text: th.name }),
          h('span', { class: 'tp-chips' }, th.swatch.map(function (c) { return h('i', { style: 'background:' + cssColor(c) }); }))),
        h('div', { class: 'theme-info' }, h('b', { text: th.name + (id === DEFAULT_THEME ? ' (default)' : '') }), h('span', { class: 'small muted', text: th.desc })));
      grid.appendChild(btn);
    });
  }
  draw();
  showModal(h('div', null,
    h('div', { class: 'modal-head' },
      h('div', null, h('h2', { text: 'Pick a theme' }), h('div', { class: 'sub small', text: 'Just for this device. Everyone in the family can pick their own.' })),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
    grid,
    reducedMotion() ? h('p', { class: 'small muted', text: 'Your device asks for reduced motion, so moving and flickering effects are turned off.' }) : null));
}

/** The big number in My Crate: rolls up when it grows; zero-padded like a tape counter in some themes. */
function counterEl(n) {
  var pad = theme().counter || 0;
  function fmt(v) { var s = String(Math.round(v)); while (s.length < pad) s = '0' + s; return s; }
  var el = h('b', { class: 'counter', text: fmt(n) });
  var last = store.get('lastCount', null);
  store.set('lastCount', n);
  if (last !== null && n > last && !reducedMotion()) {
    el.textContent = fmt(last);
    var t0 = null, dur = Math.min(1400, 350 + (n - last) * 60);
    var step = function (ts) {
      if (!t0) t0 = ts;
      var p = Math.min(1, (ts - t0) / dur);
      el.textContent = fmt(last + (n - last) * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step); else el.classList.add('counter-done');
    };
    setTimeout(function () { requestAnimationFrame(step); }, 150);
  }
  return el;
}

/* ---------------- Now Playing ---------------- */

var npDialog = document.getElementById('nowPlaying');
var npTimer = null;

function pad2(n) { return (n < 10 ? '0' : '') + n; }

function coverStyle(url) {
  var u = imgUrl(url, 'sm');
  return u ? 'background-image:url("' + u.replace(/["\\\n\r]/g, encodeURIComponent) + '")' : '';
}

function buildStage(kind, r) {
  var st = coverStyle(r.coverUrl);
  if (kind === 'vhs') {
    var now = new Date();
    var mon = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][now.getMonth()];
    var hr = now.getHours() % 12 || 12;
    return h('div', { class: 'np-stage np-vhs' },
      h('div', { class: 'np-vhs-cover', style: st }),
      h('div', { class: 'np-osd np-osd-tl', text: 'PLAY ▶' }),
      h('div', { class: 'np-osd np-osd-tr', text: 'CH 03' }),
      h('div', { class: 'np-osd np-osd-bl' }, h('span', { class: 'np-time' })),
      h('div', { class: 'np-osd np-osd-br', text: mon + '.' + pad2(now.getDate()) + ' ' + now.getFullYear() + ' ' + hr + ':' + pad2(now.getMinutes()) + (now.getHours() < 12 ? 'AM' : 'PM') }),
      h('div', { class: 'np-track-band' }));
  }
  if (kind === 'hifi') {
    var vu = function (cls) {
      var m = h('div', { class: 'np-vu ' + cls });
      // Static decorative meter face (no user data in this markup).
      m.innerHTML = '<svg viewBox="0 0 120 70" aria-hidden="true"><path d="M12 62 A52 52 0 0 1 108 62" fill="none" stroke="#3a2a10" stroke-width="2"/>' +
        '<path d="M84 22 A52 52 0 0 1 108 62" fill="none" stroke="#c0392b" stroke-width="5"/>' +
        '<g stroke="#3a2a10" stroke-width="1.5"><line x1="12" y1="62" x2="18" y2="58"/><line x1="25" y1="34" x2="30" y2="38"/><line x1="47" y1="17" x2="49" y2="23"/><line x1="73" y1="17" x2="71" y2="23"/><line x1="95" y1="34" x2="90" y2="38"/></g>' +
        '<text x="60" y="44" text-anchor="middle" font-size="9" font-family="sans-serif" fill="#3a2a10">VU</text></svg>' +
        '<div class="np-needle"></div>';
      return m;
    };
    return h('div', { class: 'np-stage np-hifi' },
      h('div', { class: 'np-hifi-meters' }, vu('l'), vu('r')),
      h('div', { class: 'np-hifi-display' },
        h('div', { class: 'np-hifi-cover', style: st }),
        h('div', { class: 'np-hifi-lcd' },
          h('div', { class: 'np-marquee' }, h('span', { text: (r.artist + ' - ' + r.title).toUpperCase() })),
          h('div', { class: 'np-time' }))));
  }
  if (kind === 'cassette') {
    return h('div', { class: 'np-stage np-cassette' },
      h('div', { class: 'np-tape' },
        h('div', { class: 'np-tape-label' }, h('span', { class: 'np-side', text: 'A' }), h('span', { class: 'np-tape-title', text: r.title })),
        h('div', { class: 'np-tape-window' }, h('div', { class: 'np-reel' }), h('div', { class: 'np-tape-mid' }), h('div', { class: 'np-reel' })),
        h('div', { class: 'np-tape-bottom' })),
      h('div', { class: 'np-time' }));
  }
  if (kind === 'synth') {
    return h('div', { class: 'np-stage np-synth' },
      h('div', { class: 'np-synth-sun' }, h('div', { class: 'np-disc' }, h('div', { class: 'np-label', style: st }))),
      h('div', { class: 'np-synth-grid' }),
      h('div', { class: 'np-time' }));
  }
  if (kind === 'cinema') {
    return h('div', { class: 'np-stage np-cinema' },
      h('div', { class: 'np-curtain l' }), h('div', { class: 'np-curtain r' }),
      h('div', { class: 'np-screen' }, h('div', { class: 'np-poster', style: st })),
      h('div', { class: 'np-beam' }),
      h('div', { class: 'np-seats' }),
      h('div', { class: 'np-time' }));
  }
  return h('div', { class: 'np-stage np-turntable' },
    h('div', { class: 'np-plinth' },
      h('div', { class: 'np-platter' }, h('div', { class: 'np-disc' }, h('div', { class: 'np-label', style: st }))),
      h('div', { class: 'np-arm' })),
    h('div', { class: 'np-time' }));
}

function openNowPlaying(r) {
  if (!npDialog) return;
  clearInterval(npTimer);
  clear(npDialog);
  var started = Date.now();
  var movie = mediaOf(r) === 'movie';
  var stage = buildStage(movie ? (theme().np === 'vhs' ? 'vhs' : 'cinema') : theme().np, r);
  var undoBtn = h('button', { class: 'btn', type: 'button', text: T('undo') });
  undoBtn.addEventListener('click', function () { closeNowPlaying(); undoSpin(r.id); });
  var box = h('div', { class: 'np-box' },
    h('div', { class: 'np-kicker', text: T('nowPlaying') }),
    stage,
    h('div', { class: 'np-info' }, h('div', { class: 'np-title', text: r.title }), h('div', { class: 'np-artist', text: r.artist })),
    h('div', { class: 'np-meta small', text: movie ? 'Watch #' + r.spins + [r.format, r.runtime].filter(Boolean).map(function (x) { return ' · ' + x; }).join('')
      : 'Spin #' + r.spins + (r.mediaGrade ? ' · ' + r.mediaGrade : '') }),
    h('div', { class: 'actions np-actions' },
      h('button', { class: 'btn primary', type: 'button', text: T('done'), onclick: closeNowPlaying }), undoBtn));
  npDialog.appendChild(box);
  function tick() {
    var s = Math.floor((Date.now() - started) / 1000);
    var txt = (themeId() === 'vhs' ? 'SP ' : '') + Math.floor(s / 3600) + ':' + pad2(Math.floor(s / 60) % 60) + ':' + pad2(s % 60);
    Array.prototype.forEach.call(npDialog.querySelectorAll('.np-time'), function (el) { el.textContent = txt; });
  }
  tick();
  npTimer = setInterval(tick, 1000);
  if (npDialog.showModal) npDialog.showModal(); else npDialog.setAttribute('open', '');
}

function closeNowPlaying() {
  clearInterval(npTimer);
  if (npDialog && npDialog.open) { if (npDialog.close) npDialog.close(); else npDialog.removeAttribute('open'); }
}
if (npDialog) {
  npDialog.addEventListener('close', function () { clearInterval(npTimer); });
  npDialog.addEventListener('click', function (e) { if (e.target === npDialog) closeNowPlaying(); });
}
