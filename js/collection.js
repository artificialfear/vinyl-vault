/* Vinyl Vault — My Crate / My Shelf, the Vinyl | Movies switch, collection views (Grid sizes, Crate Flip, Flow, Timeline), Family.
 * All js/*.js files share one global scope (plain scripts, no build step). index.html loads them in order;
 * see HANDOFF.md "Code layout". Never innerHTML with data. */
'use strict';

/* ---------------- My Crate ---------------- */

/* ---------------- Media: vinyl or movies (1.12.0) ---------------- */

function isMovies() { return state.media === 'movie'; }
function mediaOf(r) { return r && r.media === 'movie' ? 'movie' : 'vinyl'; }
/** Pick the vinyl or movie wording for the current switch position. */
function L(vinyl, movie) { return isMovies() ? movie : vinyl; }
/** All records of the current media (everyone's). */
function mediaRecords() { return state.records.filter(function (r) { return mediaOf(r) === state.media; }); }
function myRecords() { return mediaRecords().filter(function (r) { return r.owner === state.me; }); }

function setMedia(m) {
  m = m === 'movie' ? 'movie' : 'vinyl';
  if (m === state.media) return;
  state.media = m;
  store.set('media', m);
  state.mine.shelf = ''; state.add.results = null; state.add.q = ''; state.viewPos = {};
  if (m === 'movie' && VINYL_ONLY_SORTS[state.mine.sort]) state.mine.sort = 'artist';
  if (m === 'movie' && VINYL_ONLY_SORTS[state.family.sort]) state.family.sort = 'artist';
  if (state.add.method === 'import') state.importState = null;
  document.documentElement.setAttribute('data-media', m);
  updateTabLabels();
  render();
  window.scrollTo(0, 0);
}

function updateTabLabels() {
  var labels = { mine: L('My Crate', 'My Shelf'), spin: L('Spin', 'Watch') };
  Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (b) {
    var v = b.getAttribute('data-view');
    if (labels[v]) b.textContent = labels[v];
  });
}

function offlineBanner() {
  return h('div', { class: 'offline-banner', role: 'status' }, '📴 No signal. Showing what’s saved on this device. ',
    h('button', { class: 'btn small', type: 'button', text: 'Check a barcode', onclick: function () { openCheck(); } }));
}

function mediaSwitch() {
  var counts = { vinyl: 0, movie: 0 };
  state.records.forEach(function (r) { if (r.owner === state.me) counts[mediaOf(r)]++; });
  return h('div', { class: 'media-switch', role: 'radiogroup', 'aria-label': 'Collection' },
    [['vinyl', '💿', 'Vinyl'], ['movie', '🎬', 'Movies']].map(function (o) {
      var on = state.media === o[0];
      return h('button', { type: 'button', role: 'radio', class: 'media-btn' + (on ? ' active' : ''), 'aria-checked': on ? 'true' : 'false',
        onclick: function () { setMedia(o[0]); } },
        h('span', { 'aria-hidden': 'true', text: o[1] }), ' ' + o[2], counts[o[0]] ? h('small', { text: String(counts[o[0]]) }) : null);
    }));
}

var VIEWS = [
  { id: 'grid', label: 'Grid', icon: '▦' },
  { id: 'crate', label: 'Crate', icon: '⧉' },
  { id: 'flow', label: 'Flow', icon: '⟛' },
  { id: 'timeline', label: 'Timeline', icon: '⋯' }
];

function filteredMine() {
  var M = state.mine;
  return sortRecords(myRecords().filter(function (r) { return matches(r, M.q) && (!M.shelf || r.shelf === M.shelf); }), M.sort);
}

