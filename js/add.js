/* Vinyl Vault — Add tab: search, barcode scanner, imports, bulk updates, More menu.
 * All js/*.js files share one global scope (plain scripts, no build step). index.html loads them in order;
 * see HANDOFF.md "Code layout". Never innerHTML with data. */
'use strict';

/* ---------------- Add ---------------- */

var ADD_METHODS = [
  { id: 'search', label: 'Search' },
  { id: 'scan', label: 'Scan' },
  { id: 'catno', label: 'Catalog #' },
  { id: 'import', label: 'Import' }
];

var MOVIE_ADD_METHODS = [
  { id: 'search', label: 'Search' },
  { id: 'scan', label: 'Scan' },
  { id: 'import', label: 'Import' }
];
function quickKey() { return isMovies() ? 'quickDefaultsMovie' : 'quickDefaults'; }
function quickDefaults() { return store.get(quickKey(), { shelf: '', mediaGrade: '', sleeveGrade: '', format: '' }); }
/** Can this media look things up online? Vinyl needs Discogs; movies need TMDB for search (scanning works without it). */
function lookupsOn() { return isMovies() ? true : state.discogs; }

function renderAdd() {
  var A = state.add;
  var methods = isMovies() ? MOVIE_ADD_METHODS : ADD_METHODS;
  if (!methods.some(function (m) { return m.id === A.method; })) A.method = 'search';
  if (!lookupsOn() && A.method !== 'import') A.method = 'import';
  var wrap = h('div', { class: 'add-wrap' });
  wrap.appendChild(h('div', { class: 'add-head' },
    h('h2', null, T('addTitle'), theme().rec ? h('span', { class: 'rec-badge', 'aria-hidden': 'true', text: '● REC' }) : null),
    h('label', { class: 'switch', title: 'Tap a result to add it instantly with your default shelf and grades' },
      (function () {
        var cb = h('input', { type: 'checkbox', 'aria-label': 'Quick-add mode' });
        cb.checked = !!A.quick;
        cb.addEventListener('change', function () { A.quick = cb.checked; store.set('quickAdd', A.quick); render(); });
        return cb;
      })(),
      h('span', { class: 'switch-track' }), h('span', { text: 'Quick-add' }))));

  wrap.appendChild(h('button', { class: 'check-cta', type: 'button', onclick: function () { openCheck(); } },
    h('span', { class: 'check-cta-icon', 'aria-hidden': 'true', text: '🔍' }),
    h('span', null, h('b', { text: 'In a store? Do we own it?' }), h('span', { class: 'small muted', text: ' Scan a barcode to check the family’s ' + L('crates', 'shelves') + ', even with no signal.' }))));

  if (A.quick) wrap.appendChild(renderQuickDefaults());

  if (lookupsOn()) {
    var seg = h('div', { class: 'seg', role: 'tablist' });
    methods.forEach(function (m) {
      seg.appendChild(h('button', {
        type: 'button', role: 'tab', class: 'seg-btn' + (A.method === m.id ? ' active' : ''), 'aria-selected': A.method === m.id ? 'true' : 'false',
        text: m.label, onclick: function () { if (A.method !== m.id) { A.method = m.id; store.set('addMethod', m.id); A.results = null; A.message = ''; A.upc = null; render(); } }
      }));
    });
    wrap.appendChild(seg);
  } else {
    wrap.appendChild(h('div', { class: 'notice', text: 'Discogs lookups aren’t turned on, so search and scanning are off. You can still import a list or enter records by hand.' }));
  }

  if (isMovies() && !state.tmdb && A.method === 'search') {
    wrap.appendChild(h('div', { class: 'notice', text: 'Movie search isn’t turned on yet (it needs a free TMDB key in the backend). You can still scan a barcode, import from blu-ray.com, or enter movies by hand.' }));
  } else if (isMovies() && A.method === 'search') wrap.appendChild(searchForm('q', 'Movie or TV show title', 'Search The Movie Database, then add your format and edition.'));
  else if (A.method === 'search') wrap.appendChild(searchForm('q', 'Artist, album, or both', 'Search Discogs and pick your exact pressing.'));
  else if (A.method === 'catno') wrap.appendChild(searchForm('catno', 'e.g. SHVL 804', 'Use the catalog number printed on the spine or the center label. It’s the best way to find older records with no barcode.'));
  else if (A.method === 'scan') wrap.appendChild(renderScanPanel());
  else wrap.appendChild(renderImport());

  if (A.method !== 'import') {
    wrap.appendChild(h('div', { style: 'margin-top:10px' },
      h('button', { class: 'btn ghost small', type: 'button', text: 'Can’t find it? Enter manually', onclick: function () {
        var base = A.quick ? quickDefaults() : {};
        if (isMovies()) { base = Object.assign({ media: 'movie' }, base); if (A.upc) Object.assign(base, upcFields(A.upc)); }
        openForm(null, base);
      } })));
    wrap.appendChild(renderResults());
  }

  if (A.autoScan && A.method === 'scan') { A.autoScan = false; setTimeout(openScanner, 150); }
  return wrap;
}

