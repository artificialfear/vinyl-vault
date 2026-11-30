/* Vinyl Vault — Record details modal and the full-screen cover viewer.
 * All js/*.js files share one global scope (plain scripts, no build step). index.html loads them in order;
 * see HANDOFF.md "Code layout". Never innerHTML with data. */
'use strict';

/* ---------------- Modal: detail ---------------- */

function showModal(content) {
  if (state.stopScanner && !content.querySelector('video')) state.stopScanner();
  clear(modalBody);
  modalBody.appendChild(content);
  if (!modal.open) { if (modal.showModal) modal.showModal(); else modal.setAttribute('open', ''); }
  var t = document.getElementById('toast');
  if (t.parentNode !== modal) modal.appendChild(t);
}
function closeModal() {
  state.openId = null;
  modal.classList.remove('wax-modal');
  if (state.stopScanner) state.stopScanner();
  var t = document.getElementById('toast');
  if (t.parentNode === modal) document.body.appendChild(t);
  if (modal.open) { if (modal.close) modal.close(); else modal.removeAttribute('open'); } }
modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
// Esc closes the dialog natively; make sure the camera stops and the toast comes back out.
modal.addEventListener('close', function () {
  modal.classList.remove('wax-modal');
  if (state.stopScanner) state.stopScanner();
  state.openId = null;
  var t = document.getElementById('toast');
  if (t.parentNode === modal) document.body.appendChild(t);
});

function findRec(id) { return state.records.filter(function (r) { return r.id === id; })[0]; }

/* ---------------- Full-screen cover (1.11.0) ---------------- */

/** The cover in a record's details: tap it to see it full screen. */
function zoomableCover(r) {
  var c = coverEl(r.coverUrl, 'full');
  var img = c.querySelector('img');
  if (!img) return c;
  c.classList.add('zoomable');
  c.setAttribute('role', 'button'); c.setAttribute('tabindex', '0');
  c.setAttribute('aria-label', 'View the cover of ' + r.title + ' full screen');
  c.appendChild(h('span', { class: 'zoom-badge', 'aria-hidden': 'true', text: '⤢' }));
  function open() { if (img.isConnected && img.naturalWidth) openZoom(img.src, r.title + ' by ' + r.artist); }
  c.addEventListener('click', open);
  c.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  return c;
}