function renderMine() {
  var mine = myRecords();
  var M = state.mine;
  var wrap = h('div');

  var value = 0;
  mine.forEach(function (r) { value += Number(r.estValue) || 0; });
  // One row only: record count + estimated value (Mat, 2026-11-29). Spins show on cards; price paid in each record's details.
  wrap.appendChild(h('div', { class: 'stats stats-2' },
    stat(counterEl(mine.length), mine.length === 1 ? T('countLabel').replace(/s(\b| )/, '$1') : T('countLabel'), 'stat-count'),
    valueStat(value)));

  if (!mine.length) {
    wrap.appendChild(h('div', { class: 'empty no-signal' }, h('b', { text: T('emptyTitle') }), T('emptyBody'),
      h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', text: L('+ Add a record', '+ Add a movie'), onclick: function () { setView('add'); } }))));
    return wrap;
  }

  var active = (M.q ? 1 : 0) + (M.shelf ? 1 : 0);
  wrap.appendChild(h('div', { class: 'toolbar compact' },
    viewSwitcher('mine'),
    h('button', { class: 'btn filter-btn', type: 'button', onclick: function () { openFilterSheet(); } },
      '⚲ Filter & sort', active ? h('span', { class: 'badge', text: String(active) }) : null),
    h('button', { class: 'btn more-btn', type: 'button', 'aria-label': 'More', onclick: openMore },
      h('span', { class: 'more-label', text: 'More…' }), h('span', { class: 'more-dots', 'aria-hidden': 'true', text: '⋯' }))));

  var chips = [];
  if (M.q) chips.push(filterChip('“' + M.q + '”', function () { M.q = ''; render(); }));
  if (M.shelf) chips.push(filterChip('Shelf: ' + M.shelf, function () { M.shelf = ''; render(); }));
  if (chips.length) wrap.appendChild(h('div', { class: 'chips filter-chips' }, chips, h('span', { class: 'small muted', text: 'Sorted by ' + sortLabel(M.sort).toLowerCase() })));

  var list = filteredMine();
  if (M.sort === 'rare' && !mine.some(function (r) { return Number(r.have); })) {
    wrap.appendChild(h('div', { class: 'notice' }, 'Rarity comes from Discogs (how many members own vs. want each pressing). Run ',
      h('b', { text: 'More… → Update all values' }), ' once to fetch it for your whole crate.'));
  }
  if (!list.length) { wrap.appendChild(h('div', { class: 'empty', text: L('No records match those filters.', 'No movies match those filters.') })); return wrap; }
  wrap.appendChild(renderCollection(list, M.view || 'grid', { key: 'mine', showOwner: false, sort: M.sort }));
  return wrap;
}

function filterChip(text, onRemove) {
  return h('button', { type: 'button', class: 'chip text-only filter-chip', 'aria-label': 'Remove filter ' + text, onclick: onRemove }, text, h('span', { 'aria-hidden': 'true', text: ' ✕' }));
}

function viewSwitcher(tabKey) {
  var S = state[tabKey];
  var seg = h('div', { class: 'view-switch', role: 'tablist', 'aria-label': 'Display style' });
  VIEWS.forEach(function (v) {
    seg.appendChild(h('button', {
      type: 'button', role: 'tab', class: 'view-btn' + ((S.view || 'grid') === v.id ? ' active' : ''), 'aria-selected': (S.view || 'grid') === v.id ? 'true' : 'false',
      title: v.label, onclick: function () { if (S.view !== v.id) { S.view = v.id; store.set('view.' + tabKey, v.id); render(); } }
    }, h('span', { class: 'vi', 'aria-hidden': 'true', text: v.icon }), h('span', { class: 'vl', text: v.label })));
  });
  return seg;
}

function openFilterSheet() {
  var M = state.mine;
  var mine = myRecords();
  var q = h('input', { type: 'search', placeholder: 'Search artist, title, label…', value: M.q, 'aria-label': 'Search my crate' });
  q.addEventListener('input', function () { M.q = q.value; render(); });
  var shelves = uniqueShelves(mine);
  var shelfSel = h('select', { 'aria-label': 'Shelf' }, h('option', { value: '', text: 'All shelves' }),
    shelves.map(function (s) { var o = h('option', { value: s, text: s }); if (s === M.shelf) o.selected = true; return o; }));
  shelfSel.addEventListener('change', function () { M.shelf = shelfSel.value; render(); });
  var sortSel = sortSelect(M.sort, function (v) { M.sort = v; store.set('sortMine', v); render(); });
  var count = h('div', { class: 'small muted' });
  function updateCount() { var n = filteredMine().length; count.textContent = n + ' of ' + mine.length + ' record' + (mine.length === 1 ? '' : 's') + ' showing'; }
  q.addEventListener('input', updateCount); shelfSel.addEventListener('change', updateCount);
  updateCount();
  showModal(h('div', { class: 'sheet' },
    h('div', { class: 'modal-head' }, h('h2', { text: 'Filter & sort' }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
    h('div', { class: 'form-grid' },
      h('div', { class: 'field span-all' }, h('label', { text: 'Search' }), q),
      shelves.length ? h('div', { class: 'field' }, h('label', { text: 'Shelf' }), shelfSel) : null,
      h('div', { class: 'field' }, h('label', { text: 'Sort' }), sortSel)),
    h('p', { class: 'small muted', text: 'Timeline always runs by year. Every other view follows this sort.' }),
    count,
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', text: 'Done', onclick: closeModal }),
      h('button', { class: 'btn ghost', type: 'button', text: 'Clear filters', onclick: function () { M.q = ''; M.shelf = ''; q.value = ''; shelfSel.value = ''; updateCount(); render(); } }))));
  setTimeout(function () { q.focus(); }, 60);
}

/* ---------------- Collection views ---------------- */

function renderCollection(list, view, opts) {
  if (view === 'crate') return crateFlipView(list, opts);
  if (view === 'flow') return coverflowView(list, opts);
  if (view === 'timeline') return timelineView(list, opts);
  return gridView(list, opts);
}

/* ---------------- Grid: four sizes, pinch to switch, A–Z jump rail (1.10.0) ---------------- */

var DENSITIES = [
  { id: 'big', label: 'Big', icon: '▢' },
  { id: 'small', label: 'Small', icon: '▦' },
  { id: 'list', label: 'List', icon: '☰' },
  { id: 'spines', label: 'Spines', icon: '┃┃' }
];
function densityIndex(id) { var i = DENSITIES.map(function (d) { return d.id; }).indexOf(id); return i < 0 ? 0 : i; }

/** Which jump group a record falls in for the current sort: first letter for Artist A–Z, decade for Year.
 *  Other sorts (recent, most played, value) have no useful groups, so the rail hides. */
function jumpKey(r, sort) {
  if (sort === 'year') { var y = recYear(r); return y ? "'" + String(Math.floor(y / 10) * 10).slice(2) : '?'; }
  var c = sortKeyArtist(mediaOf(r) === 'movie' ? r.title : r.artist).charAt(0).toUpperCase();
  return /[A-Z]/.test(c) ? c : '#';
}

/** Change size, keeping the record that's at the top of the screen in view. */
function setDensity(id) {
  if (id === store.get('density', 'big')) return;
  var anchor = null, top = 130;
  var items = document.querySelectorAll('#app [data-id]');
  for (var i = 0; i < items.length; i++) { var b = items[i].getBoundingClientRect(); if (b.bottom > top + 8) { anchor = items[i].getAttribute('data-id'); break; } }
  var atTop = window.scrollY < 40;
  store.set('density', id);
  render();
  if (anchor && !atTop) requestAnimationFrame(function () {
    var el = document.querySelector('#app [data-id="' + (window.CSS && CSS.escape ? CSS.escape(anchor) : anchor) + '"]');
    if (el) window.scrollTo(0, Math.max(0, window.scrollY + el.getBoundingClientRect().top - top));
  });
}

function gridView(list, opts) {
  var density = DENSITIES[densityIndex(store.get('density', 'big'))].id;
  var sort = opts.sort || 'artist';
  var showRail = (sort === 'artist' || sort === 'year') && list.length >= 12;

  var bar = h('div', { class: 'density', role: 'radiogroup', 'aria-label': 'Record size' });
  DENSITIES.forEach(function (d) {
    bar.appendChild(h('button', { type: 'button', role: 'radio', class: 'density-btn' + (d.id === density ? ' active' : ''), 'aria-checked': d.id === density ? 'true' : 'false',
      title: d.label, onclick: function () { setDensity(d.id); } },
      h('span', { class: 'di', 'aria-hidden': 'true', text: d.icon }), h('span', { class: 'dl', text: d.label })));
  });

  var body, groups = {}, order = [];
  function mark(el, r) {
    el.setAttribute('data-id', r.id);
    if (!showRail) return el;
    var k = jumpKey(r, sort);
    if (!groups[k]) { groups[k] = el; order.push(k); el.classList.add('jump-target'); }
    return el;
  }

  if (density === 'spines') {
    body = h('div', { class: 'shelf' });
    list.forEach(function (r) { body.appendChild(mark(spine(r, opts.showOwner), r)); });
  } else if (density === 'list') {
    body = h('div', { class: 'rec-list' });
    var last = null;
    list.forEach(function (r) {
      if (showRail) {
        var k = jumpKey(r, sort);
        if (k !== last) { body.appendChild(h('div', { class: 'list-head', text: k === '#' ? '#' : (sort === 'year' && k !== '?' ? k + 's' : k) })); last = k; }
      }
      body.appendChild(mark(listRow(r, opts.showOwner, sort), r));
    });
  } else {
    body = h('div', { class: 'grid' + (density === 'small' ? ' grid-small' : '') });
    list.forEach(function (r) { body.appendChild(mark(density === 'small' ? smallTile(r, opts.showOwner, sort) : card(r, opts.showOwner, sort), r)); });
  }

  var wrap = h('div', { class: 'grid-view density-' + density }, bar, body);
  attachPinch(wrap, density);
  if (showRail && order.length > 1) {
    // The rail starts where the records start, so it never covers the stats or toolbar above them.
    var railEl = jumpRail(groups, order, sort);
    wrap.appendChild(railEl);
    var place = function () {
      if (!wrap.isConnected) { window.removeEventListener('scroll', place); window.removeEventListener('resize', place); return; }
      if (railEl.firstChild.classList.contains('active')) return;   // hold still under the thumb while dragging
      var top = Math.max(136, Math.round(body.getBoundingClientRect().top));
      railEl.style.setProperty('--rail-top', top + 'px');
      railEl.firstChild.style.setProperty('--rail-top', top + 'px');
      railEl.classList.toggle('off', top > innerHeight - 160);
    };
    window.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place);
    requestAnimationFrame(place);
  }
  return wrap;
}

function smallTile(r, showOwner, sort) {
  var b = h('button', { type: 'button', class: 'tile', title: r.title + ' · ' + r.artist, 'aria-label': r.title + ' by ' + r.artist, onclick: function () { openDetail(r.id); } }, coverEl(r.coverUrl, 'sm'));
  var fig = sortFigure(r, sort);
  if (fig && sort === 'value') { fig.className = 'tile-fig'; b.appendChild(fig); }
  if (isRare(r)) b.appendChild(h('span', { class: 'tile-rare', 'aria-hidden': 'true', text: '💎' }));
  if (showOwner) b.appendChild(h('span', { class: 'wall-owner', style: 'background:' + cssColor(memberColor(r.owner)), text: initials(r.owner) }));
  return b;
}

function listRow(r, showOwner, sort) {
  var fig = sort === 'value' && r.estValue !== '' && r.estValue !== undefined ? money(r.estValue) : (sort === 'rare' && Number(r.have) ? Number(r.have).toLocaleString() + ' own' : '');
  var bits = [fig, isRare(r) ? '💎' : '', r.year, mediaOf(r) === 'movie' ? r.format : r.mediaGrade, !showOwner ? r.shelf : ''].filter(Boolean).join(' · ');
  return h('button', { type: 'button', class: 'list-row', onclick: function () { openDetail(r.id); } },
    h('span', { class: 'list-thumb' }, coverEl(r.coverUrl, 'xs')),
    h('span', { class: 'list-text' }, h('span', { class: 'list-t', text: r.title }), h('span', { class: 'list-a', text: r.artist })),
    h('span', { class: 'list-side' },
      showOwner ? h('span', { class: 'tag owner', style: 'background:' + cssColor(memberColor(r.owner)), text: r.owner }) : null,
      bits ? h('span', { class: 'small muted', text: bits }) : null));
}

/** A record spine: sideways title/artist, a colour and thickness that stay the same for each record. */
function spine(r, showOwner) {
  var hsh = 0, key = String(r.id || '') + r.title + r.artist;
  for (var i = 0; i < key.length; i++) hsh = (hsh * 31 + key.charCodeAt(i)) >>> 0;
  var hue = hsh % 360, w = 29 + (hsh >> 9) % 10, ht = 88 + (hsh >> 13) % 13;   // width px, height %
  var cls = 'spine';
  if (mediaOf(r) === 'movie') {
    // Movie cases: same height, thin; coloured like the real thing.
    var f = String(r.format || ''), e = String(r.variant || '');
    cls += /steelbook/i.test(e) ? ' spine-steel' : /4k|uhd/i.test(f) ? ' spine-4k' : /dvd/i.test(f) && !/blu/i.test(f) ? ' spine-dvd' : ' spine-bd';
    w = 24 + (hsh >> 9) % 4; ht = 96;
  }
  var sp = h('button', { type: 'button', class: cls, title: r.title + ' · ' + r.artist, 'aria-label': r.title + (r.artist ? ' by ' + r.artist : ''),
    style: '--hue:' + hue + ';--w:' + w + 'px;--h:' + ht + '%', onclick: function () { openDetail(r.id); } },
    h('span', { class: 'spine-text' }, h('span', { class: 'spine-t', text: r.title }), h('span', { class: 'spine-a', text: r.artist })));
  if (showOwner) sp.appendChild(h('span', { class: 'spine-owner', style: 'background:' + cssColor(memberColor(r.owner)), 'aria-hidden': 'true' }));
  return h('div', { class: 'spine-slot' }, sp);
}

/** Pinch in to fit more records, pinch out to make them bigger (two fingers, or a trackpad pinch). */
function attachPinch(el, density) {
  var pts = {}, base = 0, done = false;
  function dist() { var k = Object.keys(pts); if (k.length < 2) return 0; var a = pts[k[0]], b = pts[k[1]]; return Math.hypot(a.x - b.x, a.y - b.y); }
  function step(dir) {
    var i = clamp(densityIndex(density) + dir, 0, DENSITIES.length - 1);
    if (DENSITIES[i].id !== density) { done = true; setDensity(DENSITIES[i].id); }
  }
  el.addEventListener('pointerdown', function (e) { if (e.pointerType !== 'touch') return; pts[e.pointerId] = { x: e.clientX, y: e.clientY }; if (Object.keys(pts).length === 2) { base = dist(); done = false; } });
  el.addEventListener('pointermove', function (e) {
    if (!pts[e.pointerId]) return;
    pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (done || Object.keys(pts).length !== 2 || !base) return;
    var ratio = dist() / base;
    if (ratio < 0.72) step(1); else if (ratio > 1.38) step(-1);
  });
  function up(e) { delete pts[e.pointerId]; if (Object.keys(pts).length < 2) base = 0; }
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  var lastWheel = 0;
  el.addEventListener('wheel', function (e) {
    if (!e.ctrlKey) return;            // trackpad pinch arrives as ctrl+wheel
    e.preventDefault();
    var now = Date.now(); if (now - lastWheel < 450 || Math.abs(e.deltaY) < 3) return;
    lastWheel = now; step(e.deltaY > 0 ? 1 : -1);
  }, { passive: false });
}

/** The A–Z strip on the right edge: drag a thumb down it to jump. */
function jumpRail(groups, order, sort) {
  var labels = sort === 'year' ? order.slice() : ['#'].concat('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''));
  var bubble = h('div', { class: 'rail-bubble', 'aria-hidden': 'true' });
  var rail = h('div', { class: 'jump-rail' + (sort === 'year' ? ' years' : ''), role: 'navigation', 'aria-label': sort === 'year' ? 'Jump to decade' : 'Jump to letter' });
  var btns = labels.map(function (l) {
    var has = !!groups[l];
    var b = h('button', { type: 'button', class: 'rail-l' + (has ? '' : ' rail-none'), text: l, 'aria-label': has ? 'Jump to ' + l : l + ' (none)', tabindex: has ? '0' : '-1',
      onclick: function () { jump(l, false); } });
    rail.appendChild(b);
    return b;
  });
  var lastJump = null;
  function jump(l, dragging) {
    // Letters with no records jump to the next one that has some (or the last one).
    var i = labels.indexOf(l), target = null;
    for (var j = i; j < labels.length && !target; j++) if (groups[labels[j]]) target = labels[j];
    for (var j2 = i; j2 >= 0 && !target; j2--) if (groups[labels[j2]]) target = labels[j2];
    if (!target) return;
    bubble.textContent = l;
    if (target === lastJump && dragging) return;
    lastJump = target;
    // Measure from the record itself (a sticky letter header reports where it's stuck, not where it sits).
    var el = groups[target], prev = el.previousElementSibling;
    var headH = prev && prev.classList.contains('list-head') ? prev.offsetHeight : 0;
    window.scrollTo({ top: Math.max(0, window.scrollY + el.getBoundingClientRect().top - 130 - headH), behavior: dragging || reducedMotion() ? 'auto' : 'smooth' });
    if (navigator.vibrate && dragging) try { navigator.vibrate(4); } catch (e) { /* ignore */ }
  }
  function labelAt(y) {
    for (var i = 0; i < btns.length; i++) { var b = btns[i].getBoundingClientRect(); if (y <= b.bottom) return labels[i]; }
    return labels[labels.length - 1];
  }
  var active = false;
  rail.addEventListener('pointerdown', function (e) {
    active = true; lastJump = null; rail.classList.add('active');
    try { rail.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    jump(labelAt(e.clientY), true); e.preventDefault();
  });
  rail.addEventListener('pointermove', function (e) { if (active) jump(labelAt(e.clientY), true); });
  function end() { active = false; rail.classList.remove('active'); window.dispatchEvent(new Event('scroll')); }
  rail.addEventListener('pointerup', end); rail.addEventListener('pointercancel', end);
  rail.addEventListener('click', function (e) { e.preventDefault(); }, true);   // pointer handling already jumped
  rail.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.classList.contains('rail-l')) jump(e.target.textContent, false); });
  return h('div', { class: 'rail-wrap' }, rail, bubble);
}

function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

/** Remember which record a carousel view was on, so re-renders (closing a record, syncing) don't jump back to the start. */
function startIndex(key, list) {
  var id = (state.viewPos || {})[key];
  var i = id ? list.findIndex(function (r) { return r.id === id; }) : -1;
  return i < 0 ? 0 : i;
}
function savePos(key, r) { state.viewPos = state.viewPos || {}; state.viewPos[key] = r && r.id; }

/** Shared input handling for the carousel views: wheel, swipe/drag, arrow keys.
 *  opts.swipeDownIsNext: Crate Flip pulls the front record down toward you to reveal the next one. */
function attachNav(el, go, axis, opts) {
  opts = opts || {};
  var lastWheel = 0;
  el.addEventListener('wheel', function (e) {
    var d = axis === 'x' ? (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) : e.deltaY;
    if (Math.abs(d) < 4) return;
    e.preventDefault();
    var now = Date.now();
    if (now - lastWheel < 110) return;
    lastWheel = now;
    go(d > 0 ? 1 : -1, true);
  }, { passive: false });
  var sx = null, sy = null, swiped = false, swipeT = null;
  if (!opts.noSwipe) el.addEventListener('pointerdown', function (e) { sx = e.clientX; sy = e.clientY; swiped = false; clearTimeout(swipeT); });
  el.addEventListener('pointercancel', function () { sx = null; });
  el.addEventListener('pointerup', function (e) {
    if (sx === null) return;
    var dx = e.clientX - sx, dy = e.clientY - sy;
    sx = null;
    var d = axis === 'x' ? dx : (Math.abs(dy) > Math.abs(dx) ? dy : dx);
    if (Math.abs(d) > 30) {
      swiped = true;
      // Only swallow the click that belongs to this swipe; never a later, real tap.
      swipeT = setTimeout(function () { swiped = false; }, 400);
      var steps = axis === 'x' ? Math.max(1, Math.round(Math.abs(d) / 70)) : 1;
      var forward = opts.swipeDownIsNext ? d > 0 : d < 0;
      go((forward ? 1 : -1) * steps, true);
    }
  });
  el.addEventListener('click', function (e) { if (swiped) { e.stopPropagation(); e.preventDefault(); swiped = false; } }, true);
  el.tabIndex = 0;
  el.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); go(1, true); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); go(-1, true); }
    else if (e.key === 'Home') { e.preventDefault(); go(-1e6, true); }
    else if (e.key === 'End') { e.preventDefault(); go(1e6, true); }
    else if ((e.key === 'Enter' || e.key === ' ') && opts.onEnter) { e.preventDefault(); opts.onEnter(); }
  });
}