function renderQuickDefaults() {
  var d = quickDefaults();
  function save() { store.set(quickKey(), d); }
  var shelf = h('input', { list: 'quickShelfList', placeholder: 'Default shelf (optional)', 'aria-label': 'Default shelf', value: d.shelf || '' });
  shelf.addEventListener('input', function () { d.shelf = shelf.value.trim(); save(); });
  function gradeSel(key, label) {
    var sel = h('select', { 'aria-label': label });
    (isMovies() ? MOVIE_GRADES : GRADES).forEach(function (g) {
      var o = h('option', { value: g, text: g ? label + ': ' + g : label + ': —' });
      if ((d[key] || '') === g) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', function () { d[key] = sel.value; save(); });
    return sel;
  }
  return h('div', { class: 'quick-bar' },
    h('div', { class: 'small muted', text: 'Quick-add is on: tapping a result adds it right away with these defaults. A unique barcode match is added automatically.' }),
    h('div', { class: 'quick-fields' }, shelf,
      isMovies() ? (function () {
        var fs = h('select', { 'aria-label': 'Default format' });
        [''].concat(MOVIE_FORMATS).forEach(function (x) { var o = h('option', { value: x, text: 'Format: ' + (x || '—') }); if ((d.format || '') === x) o.selected = true; fs.appendChild(o); });
        fs.addEventListener('change', function () { d.format = fs.value; save(); });
        return fs;
      })() : null,
      gradeSel('mediaGrade', isMovies() ? 'Disc' : 'Media'), gradeSel('sleeveGrade', isMovies() ? 'Case' : 'Sleeve')),
    h('datalist', { id: 'quickShelfList' }, uniqueShelves(myRecords()).map(function (s) { return h('option', { value: s }); })));
}

function searchForm(mode, placeholder, hint) {
  var A = state.add;
  var input = h('input', { type: 'search', placeholder: placeholder, value: A.lastMode === mode ? A.q : '', 'aria-label': placeholder, autocapitalize: mode === 'catno' ? 'characters' : 'off' });
  var btn = h('button', { class: 'btn primary', type: 'submit', text: 'Search', disabled: A.searching });
  setTimeout(function () { if (!A.results && document.activeElement === document.body) input.focus(); }, 50);
  return h('div', null,
    h('p', { class: 'muted small', style: 'margin:4px 0 10px', text: hint }),
    h('form', { class: 'row', onsubmit: function (e) { e.preventDefault(); runSearch(mode, input.value.trim()); } },
      h('div', { class: 'grow' }, input), btn));
}

function renderScanPanel() {
  var digits = h('input', { inputmode: 'numeric', placeholder: 'Or type the barcode #', 'aria-label': 'Barcode number' });
  return h('div', null,
    h('p', { class: 'muted small', style: 'margin:4px 0 10px', text: L('Point your camera at the barcode on the back cover. Most records from the early ’80s on have one; older ones usually don’t, so use Catalog # for those.',
      'Point your camera at the barcode on the back of the case. It looks up the product (about 100 scans a day on the free service), picks up the format and edition, and matches the movie.') }),
    h('button', { class: 'btn primary block scan-btn', type: 'button', onclick: openScanner }, h('span', { 'aria-hidden': 'true', text: '▥ ' }), 'Open camera'),
    h('form', { class: 'row', style: 'margin-top:10px', onsubmit: function (e) { e.preventDefault(); runSearch('barcode', digits.value); } },
      h('div', { class: 'grow' }, digits), h('button', { class: 'btn', type: 'submit', text: 'Look up' })));
}

function runSearch(mode, q) {
  var A = state.add;
  if (!q || A.searching) return;
  // A barcode that found no movie is kept for a follow-up title search, so the disc's UPC/format/edition aren't lost.
  var keep = isMovies() && mode !== 'barcode' && A.upc ? A.upc : null;
  A.q = q; A.lastMode = mode; A.searching = true; A.message = ''; A.results = null; A.upc = keep;
  render();
  if (isMovies()) return runMovieSearch(mode, q);
  api('discogsSearch', { q: q, mode: mode }).then(function (out) {
    A.results = out.results;
    if (!out.results.length) {
      A.message = mode === 'barcode' ? 'No vinyl release on Discogs has barcode ' + q.replace(/\D/g, '') + '. Try Catalog # or Search instead.'
        : mode === 'catno' ? 'No vinyl release with catalog # “' + q + '”. Try it without spaces or dashes, or use Search.'
        : 'No vinyl releases found. Try fewer words, or enter it manually.';
    }
  }).catch(function (err) { A.message = err.message; }).then(function () {
    A.searching = false;
    render();
    if (A.quick && mode === 'barcode' && A.results && A.results.length === 1) quickAdd(A.results[0]);
  });
}

/* Movies: TMDB search, or barcode → product → TMDB matches. */
function runMovieSearch(mode, q) {
  var A = state.add;
  var call = mode === 'barcode' ? api('upcLookup', { upc: q }) : api('tmdbSearch', { q: q });
  call.then(function (out) {
    A.results = out.results || [];
    if (mode === 'barcode') {
      A.upc = out.found ? out : { barcode: out.barcode || String(q).replace(/\D/g, '') };
      if (!out.found) A.message = 'Barcode ' + A.upc.barcode + ' isn’t in the product database. Search by title instead (the barcode will be kept), or enter it manually.';
      else if (!A.results.length) A.message = state.tmdb ? 'Found “' + out.product + '” but no movie match. Try Search, or enter it manually.' : '';
    } else if (!A.results.length) A.message = 'No movies or shows found. Try fewer words, or enter it manually.';
  }).catch(function (err) { A.message = err.message; }).then(function () {
    A.searching = false;
    render();
    if (A.quick && mode === 'barcode' && A.results && A.results.length === 1) quickAdd(A.results[0]);
  });
}

/** Fields a barcode lookup tells us about the physical disc. */
function upcFields(u) {
  var o = { media: 'movie', barcode: u.barcode || '' };
  if (u.format) o.format = u.format;
  if (u.edition) o.variant = u.edition;
  if (u.studio) o.label = u.studio;
  if (u.title && !u.results) o.title = u.title;
  if (u.found && u.title) o.title = u.title;
  return o;
}

function movieToRecord(m, upc) {
  var rec = { media: 'movie', title: m.title, year: m.year, artist: m.artist, label: m.label, coverUrl: m.coverUrl,
    tmdbId: m.tmdbId, runtime: m.runtime, genres: m.genres, notes: '' };
  if (upc) {
    rec.barcode = upc.barcode || '';
    if (upc.format) rec.format = upc.format;
    if (upc.edition) rec.variant = upc.edition;
    if (upc.studio) rec.label = upc.studio;      // the disc's distributor beats TMDB's production company
  }
  return rec;
}

function pickMovie(r) {
  var upc = state.add.upc;
  showModal(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), 'Pulling movie details…'));
  api('tmdbDetails', { tmdbId: r.tmdbId }).then(function (out) {
    openForm(null, movieToRecord(out.movie, upc));
  }).catch(function (err) { closeModal(); toast(err.message, true); });
}

function renderMovieResults(box) {
  var A = state.add;
  if (A.upc && A.upc.found) {
    box.appendChild(h('div', { class: 'notice small' }, h('b', { text: 'Barcode: ' }), A.upc.product,
      A.upc.format || A.upc.edition ? h('div', { class: 'small muted', text: [A.upc.format, A.upc.edition].filter(Boolean).join(' · ') + ' will be filled in.' }) : null,
      !A.results.length ? h('div', { style: 'margin-top:8px' }, h('button', { class: 'btn small primary', type: 'button', text: 'Add as “' + (A.upc.title || A.upc.product) + '”',
        onclick: function () { openForm(null, Object.assign(A.quick ? quickDefaults() : {}, upcFields(A.upc))); } })) : null));
  }
  (A.results || []).forEach(function (r) {
    var owned = ownersOf({ media: 'movie', tmdbId: r.tmdbId });
    var cov = coverEl(r.poster); cov.classList.add('poster');
    box.appendChild(h('button', { type: 'button', class: 'result result-movie', onclick: function () { if (A.quick) quickAdd(r); else pickMovie(r); } },
      cov,
      h('div', null,
        h('div', { class: 'r-title', text: r.title + (r.kind === 'tv' ? ' (TV)' : '') }),
        h('div', { class: 'r-sub', text: r.year || '' }),
        r.overview ? h('div', { class: 'r-sub r-overview', text: r.overview }) : null,
        owned.length ? h('div', { class: 'r-sub', style: 'color:var(--accent);font-weight:600', text: 'Owned by ' + owned.join(', ') }) : null),
      A.quick ? h('span', { class: 'r-add', 'aria-hidden': 'true', text: '+' }) : null));
  });
  if (A.results && A.results.length) box.appendChild(h('p', { class: 'tmdb-credit small muted', text: 'Movie details and posters from TMDB. This app uses the TMDB API but is not endorsed or certified by TMDB.' }));
}

function renderResults() {
  var A = state.add;
  var box = h('div', { class: 'results' });
  if (A.searching) { box.appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), isMovies() ? (A.lastMode === 'barcode' ? 'Looking up the barcode…' : 'Searching TMDB…') : 'Searching Discogs…')); return box; }
  if (isMovies()) { if (A.message) box.appendChild(h('div', { class: 'empty', text: A.message })); renderMovieResults(box); return box; }
  if (A.message) box.appendChild(h('div', { class: 'empty', text: A.message }));
  if (!A.results || !A.results.length) return box;
  if (A.results.length > 1 && A.lastMode === 'barcode') {
    box.appendChild(h('div', { class: 'notice small', text: A.results.length + ' pressings share this barcode. Match the label, country and catalog # on your copy.' }));
  }
  A.results.forEach(function (r) {
    var sub = [r.year, r.label, r.catno, r.country].filter(Boolean).join(' · ');
    var owned = ownersOf({ discogsId: r.discogsId });
    box.appendChild(h('button', { type: 'button', class: 'result', onclick: function () { if (A.quick) quickAdd(r); else pickRelease(r); } },
      coverEl(r.thumb),
      h('div', null,
        h('div', { class: 'r-title', text: r.title }),
        h('div', { class: 'r-sub', text: sub }),
        r.format ? h('div', { class: 'r-sub', text: r.format }) : null,
        owned.length ? h('div', { class: 'r-sub', style: 'color:var(--accent);font-weight:600', text: 'Owned by ' + owned.join(', ') }) : null),
      A.quick ? h('span', { class: 'r-add', 'aria-hidden': 'true', text: '+' }) : null));
  });
  return box;
}

function releaseToRecord(rel, fallback) {
  return {
    artist: rel.artist || (fallback && fallback.artist) || '', title: rel.title || (fallback && fallback.album) || '',
    year: rel.year, label: rel.label, catno: rel.catno, country: rel.country, format: rel.format, discogsId: rel.discogsId,
    coverUrl: rel.coverUrl || (fallback && fallback.cover) || '', tracklist: rel.tracklist,
    estValue: rel.lowestPrice === '' ? '' : rel.lowestPrice,
    valueUpdated: rel.lowestPrice === '' ? '' : new Date().toISOString(),
    have: rel.have === undefined ? '' : rel.have, want: rel.want === undefined ? '' : rel.want,
    // Saved so the in-store check can match this exact pressing offline.
    barcode: rel.barcode || (state.add.lastMode === 'barcode' ? String(state.add.q || '').replace(/\D/g, '') : '')
  };
}