/** Full-screen viewer: pinch / double-tap / wheel to zoom, drag to pan, swipe down or tap outside to close. */
function openZoom(src, label) {
  var img = h('img', { class: 'zoom-img', src: src, alt: 'Cover of ' + label, referrerpolicy: 'no-referrer', draggable: 'false' });
  var stage = h('div', { class: 'zoom-stage' }, img);
  var touchy = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
  var hint = h('div', { class: 'zoom-hint', text: touchy ? 'Pinch or double-tap to zoom · swipe down to close' : 'Scroll or double-click to zoom · drag to look around · Esc to close' });
  var closeBtn = h('button', { class: 'zoom-close', type: 'button', 'aria-label': 'Close full-screen cover', text: '✕' });
  var dlg = h('dialog', { class: 'zoom-view', 'aria-label': 'Cover of ' + label }, stage, closeBtn, hint);
  document.body.appendChild(dlg);

  var S = 1, X = 0, Y = 0, MAX = 5;          // scale and pan (px) around the image's centre
  var drop = 0;                                // swipe-down distance while closing
  function bounds() { var w = img.offsetWidth, ht = img.offsetHeight; return { x: Math.max(0, (w * S - stage.clientWidth) / 2), y: Math.max(0, (ht * S - stage.clientHeight) / 2) }; }
  function clampPan() { var b = bounds(); X = clamp(X, -b.x, b.x); Y = clamp(Y, -b.y, b.y); }
  function apply(animate) {
    img.classList.toggle('animate', !!animate);
    img.style.transform = 'translate3d(' + X.toFixed(1) + 'px,' + (Y + drop).toFixed(1) + 'px,0) scale(' + S.toFixed(3) + ')';
    dlg.style.setProperty('--fade', String(Math.max(0.15, 1 - Math.abs(drop) / 400)));
    dlg.classList.toggle('zoomed', S > 1.01);
  }
  // Zoom to scale s keeping the screen point (px, py) still.
  function zoomAt(s, px, py, animate) {
    s = clamp(s, 1, MAX);
    var r = stage.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    X = (px - cx) - (s / S) * (px - cx - X); Y = (py - cy) - (s / S) * (py - cy - Y);
    S = s;
    if (S <= 1) { X = 0; Y = 0; }
    clampPan(); apply(animate);
  }
  function close() {
    if (!dlg.open) return;
    dlg.classList.add('closing');
    setTimeout(function () { try { dlg.close(); } catch (e) { /* ignore */ } dlg.remove(); }, reducedMotion() ? 0 : 180);
  }
  closeBtn.addEventListener('click', close);
  dlg.addEventListener('cancel', function (e) { e.preventDefault(); close(); });   // Escape closes only this, not the record

  var pts = {}, startDist = 0, startS = 1, startMid = null, last = null, moved = false, lastTap = 0, downAt = null;
  function list() { return Object.keys(pts).map(function (k) { return pts[k]; }); }
  stage.addEventListener('pointerdown', function (e) {
    pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    var p = list();
    if (p.length === 1) { last = { x: e.clientX, y: e.clientY }; moved = false; downAt = { x: e.clientX, y: e.clientY, t: e.timeStamp }; }
    if (p.length === 2) { startDist = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); startS = S; startMid = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 }; moved = true; drop = 0; }
  });
  stage.addEventListener('pointermove', function (e) {
    if (!pts[e.pointerId]) return;
    pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    var p = list();
    if (p.length === 2 && startDist) {
      var mid = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
      zoomAt(startS * Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) / startDist, mid.x, mid.y, false);
      X += mid.x - startMid.x; Y += mid.y - startMid.y; startMid = mid; clampPan(); apply(false);
      return;
    }
    if (p.length !== 1 || !last) return;
    var dx = e.clientX - last.x, dy = e.clientY - last.y;
    if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 8) moved = true;
    last = { x: e.clientX, y: e.clientY };
    if (S > 1.01) { X += dx; Y += dy; clampPan(); apply(false); }
    else if (moved) { drop += dy; apply(false); }                     // not zoomed: drag to dismiss
  });
  function up(e) {
    if (!pts[e.pointerId]) return;
    delete pts[e.pointerId];
    var p = list();
    if (p.length === 1) { last = { x: p[0].x, y: p[0].y }; startDist = 0; return; }
    if (p.length) return;
    startDist = 0; last = null;
    if (S < 1.02 && S !== 1) zoomAt(1, 0, 0, true);
    if (Math.abs(drop) > 110 && e.type !== 'pointercancel') { close(); return; }
    if (drop) { drop = 0; apply(true); }
    if (moved || !downAt || e.timeStamp - downAt.t > 350) return;
    // A tap: double-tap toggles zoom; a single tap outside the picture closes.
    if (e.timeStamp - lastTap < 300) { lastTap = 0; zoomAt(S > 1.01 ? 1 : 2.5, e.clientX, e.clientY, true); return; }
    lastTap = e.timeStamp;
    var onImg = e.target === img;
    if (!onImg && S <= 1.01) setTimeout(function () { if (lastTap && dlg.open) close(); }, 300);
  }
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', function (e) {
    e.preventDefault();
    zoomAt(S * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX, e.clientY, false);
  }, { passive: false });
  stage.addEventListener('dblclick', function (e) { e.preventDefault(); });
  window.addEventListener('resize', function onR() { if (!dlg.isConnected) { window.removeEventListener('resize', onR); return; } clampPan(); apply(false); });

  dlg.showModal();
  closeBtn.focus({ preventScroll: true });
  apply(false);
  setTimeout(function () { hint.classList.add('gone'); }, 2600);
  if (window.__vvTest) window.__vvZoom = { get: function () { return { S: S, X: X, Y: Y }; } };
}