function navBar(list, getIdx, go, info) {
  var slider = h('input', { type: 'range', min: '0', max: String(Math.max(0, list.length - 1)), value: String(getIdx()), 'aria-label': 'Jump through the collection', class: 'nav-slider' });
  slider.addEventListener('input', function () { go(parseInt(slider.value, 10) - getIdx(), false); });
  var bar = h('div', { class: 'nav-bar' },
    h('button', { class: 'btn nav-arrow', type: 'button', 'aria-label': 'Previous record', text: '◀', onclick: function () { go(-1, true); } }),
    slider,
    h('button', { class: 'btn nav-arrow', type: 'button', 'aria-label': 'Next record', text: '▶', onclick: function () { go(1, true); } }));
  bar.update = function () { slider.value = String(getIdx()); };
  return bar;
}

function infoBlock() {
  var title = h('div', { class: 'vi-title' }), artist = h('div', { class: 'vi-artist' }), meta = h('div', { class: 'vi-meta small muted' });
  var el = h('div', { class: 'view-info', 'aria-live': 'polite' }, title, artist, meta);
  el.set = function (r, i, n, showOwner) {
    title.textContent = r.title; artist.textContent = r.artist;
    meta.textContent = [(i + 1) + ' / ' + n, showOwner ? r.owner : '', r.year, r.mediaGrade].filter(Boolean).join(' · ');
  };
  return el;
}