function pickRelease(r) {
  showModal(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), 'Pulling release details…'));
  api('discogsRelease', { discogsId: r.discogsId }).then(function (out) {
    openForm(null, releaseToRecord(out.release, r));
  }).catch(function (err) { closeModal(); toast(err.message, true); });
}

/** Quick-add: fetch details, apply defaults, save, offer Undo, and get ready for the next one. */
function quickAdd(r, force) {
  var A = state.add;
  if (A.busy) return;
  var movie = isMovies();
  if (!force && ownersOf(movie ? { media: 'movie', tmdbId: r.tmdbId } : { discogsId: r.discogsId }).indexOf('you') >= 0) {
    toast((movie ? 'Already on your shelf: ' : 'Already in your crate: ') + (r.album || r.title), false, { label: 'Add anyway', fn: function () { quickAdd(r, true); } });
    return;
  }
  A.busy = true;
  toast('Adding ' + (r.album || r.title) + '…');
  var upc = A.upc;
  (movie ? api('tmdbDetails', { tmdbId: r.tmdbId }) : api('discogsRelease', { discogsId: r.discogsId })).then(function (out) {
    var rec = movie ? movieToRecord(out.movie, upc) : releaseToRecord(out.release, r);
    var d = quickDefaults();
    rec.shelf = d.shelf || ''; rec.mediaGrade = d.mediaGrade || ''; rec.sleeveGrade = d.sleeveGrade || '';
    if (movie && !rec.format && d.format) rec.format = d.format;
    return api('add', { owner: state.me, record: rec });
  }).then(function (out) {
    upsertLocal(out.record);
    A.results = null; A.message = ''; A.q = ''; A.upc = null;
    A.autoScan = A.method === 'scan';
    render();
    toast('Added: ' + out.record.title, false, { label: 'Undo', fn: function () {
      api('delete', { owner: state.me, id: out.record.id }).then(function () { removeLocal(out.record.id); toast('Removed'); render(); })
        .catch(function (err) { toast(err.message, true); });
    } });
  }).catch(function (err) { toast(err.message, true); }).then(function () { A.busy = false; });
}

/* ---------------- Barcode scanner ---------------- */

var zxingLoading = null;
function loadZxing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  if (!zxingLoading) {
    zxingLoading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'vendor/zxing.min.js?v=' + APP_VERSION;
      s.onload = function () { window.ZXing ? resolve(window.ZXing) : reject(new Error('Scanner failed to load.')); };
      s.onerror = function () { zxingLoading = null; reject(new Error('Scanner failed to load. Check your connection.')); };
      document.head.appendChild(s);
    });
  }
  return zxingLoading;
}

/** onCode(text): optional; the in-store check passes one. Without it, a scan looks the barcode up to add it. */
function openScanner(onCode) {
  onCode = typeof onCode === 'function' ? onCode : null;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast('This browser can’t use the camera here. Type the barcode numbers instead.', true);
    return;
  }
  if (state.lastScan) state.lastScan.at = Date.now(); // cooldown counts from when the camera reopens
  var video = h('video', { playsinline: true, muted: true, autoplay: true, 'aria-label': 'Camera preview. Tap to refocus.' });
  var status = h('div', { class: 'scan-status', text: 'Starting camera…' });
  var controls = h('div', { class: 'scan-controls' });
  var focusRing = h('div', { class: 'focus-ring', 'aria-hidden': 'true' });
  var reader = null;
  var last = '', hits = 0, done = false;

  function stop() {
    done = true;
    if (video.srcObject) { video.srcObject.getTracks().forEach(function (t) { t.stop(); }); video.srcObject = null; }
    state.stopScanner = null;
  }
  state.stopScanner = stop;

  showModal(h('div', null,
    h('div', { class: 'modal-head' }, h('h2', { text: 'Scan barcode' }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
    h('div', { class: 'scan-view' }, video, h('div', { class: 'scan-guide', 'aria-hidden': 'true' }, h('div', { class: 'scan-line' })), focusRing),
    status,
    controls,
    h('p', { class: 'muted small', text: L('Hold the record', 'Hold the case') + ' 6–10 inches away with the barcode inside the box. If it stays blurry, back up a little, use Zoom, tap the picture to refocus, or try Switch lens.' })));

  var track = null, caps = {}, backCams = [], camIdx = -1;
  var zoomVal = store.get('scanZoom', 2);

  /* ---- Camera: lens choice, autofocus, zoom, light ----
     Phones with several rear lenses often give a web page the ultra-wide or a lens that can't focus up close,
     and the page has to ask for continuous autofocus and zoom itself (Android Chrome supports both; iPhone Safari
     ignores what it can't do). Zooming in lets people hold the record farther back, where the lens can focus. */
  function stopStream() {
    if (video.srcObject) { video.srcObject.getTracks().forEach(function (t) { t.stop(); }); video.srcObject = null; }
  }
  function startCamera(deviceId) {
    stopStream();
    var v = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    if (deviceId) v.deviceId = { exact: deviceId }; else v.facingMode = { ideal: 'environment' };
    return navigator.mediaDevices.getUserMedia({ audio: false, video: v }).then(function (s) {
      if (done) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
      video.srcObject = s;
      track = s.getVideoTracks()[0];
      caps = (track.getCapabilities && track.getCapabilities()) || {};
      var adv = {};
      if (caps.focusMode && caps.focusMode.indexOf('continuous') >= 0) adv.focusMode = 'continuous';
      if (caps.zoom && caps.zoom.max > (caps.zoom.min || 1)) adv.zoom = clamp(zoomVal, caps.zoom.min || 1, Math.min(caps.zoom.max, 4));
      var tuned = Object.keys(adv).length ? track.applyConstraints({ advanced: [adv] }).catch(function () {}) : Promise.resolve();
      return tuned.then(function () { video.play().catch(function () {}); drawControls(); });
    });
  }
  /** Main rear lens first: skip ultra-wide/tele/depth; prefer iPhone's auto-switching multi-lens camera and Android's "camera2 0". */
  function rankCams(list) {
    function score(d) {
      var l = (d.label || '').toLowerCase(), sc = 0;
      if (/front|user|selfie/.test(l)) sc -= 100;
      if (/back|rear|environment/.test(l)) sc += 10;
      if (/ultra|tele|depth|infrared|\bir\b|macro/.test(l)) sc -= 20;
      if (/triple|dual wide/.test(l)) sc += 6;
      if (/camera2 0\b|camera 0\b|^back camera$/.test(l)) sc += 5;
      return sc;
    }
    return list.filter(function (d) { return score(d) > -50; }).sort(function (a, b) { return score(b) - score(a); });
  }
  function chooseCamera() {
    if (!navigator.mediaDevices.enumerateDevices) return Promise.resolve();
    return navigator.mediaDevices.enumerateDevices().then(function (devs) {
      backCams = rankCams(devs.filter(function (d) { return d.kind === 'videoinput'; }));
      if (!backCams.length || done) return;
      var current = track && track.getSettings ? track.getSettings().deviceId : '';
      var saved = store.get('scanCam', '');
      var want = backCams.some(function (d) { return d.deviceId === saved; }) ? saved : backCams[0].deviceId;
      camIdx = backCams.findIndex(function (d) { return d.deviceId === want; });
      if (want && want !== current) return startCamera(want);
      drawControls();
    }).catch(function () {});
  }
  function drawControls() {
    clear(controls);
    if (backCams.length > 1) {
      controls.appendChild(h('button', { class: 'btn small', type: 'button', text: '⟳ Switch lens (' + (camIdx + 1) + '/' + backCams.length + ')', onclick: function () {
        camIdx = (camIdx + 1) % backCams.length;
        store.set('scanCam', backCams[camIdx].deviceId);
        status.textContent = 'Switching lens…';
        startCamera(backCams[camIdx].deviceId).then(function () { status.textContent = 'Looking for a barcode…'; });
      } }));
    }
    if (caps.torch) {
      var on = false;
      var light = h('button', { class: 'btn small', type: 'button', text: '💡 Light' });
      light.addEventListener('click', function () {
        on = !on;
        track.applyConstraints({ advanced: [{ torch: on }] }).catch(function () {});
        light.classList.toggle('primary', on);
      });
      controls.appendChild(light);
    }
    if (caps.zoom && caps.zoom.max > (caps.zoom.min || 1)) {
      var zmax = Math.min(caps.zoom.max, 4), zmin = caps.zoom.min || 1;
      var zr = h('input', { type: 'range', min: String(zmin), max: String(zmax), step: String(caps.zoom.step || 0.1), 'aria-label': 'Zoom', class: 'zoom-slider' });
      zr.value = String(clamp(zoomVal, zmin, zmax));
      var zl = h('span', { class: 'small', text: 'Zoom ' + Number(zr.value).toFixed(1) + '×' });
      zr.addEventListener('input', function () {
        zoomVal = Number(zr.value); store.set('scanZoom', zoomVal);
        zl.textContent = 'Zoom ' + zoomVal.toFixed(1) + '×';
        track.applyConstraints({ advanced: [{ zoom: zoomVal }] }).catch(function () {});
      });
      controls.appendChild(h('label', { class: 'zoom-wrap' }, zl, zr));
    }
  }
  // Tap the picture to refocus (where supported), with a little ring for feedback.
  video.addEventListener('click', function (e) {
    var r = video.getBoundingClientRect();
    var x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    focusRing.style.left = (x * 100) + '%'; focusRing.style.top = (y * 100) + '%';
    focusRing.classList.remove('show'); void focusRing.offsetWidth; focusRing.classList.add('show');
    if (!track || !caps.focusMode) return;
    var modes = caps.focusMode;
    var first = { pointsOfInterest: [{ x: x, y: y }] };
    if (modes.indexOf('single-shot') >= 0) first.focusMode = 'single-shot';
    track.applyConstraints({ advanced: [first] }).catch(function () {}).then(function () {
      if (modes.indexOf('continuous') >= 0) setTimeout(function () { if (!done && track) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () {}); }, 1200);
    });
  });

  Promise.all([loadZxing(), startCamera(null).then(chooseCamera)]).then(function (res) {
    var ZX = res[0];
    if (done) return;
    var hints = new Map();
    hints.set(ZX.DecodeHintType.POSSIBLE_FORMATS, [ZX.BarcodeFormat.EAN_13, ZX.BarcodeFormat.EAN_8, ZX.BarcodeFormat.UPC_A, ZX.BarcodeFormat.UPC_E]);
    hints.set(ZX.DecodeHintType.TRY_HARDER, true);
    reader = new ZX.BrowserMultiFormatReader(hints);
    status.textContent = 'Looking for a barcode…';
    // Our own loop instead of ZXing's video helpers: in @zxing/library 0.21 those invert every video frame
    // (so normal barcodes never read) and stop for good on the first unexpected error.
    // We draw each frame to our own canvas and decode it, trying inverted colors only on every other frame.
    var canvas = document.createElement('canvas');
    var ctx2d = canvas.getContext('2d', { willReadFrequently: true });
    var frame = 0;
    function readFrame() {
      // Read only the middle of the (now higher-resolution) frame: faster and sharper than the whole picture.
      // The crop is wider than the on-screen guide box, whatever the phone's aspect ratio.
      var vw = video.videoWidth, vh = video.videoHeight;
      var sx = Math.round(vw * 0.04), sy = Math.round(vh * 0.15), w = vw - 2 * sx, hgt = vh - 2 * sy;
      if (canvas.width !== w || canvas.height !== hgt) { canvas.width = w; canvas.height = hgt; }
      ctx2d.drawImage(video, sx, sy, w, hgt, 0, 0, w, hgt);
      var invert = (frame++ % 2) === 1;
      var bitmap = new ZX.BinaryBitmap(new ZX.HybridBinarizer(new ZX.HTMLCanvasElementLuminanceSource(canvas, invert)));
      return reader.decodeBitmap(bitmap).getText();
    }
    function tick() {
      if (done) return;
      var text = null;
      if (video.readyState >= 2 && video.videoWidth > 0) {
        try { text = readFrame(); } catch (e) { text = null; }
      }
      // Ignore the record that was just scanned for a few seconds, so reopening the scanner with it still in hand doesn't re-read it.
      if (text && state.lastScan && text === state.lastScan.code && Date.now() - state.lastScan.at < 4000) text = null;
      if (text) {
        // Require two matching reads to avoid misreads.
        hits = text === last ? hits + 1 : 1;
        last = text;
        if (hits >= 2) {
          state.lastScan = { code: text, at: Date.now() };
          stop();
          if (navigator.vibrate) navigator.vibrate(60);
          closeModal();
          if (onCode) { onCode(text); return; }
          state.add.method = 'scan';
          runSearch('barcode', text);
          return;
        }
      }
      setTimeout(tick, 120);
    }
    tick();
  }).catch(function (err) {
    var msg = err && err.name === 'NotAllowedError' ? 'Camera access was blocked. Allow the camera for this site in your browser settings, or type the numbers instead.'
      : err && (err.name === 'NotFoundError' || err.name === 'OverconstrainedError') ? 'No camera found on this device. Type the barcode numbers instead.'
      : (err && err.message) || 'Could not start the camera.';
    status.textContent = msg;
    status.classList.add('error');
  });
}