function openDetail(id) {
  var r = findRec(id);
  if (!r) return;
  var mine = r.owner === state.me;
  state.openId = id;
  var kv = h('dl', { class: 'kv' });
  function row(k, v) { if (v === '' || v === null || v === undefined) return; kv.appendChild(h('dt', { text: k })); kv.appendChild(h('dd', { text: String(v) })); }
  var movie = mediaOf(r) === 'movie';
  if (!mine) row('Owner', r.owner);
  row('Year', r.year);
  if (movie) {
    row(/,/.test(r.artist) && /season/.test(r.runtime) ? 'Created by' : 'Director', r.artist);
    row('Format', r.format);
    row('Edition', r.variant);
    row('Sealed', r.sealed === 'yes' ? 'Yes, still sealed' : '');
    row('Studio', r.label);
    row('Region', r.country);
    row('Runtime', r.runtime);
    row('Genres', r.genres);
    row('Disc', r.mediaGrade);
    row('Case', r.sleeveGrade);
    row('Barcode', r.barcode);
  } else {
    row('Label', [r.label, r.catno].filter(Boolean).join(' · '));
    row('Country', r.country);
    row('Format', r.format);
    row('Variant', r.variant);
    row('Media', r.mediaGrade ? GRADE_LABELS[r.mediaGrade] || r.mediaGrade : '');
    row('Sleeve', r.sleeveGrade ? GRADE_LABELS[r.sleeveGrade] || r.sleeveGrade : '');
  }
  row('Shelf', r.shelf);
  row('Paid', money(r.pricePaid));
  row('Est. value', r.estValue !== '' ? money(r.estValue) + (r.valueUpdated ? ' (as of ' + niceDate(r.valueUpdated) + ')' : '') : '');
  if (Number(r.have) && mediaOf(r) === 'vinyl') row('Rarity', (isRare(r) ? '💎 Rare: ' : '') + Number(r.have).toLocaleString() + ' Discogs members own this pressing, ' + (Number(r.want) || 0).toLocaleString() + ' want it');
  row(movie ? 'Watched' : 'Spins', Number(r.spins) ? r.spins + (movie ? (Number(r.spins) === 1 ? ' time' : ' times') : '') + (r.lastPlayed ? ' · last ' + niceDate(r.lastPlayed) : '') : (movie ? 'Not yet' : '0'));
  row('Added', niceDate(r.addedAt));
  row('Notes', r.notes);

  var others = ownersOf(r, r.id).filter(function (n) { return n !== 'you' || !mine; });
  var tracks = parseTracks(r.tracklist);

  var actions = h('div', { class: 'actions' });
  if (mine) {
    var spinBtn = h('button', { class: 'btn primary spin-btn', type: 'button', text: T('spin') });
    spinBtn.addEventListener('click', function () {
      spinBtn.disabled = true;
      playRecord(r).catch(function () { spinBtn.disabled = false; });
    });
    actions.appendChild(spinBtn);
    actions.appendChild(h('button', { class: 'btn', type: 'button', text: 'Edit', onclick: function () { openForm(r.id, r); } }));
    if (movie && !r.tmdbId && state.tmdb) actions.appendChild(h('button', { class: 'btn', type: 'button', text: '🎬 Find on TMDB', onclick: function () { findOnTmdb(r); } }));
    if (!r.coverUrl) actions.appendChild(h('button', { class: 'btn', type: 'button', text: movie ? '📷 Add a photo' : '📷 Add cover photo', onclick: function () { openForm(r.id, r, { pickPhoto: true }); } }));
    if (r.discogsId && state.discogs && !movie) {
      var valBtn = h('button', { class: 'btn', type: 'button', text: 'Refresh value' });
      valBtn.addEventListener('click', function () {
        valBtn.disabled = true; valBtn.textContent = 'Checking Discogs…';
        api('refreshValue', { owner: state.me, id: r.id }).then(function (out) {
          upsertLocal(out.record);
          toast(out.noListings ? 'No copies for sale on Discogs right now. Value unchanged.' : 'Value updated: ' + money(out.record.estValue));
          openDetail(r.id); render();
        }).catch(function (err) { toast(err.message, true); valBtn.disabled = false; valBtn.textContent = 'Refresh value'; });
      });
      actions.appendChild(valBtn);
    }
    var delBtn = h('button', { class: 'btn danger ghost', type: 'button', text: 'Delete' });
    delBtn.addEventListener('click', function () {
      if (delBtn.getAttribute('data-armed') !== '1') { delBtn.setAttribute('data-armed', '1'); delBtn.textContent = 'Tap again to delete'; return; }
      delBtn.disabled = true;
      api('delete', { owner: state.me, id: r.id }).then(function () {
        removeLocal(r.id); closeModal(); render();
        // 1.7.0 backend keeps deletions for 30 days, so Undo (and More… → Recently deleted) can bring it back.
        toast((movie ? 'Movie' : 'Record') + ' deleted', false, { label: 'Undo', fn: function () { restoreRecord(r.id); } });
      }).catch(function (err) { toast(err.message, true); delBtn.disabled = false; });
    });
    actions.appendChild(delBtn);
  }
  var tm = movie && String(r.tmdbId || '').match(/^(movie|tv):(\d+)$/);
  if (tm) actions.appendChild(h('a', { class: 'btn ghost', href: 'https://www.themoviedb.org/' + tm[1] + '/' + tm[2], target: '_blank', rel: 'noopener', text: 'View on TMDB ↗' }));
  if (r.discogsId && !movie) {
    actions.appendChild(h('a', { class: 'btn ghost', href: 'https://www.discogs.com/release/' + encodeURIComponent(r.discogsId), target: '_blank', rel: 'noopener', text: 'View on Discogs ↗' }));
  }

  showModal(h('div', null,
    h('div', { class: 'modal-head' },
      h('div', null, h('h2', { text: r.title }), h('div', { class: 'sub', text: r.artist })),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
    h('div', { class: 'detail' + (movie ? ' detail-movie' : '') },
      zoomableCover(r),
      h('div', null, kv,
        others.length ? h('div', { class: 'notice small', text: 'Also in the family: ' + others.join(', ') }) : null)),
    tracks.length ? h('ol', { class: 'tracklist' }, tracks.map(function (t) {
      return h('li', null, h('span', { class: 'pos', text: t.position }), h('span', { text: t.title }), h('span', { class: 'dur', text: t.duration }));
    })) : null,
    actions));
}

function undoSpin(id) {
  api('unspin', { owner: state.me, id: id }).then(function (out) {
    upsertLocal(out.record);
    var ur = findRec(id);
    toast(ur && mediaOf(ur) === 'movie' ? 'Watch undone' : 'Spin undone');
    if (state.openId === id && modal.open) openDetail(id);
    render();
  }).catch(function (err) { toast(err.message, true); });
}

function parseTracks(s) {
  if (!s) return [];
  try { var a = JSON.parse(s); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}

/* Link a movie that has no TMDB match yet: search, pick, and fill the poster/director/runtime/genres (blanks only). */
function findOnTmdb(r) {
  var q = h('input', { type: 'search', value: r.title + (r.year ? ' ' + r.year : ''), 'aria-label': 'Movie title' });
  var list = h('div', { class: 'results' });
  function search() {
    clear(list); list.appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), 'Searching TMDB…'));
    api('tmdbSearch', { q: q.value }).then(function (out) {
      clear(list);
      if (!out.results.length) { list.appendChild(h('div', { class: 'empty', text: 'No matches. Try fewer words.' })); return; }
      out.results.forEach(function (c) {
        var cov = coverEl(c.poster); cov.classList.add('poster');
        list.appendChild(h('button', { type: 'button', class: 'result result-movie', onclick: function () { link(c); } }, cov,
          h('div', null, h('div', { class: 'r-title', text: c.title + (c.kind === 'tv' ? ' (TV)' : '') }), h('div', { class: 'r-sub', text: c.year || '' }),
            c.overview ? h('div', { class: 'r-sub r-overview', text: c.overview }) : null)));
      });
      list.appendChild(h('p', { class: 'tmdb-credit small muted', text: 'Movie details and posters from TMDB. This app uses the TMDB API but is not endorsed or certified by TMDB.' }));
    }).catch(function (err) { clear(list); list.appendChild(h('div', { class: 'empty', text: err.message })); });
  }
  function link(c) {
    clear(list); list.appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), 'Linking…'));
    api('tmdbDetails', { tmdbId: c.tmdbId }).then(function (out) {
      var m = out.movie, patch = { tmdbId: m.tmdbId };
      ['coverUrl', 'artist', 'runtime', 'genres', 'label', 'year'].forEach(function (k) { if (!r[k] && m[k]) patch[k] = m[k]; });
      return api('update', { owner: state.me, id: r.id, record: patch });
    }).then(function (out) {
      upsertLocal(out.record); toast('Linked to TMDB'); openDetail(r.id); render();
    }).catch(function (err) { toast(err.message, true); search(); });
  }
  showModal(h('div', null,
    h('div', { class: 'modal-head' }, h('div', null, h('h2', { text: 'Find on TMDB' }), h('div', { class: 'sub', text: 'Pick the right movie to add its poster and details.' })),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: function () { openDetail(r.id); } })),
    h('form', { class: 'row', onsubmit: function (e) { e.preventDefault(); search(); } }, h('div', { class: 'grow' }, q), h('button', { class: 'btn primary', type: 'submit', text: 'Search' })),
    list));
  search();
}