/* Crate Flip: a 3D bin you flip through, front record facing you. */
function crateFlipView(list, opts) {
  var key = opts.key + ':crate';
  var idx = clamp(startIndex(key, list), 0, list.length - 1);
  var stage = h('div', { class: 'flip-stage', 'aria-hidden': 'true' });
  // The grab strip sits over the records only, so swiping beside the crate scrolls the page.
  var grab = h('div', { class: 'flip-grab', role: 'button', 'aria-label': 'Crate. Swipe down or use the arrow keys to flip; tap or press Enter to open the front record.' });
  var bin = h('div', { class: 'flip-bin' },
    stage, h('div', { class: 'flip-front-lip', 'aria-hidden': 'true' }), grab);
  var info = infoBlock();
  var nodes = {};
  // Sleeves are pictures only. A tap anywhere on the crate opens whatever is in front *now*:
  // hit-testing individual sleeves mid-animation sent quick taps to empty space or the record
  // falling away (needing a second tap, or flipping back = the "flash").
  function sleeve(i) { return h('div', { class: 'flip-sleeve' }, coverEl(list[i].coverUrl)); }
  function openFront() { openDetail(list[idx].id); }
  grab.addEventListener('click', openFront);
  function layout() {
    var lo = idx - 3, hi = idx + 9;
    Object.keys(nodes).forEach(function (k) { var i = +k; if (i < lo || i > hi) { nodes[k].remove(); delete nodes[k]; } });
    for (var i = Math.max(0, lo); i <= Math.min(list.length - 1, hi); i++) {
      if (!nodes[i]) { nodes[i] = sleeve(i); stage.appendChild(nodes[i]); }
      var d = i - idx, el = nodes[i], t, o = 1, z = 100 - Math.abs(d);
      if (d === 0) t = 'translate3d(0,0,0) rotateX(-6deg)';
      else if (d > 0) { t = 'translate3d(0,' + (-d * 7) + '%,' + (-d * 34) + 'px) rotateX(-' + (6 + d * 1.5) + 'deg)'; o = d > 7 ? 0 : 1; }
      else { t = 'translate3d(0,' + (34 + -d * 10) + '%,' + (60 - d * 20) + 'px) rotateX(-72deg)'; o = d < -1 ? 0 : .9; z = 120 + d; }
      el.style.transform = t; el.style.opacity = o; el.style.zIndex = z;
      el.style.filter = d > 0 ? 'brightness(' + Math.max(.35, 1 - d * .11) + ')' : '';
      el.classList.toggle('front', d === 0);
    }
    info.set(list[idx], idx, list.length, opts.showOwner);
    nav.update();
    savePos(key, list[idx]);
  }
  function go(step) {
    var n = clamp(idx + step, 0, list.length - 1);
    if (n === idx) return;
    idx = n; layout();
  }
  var nav = navBar(list, function () { return idx; }, go);
  attachNav(grab, go, 'y', { swipeDownIsNext: true, onEnter: openFront });
  var wrap = h('div', { class: 'view view-crate' }, bin, info, nav,
    h('p', { class: 'view-hint small muted', text: L('Swipe down on the records to flip to the next one. Tap to open. Swipe beside the crate to scroll.', 'Swipe down on the cases to flip to the next one. Tap to open. Swipe beside them to scroll.') }));
  layout();
  return wrap;
}