/* ---------------- Import ---------------- */

function renderImport() {
  var A = state.add;
  var I = A.imp || (A.imp = { tab: state.discogs ? 'discogs' : 'csv' });
  var wrap = h('div');
  if (isMovies()) { wrap.appendChild(renderCsvImport(I)); return wrap; }
  if (state.discogs) {
    wrap.appendChild(h('div', { class: 'chips', style: 'margin:4px 0 12px' },
      h('button', { type: 'button', class: 'chip text-only' + (I.tab === 'discogs' ? ' active' : ''), text: 'From a Discogs collection', onclick: function () { I.tab = 'discogs'; render(); } }),
      h('button', { type: 'button', class: 'chip text-only' + (I.tab === 'csv' ? ' active' : ''), text: 'From a list / CSV', onclick: function () { I.tab = 'csv'; render(); } })));
  }
  wrap.appendChild(I.tab === 'discogs' && state.discogs ? renderDiscogsImport(I) : renderCsvImport(I));
  return wrap;
}

function progressBar(done, total, label) {
  var pct = total ? Math.round(done / total * 100) : 0;
  return h('div', { class: 'progress' },
    h('div', { class: 'progress-label', text: label }),
    h('div', { class: 'progress-track' }, h('div', { class: 'progress-fill', style: 'width:' + pct + '%' })));
}

function renderDiscogsImport(I) {
  var D = I.discogs || (I.discogs = { username: '', items: null, loading: false, page: 0, pages: 0, nonVinyl: 0, shelf: '' });
  var wrap = h('div');
  if (!D.items && !D.loading) {
    var user = h('input', { placeholder: 'Discogs username', value: D.username, 'aria-label': 'Discogs username', autocapitalize: 'off', autocorrect: 'off' });
    wrap.appendChild(h('p', { class: 'muted small', style: 'margin:0 0 10px', text: 'Pulls in every vinyl record from someone’s Discogs collection, with covers and condition grades. Their collection must be public. If it’s private, they can export it from Discogs as a CSV and use the list import instead.' }));
    wrap.appendChild(h('form', { class: 'row', onsubmit: function (e) { e.preventDefault(); D.username = user.value.trim(); if (D.username) loadCollection(D); } },
      h('div', { class: 'grow' }, user), h('button', { class: 'btn primary', type: 'submit', text: 'Load collection' })));
    return wrap;
  }
  if (D.loading) {
    wrap.appendChild(progressBar(D.page, D.pages || 1, 'Loading page ' + Math.max(D.page, 1) + (D.pages ? ' of ' + D.pages : '') + '…'));
    wrap.appendChild(h('button', { class: 'btn ghost small', type: 'button', text: 'Stop', onclick: function () { D.stop = true; } }));
    return wrap;
  }
  return renderReview(D.items.map(function (it) { return { rec: it, include: true }; }), {
    key: 'discogs', intro: D.items.length + ' vinyl records in ' + D.username + '’s collection' + (D.nonVinyl ? ' (' + D.nonVinyl + ' CDs/tapes skipped)' : '') + '.',
    onBack: function () { I.discogs = null; render(); }
  });
}