/* Coverflow: one cover faces you, the rest angle away with reflections.
 * Covers follow your finger while you drag, then glide to the nearest record (a fast flick carries further). */
function coverflowView(list, opts) {
  var key = opts.key + ':flow';
  var idx = clamp(startIndex(key, list), 0, list.length - 1);
  var pos = idx;            // fractional position while dragging
  var S = 220;
  var stage = h('div', { class: 'flow-stage', 'aria-label': 'Coverflow. Swipe or use the arrow keys.' });
  var info = infoBlock();
  var nodes = {};
  var dragged = false;
  function item(i) {
    var r = list[i];
    var el = h('button', { type: 'button', class: 'flow-item', 'aria-label': r.title + ' by ' + r.artist }, coverEl(r.coverUrl));
    el.addEventListener('click', function () { if (dragged) return; if (i === idx) openDetail(r.id); else go(i - idx); });
    return el;
  }
  // Smooth curve: the centre cover turns away and slides aside as it moves off-centre.
  function place(el, d) {
    var a = Math.abs(d), sgn = d < 0 ? -1 : 1, x, z, rot;
    if (a <= 1) { x = sgn * a * S * 0.58; z = 60 - a * 90; rot = -sgn * 58 * a; }
    else { x = sgn * (S * 0.58 + (a - 1) * S * 0.26); z = -a * 30; rot = -sgn * 58; }
    el.style.transform = 'translate3d(calc(-50% + ' + x.toFixed(1) + 'px),0,' + z.toFixed(1) + 'px) rotateY(' + rot.toFixed(1) + 'deg)';
    el.style.zIndex = String(100 - Math.round(a * 2));
    el.style.opacity = a > 6.5 ? '0' : '1';
    el.classList.toggle('near', a < 2.5);
  }
  function layout() {
    var w = stage.clientWidth || 360;
    S = Math.min(260, Math.max(150, w * 0.42)) * (isMovies() ? 0.72 : 1);   // posters are 2:3, so narrower
    stage.style.setProperty('--S', S + 'px');
    var c = Math.round(pos), lo = c - 7, hi = c + 7;
    Object.keys(nodes).forEach(function (k) { var i = +k; if (i < lo || i > hi) { nodes[k].remove(); delete nodes[k]; } });
    for (var i = Math.max(0, lo); i <= Math.min(list.length - 1, hi); i++) {
      if (!nodes[i]) { nodes[i] = item(i); stage.appendChild(nodes[i]); }
      place(nodes[i], i - pos);
      nodes[i].classList.toggle('front', i === idx);
      nodes[i].tabIndex = i === idx ? 0 : -1;
    }
  }
  function settle() {
    pos = idx;
    layout();
    info.set(list[idx], idx, list.length, opts.showOwner);
    nav.update();
    savePos(key, list[idx]);
  }
  function go(step) {
    var n = clamp(idx + step, 0, list.length - 1);
    if (n === idx) return;
    idx = n; settle();
  }

  // ---- finger-following drag ----
  var px = null, py = null, startPos = 0, moving = false, samples = [], pid = null;
  stage.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    px = e.clientX; py = e.clientY; startPos = pos; moving = false; dragged = false; samples = [[e.timeStamp, e.clientX]]; pid = e.pointerId;
  });
  stage.addEventListener('pointermove', function (e) {
    if (px === null || e.pointerId !== pid) return;
    var dx = e.clientX - px, dy = e.clientY - py;
    if (!moving) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) { if (Math.abs(dy) > 12) px = null; return; }
      moving = true; dragged = true;
      stage.classList.add('dragging');
      try { stage.setPointerCapture(pid); } catch (err) { /* ignore */ }
    }
    // One cover per ~third of a cover width; rubber-band past the ends.
    var p = startPos - dx / (S * 0.36), max = list.length - 1;
    if (p < 0) p = p / 3; else if (p > max) p = max + (p - max) / 3;
    pos = p;
    samples.push([e.timeStamp, e.clientX]); if (samples.length > 6) samples.shift();
    layout();
    var near = clamp(Math.round(pos), 0, max);
    if (near !== idx) { idx = near; info.set(list[idx], idx, list.length, opts.showOwner); }
  });
  function release(e) {
    if (px === null) return;
    px = null;
    if (!moving) return;
    moving = false;
    stage.classList.remove('dragging');
    // Speed over the last 100ms only: a finger that stopped before lifting shouldn't fling.
    samples.push([e.timeStamp, e.clientX]);
    var recent = samples.filter(function (sm) { return sm[0] >= e.timeStamp - 100; });
    var a = recent[0], b = recent[recent.length - 1], dt = Math.max(16, b[0] - a[0]);
    var v = e.type === 'pointercancel' || recent.length < 2 ? 0 : (b[1] - a[1]) / dt;   // px per ms
    var fling = Math.abs(v) > 0.3 ? clamp(-v * 220 / (S * 0.36), -12, 12) : 0; // a quick flick carries a few covers further
    idx = clamp(Math.round(pos + fling), 0, list.length - 1);
    settle();
    setTimeout(function () { dragged = false; }, 50);
  }
  stage.addEventListener('dragstart', function (e) { e.preventDefault(); });  // a native image drag would cancel the swipe
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);

  var nav = navBar(list, function () { return idx; }, go);
  attachNav(stage, go, 'x', { noSwipe: true });
  var wrap = h('div', { class: 'view view-flow' }, stage, info, nav);
  requestAnimationFrame(settle);
  state.relayout = settle;
  settle();
  return wrap;
}

/* Timeline: by decade and year, with a bar chart to jump around. */
function recYear(r) { var y = parseInt(String(r.year || '').slice(0, 4), 10); return y >= 1900 && y <= 2100 ? y : null; }

function timelineView(list, opts) {
  var byDecade = {}, undated = [];
  list.forEach(function (r) {
    var y = recYear(r);
    if (!y) { undated.push(r); return; }
    var d = Math.floor(y / 10) * 10;
    (byDecade[d] = byDecade[d] || {});
    (byDecade[d][y] = byDecade[d][y] || []).push(r);
  });
  var decades = Object.keys(byDecade).map(Number).sort(function (a, b) { return a - b; });
  var counts = decades.map(function (d) { return Object.keys(byDecade[d]).reduce(function (n, y) { return n + byDecade[d][y].length; }, 0); });
  var max = Math.max.apply(null, counts.concat([1]));
  var sections = {};
  var chart = h('div', { class: 'tl-chart', role: 'list', 'aria-label': 'Records per decade' });
  decades.forEach(function (d, i) {
    chart.appendChild(h('button', { type: 'button', class: 'tl-bar', role: 'listitem', 'aria-label': d + 's: ' + counts[i] + ' records', onclick: function () { sections[d].scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }); } },
      h('span', { class: 'tl-bar-n', text: String(counts[i]) }),
      h('span', { class: 'tl-bar-fill', style: 'height:' + Math.max(6, Math.round(counts[i] / max * 100)) + '%' }),
      h('span', { class: 'tl-bar-label', text: "'" + String(d).slice(2) + 's' })));
  });
  var body = h('div', { class: 'tl-body' });
  function row(label, recs) {
    var covers = h('div', { class: 'tl-covers' });
    recs.forEach(function (r) {
      var b = h('button', { type: 'button', class: 'tl-cover', title: r.title + ' · ' + r.artist, 'aria-label': r.title + ' by ' + r.artist }, coverEl(r.coverUrl, 'sm'));
      if (opts.showOwner) b.appendChild(h('span', { class: 'wall-owner', style: 'background:' + cssColor(memberColor(r.owner)), text: initials(r.owner) }));
      b.addEventListener('click', function () { openDetail(r.id); });
      covers.appendChild(b);
    });
    return h('div', { class: 'tl-row' }, h('div', { class: 'tl-year', text: label }), covers);
  }
  decades.forEach(function (d, i) {
    var sec = h('section', { class: 'tl-decade' },
      h('h3', { class: 'tl-decade-head' }, h('span', { text: d + 's' }), h('small', { class: 'muted', text: counts[i] + ' record' + (counts[i] === 1 ? '' : 's') })));
    Object.keys(byDecade[d]).map(Number).sort(function (a, b) { return a - b; }).forEach(function (y) {
      sec.appendChild(row(String(y), byDecade[d][y].sort(function (a, b) { return sortKeyArtist(a.artist).localeCompare(sortKeyArtist(b.artist)); })));
    });
    sections[d] = sec;
    body.appendChild(sec);
  });
  if (undated.length) body.appendChild(h('section', { class: 'tl-decade' }, h('h3', { class: 'tl-decade-head' }, h('span', { text: 'Year unknown' }), h('small', { class: 'muted', text: String(undated.length) })), row('?', undated)));
  var summary = decades.length ? 'Spanning ' + decades[0] + 's to ' + decades[decades.length - 1] + 's' + (counts.length ? ' · most from the ' + decades[counts.indexOf(max)] + 's' : '') : 'No release years yet. Add years to see your timeline.';
  return h('div', { class: 'view view-timeline' }, h('p', { class: 'small muted tl-summary', text: summary }), decades.length ? chart : null, body);
}