function loadCollection(D) {
  D.loading = true; D.items = []; D.page = 0; D.pages = 0; D.nonVinyl = 0; D.stop = false;
  render();
  function next(page) {
    return discogsCall('discogsCollection', { username: D.username, page: page }).then(function (out) {
      D.items = D.items.concat(out.items); D.nonVinyl += out.nonVinyl || 0; D.page = page; D.pages = Math.min(out.pages, 30);
      if (state.view === 'add') render();
      if (page < D.pages && !D.stop) return sleep(1000).then(function () { return next(page + 1); });
    });
  }
  next(1).catch(function (err) { toast(err.message, true); if (!D.items.length) D.items = null; }).then(function () {
    D.loading = false;
    if (D.items && !D.items.length) { toast('No vinyl found in that collection.', true); D.items = null; }
    render();
  });
}

/* CSV / pasted list */

var CSV_FIELDS = {
  artist: /^(artist|artists|band)$/, title: /^(title|album|record|release|name)$/, year: /^(year|released|release year)$/,
  label: /^(label|labels)$/, catno: /^(catno|cat ?no\.?|catalog ?#?|catalog ?number|cat ?#)$/, format: /^(format)$/,
  discogsId: /^(release ?id|discogs ?(release )?id|discogsid)$/, shelf: /^(shelf|location|crate)$/,
  notes: /^(notes|collection ?notes|comments?)$/, pricePaid: /^(price|price ?paid|paid|cost)$/,
  mediaGrade: /^(media|media ?grade|media ?condition|collection ?media ?condition|condition|vinyl ?condition)$/,
  sleeveGrade: /^(sleeve|sleeve ?grade|sleeve ?condition|collection ?sleeve ?condition|cover ?condition)$/
};

function parseDelimited(text) {
  text = String(text || '').replace(/^﻿/, '');
  var first = text.split(/\r?\n/)[0] || '';
  var delim = (first.match(/\t/g) || []).length ? '\t' : ((first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',');
  var rows = [], row = [], cell = '', q = false;
  for (var i = 0; i < text.length; i++) {
    var c = text.charAt(i);
    if (q) {
      if (c === '"') { if (text.charAt(i + 1) === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"' && cell === '') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text.charAt(i + 1) === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map(function (r) { return r.map(function (x) { return x.trim(); }); }).filter(function (r) { return r.some(Boolean); });
}

function gradeFrom(s) {
  s = String(s || '').trim();
  if (!s) return '';
  if (GRADES.indexOf(s.toUpperCase()) > 0) return s.toUpperCase();
  var tests = [[/near mint|\(nm|\bnm\b|\bm-/i, 'NM'], [/\bmint\b|^m$|\(m\)/i, 'M'], [/very good plus|vg\+/i, 'VG+'], [/very good|\bvg\b/i, 'VG'],
    [/good plus|g\+/i, 'G+'], [/\bgood\b|^g$/i, 'G'], [/\bfair\b|^f$/i, 'F'], [/\bpoor\b|^p$/i, 'P'], [/generic/i, 'Generic'], [/no cover/i, 'No Cover'], [/sealed/i, 'Sealed']];
  for (var i = 0; i < tests.length; i++) if (tests[i][0].test(s)) return tests[i][1];
  return '';
}

function rowsToRecords(rows) {
  if (!rows.length) return { records: [], headerless: false };
  var head = rows[0].map(function (x) { return x.toLowerCase().replace(/[_\s]+/g, ' ').trim(); });
  var map = {};
  head.forEach(function (hname, i) {
    Object.keys(CSV_FIELDS).forEach(function (f) { if (map[f] === undefined && CSV_FIELDS[f].test(hname)) map[f] = i; });
  });
  var headerless = map.artist === undefined || map.title === undefined;
  if (headerless) map = { artist: 0, title: 1 };
  var body = headerless ? rows : rows.slice(1);
  var records = body.map(function (r) {
    var rec = {};
    Object.keys(map).forEach(function (f) { rec[f] = r[map[f]] || ''; });
    if (headerless && rows[0].length === 1) {
      var parts = String(r[0]).split(/\s+[-–—]\s+/);
      rec.artist = parts[0] || ''; rec.title = parts.slice(1).join(' - ');
    }
    rec.artist = rec.artist.replace(/\s\(\d+\)$/, '').replace(/\*$/, '');
    rec.mediaGrade = gradeFrom(rec.mediaGrade); rec.sleeveGrade = gradeFrom(rec.sleeveGrade);
    rec.discogsId = String(rec.discogsId || '').replace(/\D/g, '');
    rec.pricePaid = String(rec.pricePaid || '').replace(/[^0-9.]/g, '');
    if (rec.year === '0') rec.year = '';
    return rec;
  }).filter(function (rec) { return rec.artist && rec.title; });
  return { records: records, headerless: headerless };
}

/* ---- Movie lists: a blu-ray.com collection copied from the "Simple" layout, a spreadsheet, or one title per line ---- */

var MOVIE_CSV_FIELDS = {
  title: /^(title|movie|movie title|name|film)$/, year: /^(year|release year|released|movie year)$/,
  format: /^(format|type|media|media type|disc|disc type)$/, variant: /^(edition|version|release|packaging|retailer|edition ?type)$/,
  barcode: /^(upc|ean|barcode|upc\/ean)$/, pricePaid: /^(price|price ?paid|paid|cost|purchase ?price)$/,
  label: /^(studio|distributor|label|publisher)$/, country: /^(region|country)$/, shelf: /^(shelf|location)$/,
  notes: /^(notes|comments?|comment)$/, artist: /^(director|directors)$/
};

/** "The Batman 4K (Blu-ray)" / "Alien (1979) Steelbook" → title, year, format, edition. */
function parseMovieText(t) {
  var s = String(t || '').trim(), low = s.toLowerCase(), fmts = [], eds = [];
  if (/\b4k\b|ultra hd|uhd/.test(low)) fmts.push('4K UHD');
  if (/3d/.test(low)) fmts.push('3D Blu-ray');
  else if (/blu-?ray/.test(low) && !fmts.length) fmts.push('Blu-ray');
  if (/\bdvd\b/.test(low)) fmts.push('DVD');
  [['steelbook', 'Steelbook'], ['slipcover|slip cover', 'Slipcover'], ['criterion', 'Criterion'], ['collector', 'Collector’s Edition'],
    ['limited', 'Limited Edition'], ['best buy', 'Best Buy Exclusive'], ['target', 'Target Exclusive'], ['walmart', 'Walmart Exclusive']]
    .forEach(function (e) { if (new RegExp(e[0]).test(low)) eds.push(e[1]); });
  var ym = s.match(/\((19\d\d|20\d\d)\)/) || s.match(/\s(19[2-9]\d|20[0-4]\d)\s*$/);
  var title = s.replace(/\((19|20)\d\d\)/g, ' ').replace(/\([^)]*(blu-?ray|dvd|4k|uhd|steelbook|edition|exclusive)[^)]*\)/ig, ' ')
    .replace(/\b(4k|ultra hd|uhd|blu-?ray|3d|dvd|steelbook|slipcover)\b/ig, ' ').replace(/\s{2,}/g, ' ').replace(/[\s\-–+,:|]+$/, '').trim();
  if (ym && ym[0].charAt(0) !== '(') title = title.replace(new RegExp('\\s*' + ym[1] + '$'), '').trim();
  return { title: title, year: ym ? ym[1] : '', format: fmts.join(' + '), variant: eds.join(', ') };
}

function rowsToMovies(rows) {
  if (!rows.length) return [];
  var head = rows[0].map(function (x) { return x.toLowerCase().replace(/[_\s]+/g, ' ').trim(); });
  var map = {};
  head.forEach(function (hname, i) { Object.keys(MOVIE_CSV_FIELDS).forEach(function (f) { if (map[f] === undefined && MOVIE_CSV_FIELDS[f].test(hname)) map[f] = i; }); });
  var headed = map.title !== undefined;
  var body = headed ? rows.slice(1) : rows;
  return body.map(function (r) {
    var rec = { media: 'movie' };
    if (headed) Object.keys(map).forEach(function (f) { rec[f] = r[map[f]] || ''; });
    else {
      rec.title = r[0];
      // Other cells: pick out a year, a price, a barcode and a format wherever they are.
      r.slice(1).forEach(function (c) {
        if (!rec.year && /^(19|20)\d\d$/.test(c)) rec.year = c;
        else if (!rec.pricePaid && /^\$\s?\d/.test(c)) rec.pricePaid = c;
        else if (!rec.barcode && /^\d{12,13}$/.test(c.replace(/\s/g, ''))) rec.barcode = c;
        else if (!rec.format && /blu-?ray|4k|uhd|dvd/i.test(c)) rec.format = c;
      });
    }
    var p = parseMovieText(rec.title);
    rec.title = p.title || rec.title;
    if (!rec.year) rec.year = p.year;
    var fmt = rec.format ? parseMovieText(rec.format).format || rec.format : '';
    rec.format = fmt || p.format;
    rec.variant = [rec.variant, p.variant].filter(Boolean).join(', ');
    rec.pricePaid = String(rec.pricePaid || '').replace(/[^0-9.]/g, '');
    rec.barcode = String(rec.barcode || '').replace(/\D/g, '');
    var yy = String(rec.year || '').match(/(19|20)\d\d/);
    rec.year = yy ? yy[0] : '';
    return rec;
  }).filter(function (rec) { return rec.title && !/^(title|movie)$/i.test(rec.title); });
}

function renderMovieListImport(I, C) {
  var wrap = h('div');
  var area = h('textarea', { rows: '8', placeholder: 'One movie per line, or paste a table:\nThe Batman 4K (Blu-ray)\nAlien (1979) Steelbook\nDune: Part Two, Blu-ray, 2024', 'aria-label': 'Paste your movie list' });
  var file = h('input', { type: 'file', accept: '.csv,.tsv,.txt,text/csv,text/plain', 'aria-label': 'Choose a CSV file' });
  function load(text) {
    var recs = rowsToMovies(parseDelimited(text));
    if (!recs.length) { toast('Couldn’t find any movie titles in that list.', true); return; }
    C.rows = recs.map(function (rec) { return { rec: rec, include: true, match: null }; });
    C.media = 'movie';
    render();
  }
  file.addEventListener('change', function () {
    var f = file.files && file.files[0];
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) { toast('That file is too big (2 MB max).', true); return; }
    f.text().then(load);
  });
  wrap.appendChild(h('div', { class: 'notice small' },
    h('b', { text: 'From blu-ray.com: ' }), 'open your collection, switch the movie list layout to “Simple” (in your blu-ray.com collection settings), select the whole list, copy it, and paste it here. A spreadsheet or one title per line works too.'));
  wrap.appendChild(h('p', { class: 'muted small', style: 'margin:8px 0 10px', text: 'Formats (4K, Blu-ray, DVD), editions (Steelbook, Criterion…), years, barcodes and prices are picked out automatically. Then match with TMDB to get posters.' }));
  wrap.appendChild(area);
  wrap.appendChild(h('div', { class: 'row', style: 'margin-top:10px' },
    h('button', { class: 'btn primary', type: 'button', text: 'Use pasted list', onclick: function () { if (area.value.trim()) load(area.value); } }),
    h('label', { class: 'btn' }, 'Choose file…', file)));
  return wrap;
}

function renderCsvImport(I) {
  var C = I.csv || (I.csv = { rows: null });
  var wrap = h('div');
  var movie = isMovies();
  if (C.rows && (C.media || 'vinyl') === state.media) {
    return renderReview(C.rows, {
      key: 'csv-' + state.media, intro: C.rows.length + (movie ? ' movies from your list.' : ' records from your list.') + (C.headerless && !movie ? ' No header row found, so columns were read as artist, title.' : ''),
      canMatch: movie ? state.tmdb : state.discogs, onBack: function () { I.csv = null; render(); }
    });
  }
  if (movie) return renderMovieListImport(I, C);
  var area = h('textarea', { rows: '8', placeholder: 'Artist, Title\nPink Floyd, Animals\nFleetwood Mac, Rumours\n\nOr paste straight from a spreadsheet.', 'aria-label': 'Paste your list' });
  var file = h('input', { type: 'file', accept: '.csv,.tsv,.txt,text/csv,text/plain', 'aria-label': 'Choose a CSV file' });
  function load(text) {
    var res = rowsToRecords(parseDelimited(text));
    if (!res.records.length) { toast('Couldn’t find any artist/title rows in that list.', true); return; }
    C.rows = res.records.map(function (rec) { return { rec: rec, include: true, match: rec.discogsId ? 'id' : null }; });
    C.headerless = res.headerless; C.media = 'vinyl';
    render();
  }
  file.addEventListener('change', function () {
    var f = file.files && file.files[0];
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) { toast('That file is too big (2 MB max).', true); return; }
    f.text().then(load);
  });
  wrap.appendChild(h('p', { class: 'muted small', style: 'margin:0 0 10px', text: 'Paste a list or choose a CSV file. It needs artist and title columns. Year, label, catalog #, shelf, grades, notes and price are picked up too. A Discogs collection export works as-is.' }));
  wrap.appendChild(area);
  wrap.appendChild(h('div', { class: 'row', style: 'margin-top:10px' },
    h('button', { class: 'btn primary', type: 'button', text: 'Use pasted list', onclick: function () { if (area.value.trim()) load(area.value); } }),
    h('label', { class: 'btn' }, 'Choose file…', file)));
  return wrap;
}

/* Shared review screen for both imports */

function renderReview(rows, opts) {
  var key = opts.key;
  var R = state.add.review && state.add.review.key === key ? state.add.review : (state.add.review = { key: key, rows: rows, shelf: '', matching: false, matched: 0, importing: false });
  rows = R.rows;
  var mine = {}, movie = isMovies();
  function dkey(r) { return movie ? norm(r.title) + '|' + (r.year || '') : norm(r.artist) + '|' + norm(r.title); }
  myRecords().forEach(function (r) { if (r.discogsId) mine[r.discogsId] = true; mine[dkey(r)] = true; if (movie) mine[norm(r.title) + '|'] = true; });
  rows.forEach(function (row) {
    if (row.dupChecked) return;
    row.dupChecked = true;
    row.dup = !!((row.rec.discogsId && mine[row.rec.discogsId]) || mine[dkey(row.rec)]);
    if (row.dup) row.include = false;
  });
  var included = rows.filter(function (r) { return r.include; }).length;
  var dups = rows.filter(function (r) { return r.dup; }).length;
  var needMatch = opts.canMatch && rows.some(function (r) { return !r.match; });
  var wrap = h('div');

  wrap.appendChild(h('div', { class: 'review-head' },
    h('div', null, h('b', { text: opts.intro }),
      dups ? h('div', { class: 'small muted', text: dups + (movie ? ' look like movies already on your shelf and are unchecked.' : ' look like records already in your crate and are unchecked.') }) : null),
    h('button', { class: 'btn ghost small', type: 'button', text: '← Start over', onclick: function () { state.add.review = null; opts.onBack(); } })));

  if (R.matching) {
    wrap.appendChild(progressBar(R.matched, rows.length, 'Matching with ' + (movie ? 'TMDB' : 'Discogs') + ': ' + R.matched + ' of ' + rows.length + '…'));
    wrap.appendChild(h('button', { class: 'btn ghost small', type: 'button', text: 'Stop matching', onclick: function () { R.stop = true; } }));
  } else if (needMatch) {
    wrap.appendChild(h('div', { class: 'notice' },
      movie ? 'Match these with TMDB to get posters, directors and runtimes (a few per second). '
        : 'Match these to Discogs to get covers, exact pressings and values. It takes about a second per record (~' + Math.max(1, Math.ceil(rows.filter(function (r) { return !r.match; }).length / 50)) + ' min). ',
      h('button', { class: 'btn primary small', type: 'button', text: movie ? 'Match with TMDB' : 'Match with Discogs', onclick: function () { matchRows(R); } })));
  }

  var shelf = h('input', { list: 'importShelfList', placeholder: 'Shelf (optional)', value: R.shelf, 'aria-label': movie ? 'Shelf for imported movies' : 'Shelf for imported records' });
  shelf.addEventListener('input', function () { R.shelf = shelf.value.trim(); });
  var importBtn = h('button', { class: 'btn primary', type: 'button', text: R.importing ? 'Importing…' : 'Import ' + included + (movie ? ' movie' : ' record') + (included === 1 ? '' : 's'), disabled: !included || R.importing || R.matching });
  importBtn.addEventListener('click', function () { importRows(R); });
  wrap.appendChild(h('div', { class: 'row review-actions' },
    h('div', { class: 'grow' }, shelf),
    h('button', { class: 'btn small', type: 'button', text: 'All', onclick: function () { rows.forEach(function (r) { r.include = true; }); render(); } }),
    h('button', { class: 'btn small', type: 'button', text: 'None', onclick: function () { rows.forEach(function (r) { r.include = false; }); render(); } }),
    importBtn));
  wrap.appendChild(h('datalist', { id: 'importShelfList' }, uniqueShelves(myRecords()).map(function (s) { return h('option', { value: s }); })));

  var list = h('div', { class: 'review-list' });
  rows.forEach(function (row) {
    var rec = row.rec;
    var cb = h('input', { type: 'checkbox', 'aria-label': 'Include ' + rec.title });
    cb.checked = row.include;
    cb.addEventListener('change', function () { row.include = cb.checked; render(); });
    var cand = row.candidates && row.candidates[row.pick];
    var cover = (cand && (cand.thumb || cand.poster)) || rec.coverUrl || '';
    var detail = movie ? [cand ? cand.year : rec.year, rec.format, rec.variant, rec.pricePaid ? '$' + rec.pricePaid : ''].filter(Boolean).join(' · ')
      : cand ? [cand.year, cand.label, cand.catno, cand.country].filter(Boolean).join(' · ') : [rec.year, rec.label, rec.catno].filter(Boolean).join(' · ');
    var matchEl = null;
    if (row.candidates && row.candidates.length) {
      matchEl = h('select', { class: 'match-select', 'aria-label': (movie ? 'TMDB' : 'Discogs') + ' match for ' + rec.title });
      row.candidates.forEach(function (c, i) {
        var o = h('option', { value: String(i), text: c.title + (c.year ? ' (' + c.year + ')' : '') + (c.catno ? ' · ' + c.catno : '') + (c.country ? ' · ' + c.country : '') });
        if (i === row.pick) o.selected = true;
        matchEl.appendChild(o);
      });
      var none = h('option', { value: '-1', text: 'No match: add as typed' });
      if (row.pick === -1) none.selected = true;
      matchEl.appendChild(none);
      matchEl.addEventListener('change', function () { row.pick = parseInt(matchEl.value, 10); render(); });
    } else if (row.match === 'none') {
      matchEl = h('div', { class: 'small muted', text: 'No ' + (movie ? 'TMDB' : 'Discogs') + ' match, will be added as typed' });
    } else if (row.match === 'id') {
      matchEl = h('div', { class: 'small muted', text: 'Discogs release #' + rec.discogsId });
    }
    list.appendChild(h('div', { class: 'review-row' + (row.include ? '' : ' off') },
      h('label', { class: 'review-check' }, cb),
      h('div', { class: 'review-cover' + (movie ? ' poster' : '') }, coverEl(cover, 'xs')),
      h('div', { class: 'review-main' },
        h('div', { class: 'r-title', text: rec.title }),
        h('div', { class: 'r-sub', text: movie ? detail : rec.artist + (detail ? ' · ' + detail : '') }),
        row.dup ? h('div', { class: 'small', style: 'color:var(--accent);font-weight:600', text: movie ? 'Already on your shelf' : 'Already in your crate' }) : null,
        matchEl)));
  });
  wrap.appendChild(list);
  return wrap;
}

function matchRows(R) {
  R.matching = true; R.stop = false; R.matched = R.rows.filter(function (r) { return r.match; }).length;
  render();
  var todo = R.rows.filter(function (r) { return !r.match; });
  var i = 0, movie = isMovies();
  function movieStep() {
    if (R.stop || i >= todo.length) return Promise.resolve();
    var row = todo[i++];
    return api('tmdbSearch', { q: row.rec.title + (row.rec.year ? ' ' + row.rec.year : '') }).then(function (out) {
      var res = out.results || [];
      if (res.length) {
        row.candidates = res.slice(0, 8); row.match = 'search';
        // Same title (and year, if the list had one) first; otherwise TMDB's top hit.
        var best = row.candidates.findIndex(function (c) { return norm(c.title) === norm(row.rec.title) && (!row.rec.year || c.year === row.rec.year); });
        row.pick = best >= 0 ? best : 0;
      } else row.match = 'none';
    }).catch(function (err) {
      if (/passcode|TMDB_TOKEN|rejected/i.test(err.message)) throw err;
      row.match = 'none';
    }).then(function () {
      R.matched++;
      if (state.view === 'add') render();
      return sleep(150).then(movieStep);
    });
  }
  if (movie) { movieStep().catch(function (err) { toast(err.message, true); }).then(function () { R.matching = false; render(); }); return; }
  function step() {
    if (R.stop || i >= todo.length) return Promise.resolve();
    var row = todo[i++];
    return discogsCall('discogsSearch', { mode: 'fields', fields: { artist: row.rec.artist, title: row.rec.title, catno: row.rec.catno } }).then(function (out) {
      var res = out.results;
      if (!res.length && row.rec.catno) {
        return sleep(1000).then(function () { return discogsCall('discogsSearch', { mode: 'fields', fields: { artist: row.rec.artist, title: row.rec.title } }); })
          .then(function (o2) { return o2.results; });
      }
      return res;
    }).then(function (res) {
      if (res.length) { row.candidates = res; row.pick = 0; row.match = 'search'; } else { row.match = 'none'; }
    }).catch(function (err) {
      if (/passcode/i.test(err.message)) throw err;
      row.match = 'none';
    }).then(function () {
      R.matched++;
      if (state.view === 'add') render();
      return sleep(1000).then(step);
    });
  }
  step().catch(function (err) { toast(err.message, true); }).then(function () { R.matching = false; render(); });
}

function reviewRowToRecord(row, shelf) {
  var rec = row.rec;
  if (rec.media === 'movie') {
    var mo = { media: 'movie', title: rec.title, year: rec.year || '', format: rec.format || '', variant: rec.variant || '', barcode: rec.barcode || '',
      label: rec.label || '', country: rec.country || '', artist: rec.artist || '', pricePaid: rec.pricePaid || '', notes: rec.notes || '',
      shelf: rec.shelf || shelf || '', sealed: /sealed/i.test(rec.variant || '') ? 'yes' : '' };
    var mc = row.candidates && row.pick >= 0 ? row.candidates[row.pick] : null;
    if (mc) {
      mo.title = mc.title || mo.title; mo.year = mc.year || mo.year; mo.tmdbId = mc.tmdbId;
      mo.coverUrl = String(mc.poster || '').replace('/w342/', '/w780/');
    }
    return mo;
  }
  var out = {
    artist: rec.artist, title: rec.title, year: rec.year || '', label: rec.label || '', catno: rec.catno || '',
    format: rec.format || '', country: rec.country || '', discogsId: rec.discogsId || '', coverUrl: rec.coverUrl || '',
    mediaGrade: rec.mediaGrade || '', sleeveGrade: rec.sleeveGrade || '', notes: rec.notes || '',
    pricePaid: rec.pricePaid || '', shelf: rec.shelf || shelf || ''
  };
  var c = row.candidates && row.pick >= 0 ? row.candidates[row.pick] : null;
  if (c) {
    out.artist = c.artist || out.artist; out.title = c.album || out.title;
    out.year = c.year || out.year; out.label = c.label || out.label; out.catno = c.catno || out.catno;
    out.country = c.country || ''; out.format = c.format || out.format; out.discogsId = c.discogsId; out.coverUrl = c.cover || '';
  }
  return out;
}

function importRows(R) {
  var picked = R.rows.filter(function (r) { return r.include; });
  if (!picked.length) return;
  var recs = picked.map(function (r) { return reviewRowToRecord(r, R.shelf); });
  R.importing = true;
  render();
  var added = [], skipped = 0, already = 0, chunks = [];
  for (var i = 0; i < recs.length; i += 100) chunks.push(recs.slice(i, i + 100));
  chunks.reduce(function (p, chunk) {
    return p.then(function () {
      return api('bulkAdd', { owner: state.me, records: chunk }).then(function (out) {
        out.records.forEach(function (r) { upsertLocal(r); });
        // 1.13.2: the server recognised this batch as one it already saved — nothing new was added.
        if (out.repeated) already += out.records.length; else Array.prototype.push.apply(added, out.records);
        skipped += out.skipped || 0;
      });
    });
  }, Promise.resolve()).then(function () {
    state.add.review = null;
    if (state.add.imp) { state.add.imp.csv = null; state.add.imp.discogs = null; }
    setView('mine');
    var movieImport = added.length && added[0].media === 'movie';
    toast('Imported ' + added.length + (movieImport ? ' movie' : ' record') + (added.length === 1 ? '' : 's') + (skipped ? ' (' + skipped + ' skipped)' : '') +
      (already ? ' · ' + already + ' were already in your collection' : ''));
    if (movieImport) {
      var tm = added.filter(function (r) { return r.tmdbId; }).map(function (r) { return r.id; });
      if (tm.length && state.tmdb) startBulkUpdate(tm, 'Getting directors, runtimes and genres', fillMovieDetails, 250);
      return;
    }
    var linked = added.filter(function (r) { return r.discogsId; }).map(function (r) { return r.id; });
    if (linked.length && state.discogs) startBulkUpdate(linked, 'Getting covers, tracklists and values');
  }).catch(function (err) {
    R.importing = false;
    toast(err.message + (added.length ? ' (' + added.length + ' were imported before the error)' : ''), true);
    render();
  });
}

/* ---------------- Bulk "update from Discogs" (runs in the background with a progress bar) ---------------- */

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

/** Discogs-backed calls: wait and retry once when Discogs rate-limits us. */
function discogsCall(action, data) {
  return api(action, data).catch(function (err) {
    if (!/busy/i.test(err.message)) throw err;
    toast('Discogs asked us to slow down. Waiting 30 seconds…');
    return sleep(30000).then(function () { return api(action, data); });
  });
}

/** Movies: fill director, runtime, genres (and a missing poster/studio) from TMDB for records that have a tmdbId. */
function fillMovieDetails(id) {
  var r = findRec(id);
  if (!r || !r.tmdbId) return Promise.reject(new Error('Not linked to TMDB.'));
  return api('tmdbDetails', { tmdbId: r.tmdbId }).then(function (out) {
    var m = out.movie, patch = {};
    ['artist', 'runtime', 'genres', 'label', 'year', 'coverUrl'].forEach(function (k) { if (!r[k] && m[k]) patch[k] = m[k]; });
    if (!Object.keys(patch).length) return { record: r };
    return api('update', { owner: state.me, id: id, record: patch });
  });
}

function startBulkUpdate(ids, label, worker, pause) {
  if (state.bulk && state.bulk.running) { toast('An update is already running.'); return; }
  var B = state.bulk = { ids: ids, i: 0, ok: 0, failed: 0, running: true, stop: false, label: label, pause: pause || 1000 };
  worker = worker || function (id) { return discogsCall('refreshValue', { owner: state.me, id: id }); };
  drawBulkBar();
  function step() {
    if (B.stop || B.i >= B.ids.length) return Promise.resolve();
    var id = B.ids[B.i];
    return worker(id).then(function (out) {
      upsertLocal(out.record); B.ok++;
    }).catch(function (err) {
      if (/passcode/i.test(err.message)) { B.stop = true; return; }
      B.failed++;
    }).then(function () {
      B.i++;
      drawBulkBar();
      if (B.i % 10 === 0 && state.view !== 'add' && !modal.open) render();
      return sleep(B.pause).then(step);
    });
  }
  step().then(function () {
    B.running = false;
    drawBulkBar();
    if (!modal.open && state.view !== 'add') render();
    toast((B.stop ? 'Stopped. ' : 'Done. ') + B.ok + ' updated' + (B.failed ? ', ' + B.failed + ' couldn’t be updated' : '') + '.');
    setTimeout(function () { if (state.bulk === B) { state.bulk = null; drawBulkBar(); } }, 4000);
  });
}

function drawBulkBar() {
  var bar = document.getElementById('bulkBar');
  if (!bar) return;
  clear(bar);
  var B = state.bulk;
  if (!B) { bar.hidden = true; return; }
  bar.hidden = false;
  var label = B.running ? B.label + ': ' + B.i + ' of ' + B.ids.length + ' (about ' + Math.max(1, Math.ceil((B.ids.length - B.i) * (B.pause + 800) / 60000)) + ' min left)' : 'Finished: ' + B.ok + ' updated';
  bar.appendChild(h('div', { class: 'bulk-inner' },
    progressBar(B.i, B.ids.length, label),
    B.running ? h('button', { class: 'btn ghost small', type: 'button', text: 'Stop', onclick: function () { B.stop = true; } }) : null));
}

function openMore() {
  var mine = myRecords();
  var linked = mine.filter(function (r) { return r.discogsId; });
  var missing = linked.filter(function (r) { return !r.coverUrl || !r.tracklist || r.estValue === ''; });
  function item(title, sub, fn, disabled) {
    return h('button', { class: 'menu-item', type: 'button', disabled: disabled, onclick: function () { closeModal(); fn(); } },
      h('b', { text: title }), h('span', { class: 'small muted', text: sub }));
  }
  var items = [];
  if (state.discogs && !isMovies()) {
    items.push(item('Fill in missing details', missing.length + ' record' + (missing.length === 1 ? ' is' : 's are') + ' missing a cover, tracklist or value. About ' + Math.max(1, Math.ceil(missing.length * 1.8 / 60)) + ' min.',
      function () { startBulkUpdate(missing.map(function (r) { return r.id; }), 'Filling in details'); }, !missing.length));
    items.push(item('Update all values', 'Refresh the Discogs price and rarity for all ' + linked.length + ' linked records. About ' + Math.max(1, Math.ceil(linked.length * 1.8 / 60)) + ' min.',
      function () { startBulkUpdate(linked.map(function (r) { return r.id; }), 'Updating values'); }, !linked.length));
  }
  if (isMovies() && state.tmdb) {
    var thin = mine.filter(function (r) { return r.tmdbId && (!r.artist || !r.runtime || !r.coverUrl); });
    items.push(item('Fill in missing movie details', thin.length + ' movie' + (thin.length === 1 ? ' is' : 's are') + ' missing a director, runtime or poster.',
      function () { startBulkUpdate(thin.map(function (r) { return r.id; }), 'Filling in movie details', fillMovieDetails, 250); }, !thin.length));
  }
  items.push(item('Recently deleted', 'Bring back anything deleted in the last 30 days.', openDeleted));
  items.push(item('Value over time', L('How your crate’s value has changed, and which records went up or down.', 'How your shelf’s value has changed.'), openValueHistory));
  items.push(item('Refresh', L('Pull the latest records from the family Sheet.', 'Pull the latest from the family Sheet.'), function () { loadAll().then(function () { toast('Up to date'); }); }));
  items.push(item('Export CSV', L('Download your crate as a spreadsheet file.', 'Download your movie shelf as a spreadsheet file.'), exportCsv, !mine.length));
  items.push(item('Invite family', 'Copy a link that signs family in without the passcode.', openInvite));
  showModal(h('div', null,
    h('div', { class: 'modal-head' }, h('h2', { text: 'More' }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
    h('div', { class: 'menu' }, items)));
}

/** Family members (other than the excluded id) who own a matching record. */
function ownersOf(rec, excludeId) {
  var names = {};
  state.records.forEach(function (r) {
    if (r.id === excludeId || mediaOf(r) !== mediaOf(rec)) return;
    var same = mediaOf(rec) === 'movie'
      ? (rec.tmdbId && r.tmdbId === rec.tmdbId) || (!rec.tmdbId && rec.title && norm(r.title) === norm(rec.title) && (!rec.year || !r.year || String(r.year) === String(rec.year)))
      : (rec.discogsId && r.discogsId === rec.discogsId) ||
        (rec.artist && rec.title && norm(r.artist) === norm(rec.artist) && norm(r.title) === norm(rec.title));
    if (same) names[r.owner === state.me ? 'you' : r.owner] = true;
  });
  return Object.keys(names);
}