/** The est. value box doubles as the way into Value over time. */
function valueStat(value) {
  var b = h('button', { type: 'button', class: 'stat stat-value stat-btn', 'aria-label': 'Estimated value ' + moneyShort(value) + '. Show value over time', onclick: openValueHistory },
    h('b', { text: moneyShort(value) }), h('span', { text: 'est. value' }), h('i', { class: 'stat-chev', 'aria-hidden': 'true', text: '📈' }));
  return b;
}

function stat(big, label, cls) {
  return h('div', { class: 'stat' + (cls ? ' ' + cls : '') }, big instanceof Node ? big : h('b', { text: String(big) }), h('span', { text: label }));
}

function uniqueShelves(list) {
  var seen = {};
  list.forEach(function (r) { if (r.shelf) seen[r.shelf] = true; });
  return Object.keys(seen).sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); });
}

/**
 * Pick a lighter copy of a cover for where it's shown (1.13.0). TMDB posters and our Drive photos take a size in
 * the URL; Discogs URLs are signed, so they stay as they are (~600px).
 *   xs: list/timeline/review thumbs   sm: Small tiles, previews   md: cards, Crate, Flow (default)   full: details + zoom
 */
var IMG_SIZES = { xs: ['w154', 'w200'], sm: ['w342', 'w400'], md: ['w500', 'w600'] };
function imgUrl(url, size) {
  var u = safeUrl(url);
  var z = IMG_SIZES[size || 'md'];
  if (!u || !z) return u;
  if (/^https:\/\/image\.tmdb\.org\/t\/p\/(w\d+|original)\//.test(u)) return u.replace(/\/t\/p\/(w\d+|original)\//, '/t/p/' + z[0] + '/');
  if (/^https:\/\/drive\.google\.com\/thumbnail\?/.test(u)) return /[?&]sz=w\d+/.test(u) ? u.replace(/([?&]sz=)w\d+/, '$1' + z[1]) : u + '&sz=' + z[1];
  return u;
}

function coverEl(url, size) {
  var u = imgUrl(url, size);
  var c = h('div', { class: 'cover' });
  if (u) {
    var img = h('img', { src: u, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.setAttribute('data-full', safeUrl(url));
    img.addEventListener('error', function () { clear(c); c.appendChild(h('div', { class: 'placeholder' })); });
    c.appendChild(img);
  } else {
    c.appendChild(h('div', { class: 'placeholder' }));
  }
  return c;
}

/** Short coloured badges for a movie's disc format and edition: 4K, BD, DVD, 3D, Steelbook, Sealed. */
function formatBadges(r) {
  var out = [], f = String(r.format || ''), e = String(r.variant || '');
  if (/4k|uhd/i.test(f)) out.push(h('span', { class: 'tag fmt fmt-4k', text: '4K' }));
  if (/3d/i.test(f)) out.push(h('span', { class: 'tag fmt fmt-3d', text: '3D' }));
  else if (/blu/i.test(f) && !/4k|uhd/i.test(f)) out.push(h('span', { class: 'tag fmt fmt-bd', text: 'Blu-ray' }));
  if (/dvd/i.test(f) && !out.length) out.push(h('span', { class: 'tag fmt fmt-dvd', text: 'DVD' }));
  if (/steelbook/i.test(e)) out.push(h('span', { class: 'tag fmt fmt-steel', text: 'Steelbook' }));
  if (r.sealed === 'yes') out.push(h('span', { class: 'tag fmt fmt-sealed', text: 'Sealed' }));
  return out;
}

/** The figure a card leads with when sorted by value or rarity. */
function sortFigure(r, sort) {
  if (sort === 'value' && r.estValue !== '' && r.estValue !== null && r.estValue !== undefined) return h('span', { class: 'tag tag-value', text: money(r.estValue) });
  if (sort === 'rare' && Number(r.have)) return h('span', { class: 'tag tag-value', text: Number(r.have).toLocaleString() + ' own · ' + (Number(r.want) || 0).toLocaleString() + ' want' });
  return null;
}
function rareBadge(r) { return isRare(r) ? h('span', { class: 'tag tag-rare', title: 'Few Discogs members own this pressing', text: '💎 Rare' }) : null; }

function card(r, showOwner, sort) {
  var tags = [];
  var fig = sortFigure(r, sort);
  if (fig) tags.push(fig);
  if (isRare(r)) tags.push(rareBadge(r));
  if (showOwner) tags.push(h('span', { class: 'tag owner', style: 'background:' + cssColor(memberColor(r.owner)), text: r.owner }));
  var movie = mediaOf(r) === 'movie';
  if (movie) formatBadges(r).forEach(function (b) { tags.push(b); });
  if (r.year) tags.push(h('span', { class: 'tag', text: r.year }));
  if (r.mediaGrade && !movie) tags.push(h('span', { class: 'tag', text: r.mediaGrade }));
  if (!showOwner && r.shelf) tags.push(h('span', { class: 'tag shelf', text: r.shelf }));
  if (!showOwner && Number(r.spins)) tags.push(h('span', { class: 'tag', text: r.spins + (movie ? ' watch' : ' spin') + (Number(r.spins) === 1 ? '' : (movie ? 'es' : 's')) }));
  var cover = coverEl(r.coverUrl);
  if (movie && /steelbook/i.test(r.variant || '')) cover.classList.add('is-steel');
  // Price sticker: only shown by themes that style it (VHS Rental, Crate Digger).
  if (r.pricePaid !== '' && r.pricePaid !== null && r.pricePaid !== undefined) cover.appendChild(h('span', { class: 'price-sticker', 'aria-hidden': 'true', text: moneyShort(r.pricePaid) }));
  return h('button', { type: 'button', class: 'card', onclick: function () { openDetail(r.id); } },
    cover,
    h('div', { class: 'meta' },
      h('div', { class: 't', text: r.title }),
      h('div', { class: 'a', text: r.artist }),
      tags.length ? h('div', { class: 'tags' }, tags) : null));
}

/* ---------------- Family ---------------- */

function renderFamily() {
  var wrap = h('div');
  var chips = h('div', { class: 'chips' });
  var grid = h('div');

  function drawChips() {
    clear(chips);
    chips.appendChild(h('button', {
      type: 'button', class: 'chip text-only' + (state.family.member ? '' : ' active'),
      onclick: function () { state.family.member = ''; drawChips(); drawGrid(); }
    }, 'Everyone ', h('small', { text: String(mediaRecords().length) })));
    state.members.forEach(function (m) {
      var n = mediaRecords().filter(function (r) { return r.owner === m.name; }).length;
      chips.appendChild(h('button', {
        type: 'button', class: 'chip' + (state.family.member === m.name ? ' active' : ''),
        onclick: function () { state.family.member = m.name; drawChips(); drawGrid(); }
      }, dot(m.name), m.name, h('small', { text: String(n) })));
    });
  }

  function drawGrid() {
    clear(grid);
    var all = mediaRecords();
    var list = all.filter(function (r) {
      return (!state.family.member || r.owner === state.family.member) && matches(r, state.family.q);
    });
    if (!all.length) { grid.appendChild(h('div', { class: 'empty no-signal' }, h('b', { text: T('familyEmptyTitle') }), L('Once anyone adds a record, it shows up here.', 'Once anyone adds a movie, it shows up here.'))); return; }
    if (!list.length) {
      grid.appendChild(h('div', { class: 'empty' }, h('b', { text: 'Nobody has that one' }),
        state.family.q ? 'No one in the family owns ' + L('a record', 'a movie') + ' matching “' + state.family.q + '”.' : L('This crate is empty.', 'This shelf is empty.')));
      return;
    }
    grid.appendChild(renderCollection(sortRecords(list, state.family.sort), state.family.view || 'grid', { key: 'family:' + (state.family.member || 'all'), showOwner: !state.family.member, sort: state.family.sort }));
  }

  wrap.appendChild(h('div', { class: 'toolbar' },
    searchBox(state.family.q, L('Who has it? Search every crate', 'Who has it? Search every shelf'), function (v) { state.family.q = v; drawGrid(); }),
    sortSelect(state.family.sort, function (v) { state.family.sort = v; drawGrid(); })));
  wrap.appendChild(h('div', { class: 'toolbar compact' }, viewSwitcher('family')));
  wrap.appendChild(chips);
  wrap.appendChild(grid);
  drawChips();
  drawGrid();
  return wrap;
}
