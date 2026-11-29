/* Vinyl Vault — Spin / Watch tab: picker, Year in Wax / Year on Screen, Family overlap.
 * All js/*.js files share one global scope (plain scripts, no build step). index.html loads them in order;
 * see HANDOFF.md "Code layout". Never innerHTML with data. */
'use strict';

/* ---------------- Spin tab: picker, Year in Wax, Family overlap ---------------- */

function renderSpin() {
  var S = state.spinTab || (state.spinTab = { section: 'pick' });
  var wrap = h('div', { class: 'spin-wrap' });
  wrap.appendChild(h('div', { class: 'seg spin-seg', role: 'tablist' },
    [['pick', L('What should I spin?', 'What should we watch?')], ['wax', L('Year in Wax', 'Year on Screen')], ['overlap', 'Family overlap']].map(function (p) {
      return h('button', { type: 'button', role: 'tab', class: 'seg-btn' + (S.section === p[0] ? ' active' : ''), 'aria-selected': S.section === p[0] ? 'true' : 'false', text: p[1],
        onclick: function () { if (S.section !== p[0]) { S.section = p[0]; render(); } } });
    })));
  if (S.section === 'wax') wrap.appendChild(renderWaxIntro());
  else if (S.section === 'overlap') wrap.appendChild(renderOverlap());
  else wrap.appendChild(renderPicker());
  return wrap;
}

/* What should I spin? */

function daysSince(iso) { var t = Date.parse(iso || ''); return isNaN(t) ? null : (Date.now() - t) / 864e5; }

/** Weight: never played = 10, otherwise grows with time since last play (cap 12); played in the last day ≈ excluded. */
function spinWeight(r) {
  var d = daysSince(r.lastPlayed);
  if (d === null) return 10;
  if (d < 1) return 0.05;
  return Math.min(12, 1 + d / 14);
}

function weightedPick(list, avoidId) {
  var pool = list.length > 1 ? list.filter(function (r) { return r.id !== avoidId; }) : list;
  var total = pool.reduce(function (n, r) { return n + spinWeight(r); }, 0);
  var x = Math.random() * total;
  for (var i = 0; i < pool.length; i++) { x -= spinWeight(pool[i]); if (x <= 0) return pool[i]; }
  return pool[pool.length - 1];
}

function lastPlayedText(r) {
  var d = daysSince(r.lastPlayed), w = mediaOf(r) === 'movie' ? 'watched' : 'played';
  if (d === null) return 'Never ' + w + '. Time to change that.';
  if (d < 1) return (w === 'watched' ? 'Watched' : 'Played') + ' today';
  if (d < 2) return 'Last ' + w + ' yesterday';
  if (d < 30) return 'Last ' + w + ' ' + Math.floor(d) + ' days ago';
  if (d < 365) return 'Last ' + w + ' ' + Math.floor(d / 30) + ' month' + (Math.floor(d / 30) === 1 ? '' : 's') + ' ago';
  return 'Last ' + w + ' over a year ago';
}

function renderPicker() {
  var P = state.picker || (state.picker = { shelf: '', result: null });
  var mine = myRecords();
  var wrap = h('div', { class: 'picker' });
  if (!mine.length) { wrap.appendChild(h('div', { class: 'empty no-signal' }, h('b', { text: T('emptyTitle') }), L('Add some records first, then let the vault pick one for you.', 'Add some movies first, then let the vault pick tonight’s movie.'))); return wrap; }
  var shelves = uniqueShelves(mine);
  var pool = function () { return mine.filter(function (r) { return (!P.shelf || r.shelf === P.shelf) && (!P.genre || String(r.genres || '').split(/\s*,\s*/).indexOf(P.genre) >= 0); }); };
  var reelWin = h('div', { class: 'reel-window', 'aria-hidden': 'true' });
  var reel = h('div', { class: 'reel' });
  reelWin.appendChild(reel);
  var result = h('div', { class: 'pick-result', 'aria-live': 'polite' });
  var btn = h('button', { class: 'btn primary pick-btn', type: 'button', text: P.result ? '↻ Pick again' : L('🎲 Pick a record', '🎲 Pick a movie') });
  if (P.media !== state.media) { P.result = null; P.shelf = ''; P.media = state.media; }

  function showResult(r) {
    clear(result);
    if (!r) return;
    result.appendChild(h('div', { class: 'pick-card' },
      h('div', { class: 'pick-title', text: r.title }),
      h('div', { class: 'pick-artist', text: r.artist }),
      h('div', { class: 'small muted', text: [r.year, mediaOf(r) === 'movie' ? r.runtime : '', mediaOf(r) === 'movie' ? r.format : '', r.shelf ? 'Shelf: ' + r.shelf : '', lastPlayedText(r)].filter(Boolean).join(' · ') }),
      h('div', { class: 'actions', style: 'justify-content:center' },
        h('button', { class: 'btn primary', type: 'button', text: T('spin'), onclick: function () { playRecord(r); } }),
        h('button', { class: 'btn', type: 'button', text: 'Open', onclick: function () { openDetail(r.id); } }))));
  }

  function setReelStatic(r) {
    clear(reel);
    reel.style.transition = 'none'; reel.style.transform = 'translateY(0)';
    reel.appendChild(h('div', { class: 'reel-cell' }, r ? coverEl(r.coverUrl) : h('div', { class: 'reel-blank', text: '?' })));
  }

  function spinReel() {
    var list = pool();
    if (!list.length) { toast(L('No records on that shelf.', 'No movies on that shelf.'), true); return; }
    var pick = weightedPick(list, P.result && P.result.id);
    btn.disabled = true;
    clear(result);
    if (reducedMotion() || list.length === 1) { P.result = pick; setReelStatic(pick); showResult(pick); btn.disabled = false; btn.textContent = '↻ Pick again'; return; }
    // Build a strip of random covers that ends on the pick, then slide it.
    var cells = [];
    for (var i = 0; i < 22; i++) cells.push(list[Math.floor(Math.random() * list.length)]);
    cells.push(pick);
    clear(reel);
    reel.style.transition = 'none'; reel.style.transform = 'translateY(0)';
    cells.forEach(function (r) { reel.appendChild(h('div', { class: 'reel-cell' }, coverEl(r.coverUrl))); });
    void reel.offsetHeight;
    var cellH = reelWin.clientHeight || 220;
    reel.style.transition = 'transform 2.6s cubic-bezier(.12,.75,.12,1)';
    reel.style.transform = 'translateY(' + (-(cells.length - 1) * cellH) + 'px)';
    setTimeout(function () {
      P.result = pick; showResult(pick); btn.disabled = false; btn.textContent = '↻ Pick again';
      reelWin.classList.add('landed'); setTimeout(function () { reelWin.classList.remove('landed'); }, 500);
      if (navigator.vibrate) navigator.vibrate(30);
    }, 2700);
  }
  btn.addEventListener('click', spinReel);

  wrap.appendChild(h('p', { class: 'muted small', style: 'text-align:center;margin:6px 0 12px', text: L('The vault picks for you, leaning toward records you haven’t played in a while.', 'Movie night: the vault picks for you, leaning toward movies you haven’t watched in a while.') }));
  if (shelves.length) {
    var sel = h('select', { 'aria-label': 'Pick from shelf', class: 'pick-shelf' }, h('option', { value: '', text: 'From: all shelves' }),
      shelves.map(function (s) { var o = h('option', { value: s, text: 'From: ' + s }); if (s === P.shelf) o.selected = true; return o; }));
    sel.addEventListener('change', function () { P.shelf = sel.value; });
    wrap.appendChild(h('div', { style: 'display:flex;justify-content:center;margin-bottom:12px' }, sel));
  }
  if (isMovies()) {
    var gs = {};
    mine.forEach(function (r) { String(r.genres || '').split(/\s*,\s*/).forEach(function (g) { if (g) gs[g] = true; }); });
    var genres = Object.keys(gs).sort();
    if (genres.length) {
      var gsel = h('select', { 'aria-label': 'Pick from genre', class: 'pick-shelf' }, h('option', { value: '', text: 'Any genre' }),
        genres.map(function (g) { var o = h('option', { value: g, text: g }); if (g === P.genre) o.selected = true; return o; }));
      gsel.addEventListener('change', function () { P.genre = gsel.value; });
      wrap.appendChild(h('div', { style: 'display:flex;justify-content:center;margin-bottom:12px' }, gsel));
    }
  }
  wrap.appendChild(h('div', { class: 'reel-frame' }, reelWin));
  wrap.appendChild(h('div', { style: 'text-align:center;margin:16px 0' }, btn));
  wrap.appendChild(result);
  setReelStatic(P.result && findRec(P.result.id));
  if (P.result && findRec(P.result.id)) showResult(findRec(P.result.id));
  return wrap;
}

/** Log a spin and open Now Playing (shared by the detail view and the picker). */
function playRecord(r) {
  return api('spin', { owner: state.me, id: r.id }).then(function (out) {
    upsertLocal(out.record);
    closeModal();
    render();
    openNowPlaying(out.record);
  }).catch(function (err) { toast(err.message, true); throw err; });
}

/* Year in Wax */

function renderWaxIntro() {
  var W = state.wax || (state.wax = { year: new Date().getFullYear() });
  var mine = myRecords();
  var years = {};
  years[new Date().getFullYear()] = true;
  mine.forEach(function (r) { var y = new Date(r.addedAt).getFullYear(); if (y) years[y] = true; });
  (state.plays || []).forEach(function (p) { var y = new Date(p.playedAt).getFullYear(); if (y) years[y] = true; });
  var sel = h('select', { 'aria-label': 'Year' }, Object.keys(years).sort().reverse().map(function (y) { var o = h('option', { value: y, text: y }); if (+y === W.year) o.selected = true; return o; }));
  sel.addEventListener('change', function () { W.year = +sel.value; });
  var goText = L('▶ Play my Year in Wax', '▶ Play my Year on Screen');
  var go = h('button', { class: 'btn primary', type: 'button', text: goText });
  go.addEventListener('click', function () {
    go.disabled = true; go.textContent = L('Loading your spins…', 'Loading your watches…');
    api('myPlays', { owner: state.me }).then(function (out) { state.plays = out.plays || []; })
      .catch(function () { state.plays = state.plays || []; toast('Couldn’t load your listening log. Showing collection stats only.', true); })
      .then(function () { go.disabled = false; go.textContent = goText; openWax(W.year); });
  });
  return h('div', { class: 'wax-intro' },
    h('div', { class: 'wax-disc', 'aria-hidden': 'true' }, h('div', { class: 'np-disc' }, h('div', { class: 'np-label' }))),
    h('h2', { text: L('Year in Wax', 'Year on Screen') }),
    h('p', { class: 'muted', text: L('Your year in records: most-played, top artist and decade, what you added, and what the crate is worth. Tap through it like a story.',
      'Your year in movies: most-watched, favorite director, genre and decade, what you added, steelbook count and what the shelf is worth. Tap through it like a story.') }),
    mine.length ? h('div', { class: 'row', style: 'justify-content:center' }, sel, go) : h('p', { class: 'muted', text: L('Add some records to unlock your recap.', 'Add some movies to unlock your recap.') }));
}

function topBy(list, keyFn) {
  var counts = {}, best = null;
  list.forEach(function (x) { var k = keyFn(x); if (!k) return; counts[k] = (counts[k] || 0) + 1; if (!best || counts[k] > counts[best]) best = k; });
  return best ? { key: best, n: counts[best] } : null;
}

function buildWax(year) {
  var mine = myRecords();
  var byId = {}; mine.forEach(function (r) { byId[r.id] = r; });
  var plays = (state.plays || []).filter(function (p) { return new Date(p.playedAt).getFullYear() === year && byId[p.recordId]; });
  var added = mine.filter(function (r) { return new Date(r.addedAt).getFullYear() === year; });
  var months = new Array(12).fill(0);
  plays.forEach(function (p) { months[new Date(p.playedAt).getMonth()]++; });
  var mostId = topBy(plays, function (p) { return p.recordId; });
  var topArtist = topBy(mine, function (r) { return r.artist; });
  var topDecade = topBy(mine, function (r) { var y = recYear(r); return y ? Math.floor(y / 10) * 10 + 's' : ''; });
  var topLabel = topBy(mine, function (r) { return r.label; });
  var value = mine.reduce(function (n, r) { return n + (Number(r.estValue) || 0); }, 0);
  var priciest = mine.filter(function (r) { return r.estValue !== '' && Number(r.estValue) > 0; }).sort(function (a, b) { return b.estValue - a.estValue; })[0];
  var oldest = mine.filter(recYear).sort(function (a, b) { return recYear(a) - recYear(b); })[0];
  var neverPlayed = mine.filter(function (r) { return !Number(r.spins); });
  var topGenre = topBy([].concat.apply([], mine.map(function (r) { return String(r.genres || '').split(/\s*,\s*/).filter(Boolean); })), function (g) { return g; });
  var steel = mine.filter(function (r) { return /steelbook/i.test(r.variant || ''); }).length;
  var uhd = mine.filter(function (r) { return /4k|uhd/i.test(r.format || ''); }).length;
  return { year: year, mine: mine, plays: plays, added: added, months: months, most: mostId && { rec: byId[mostId.key], n: mostId.n },
    topArtist: topArtist, topDecade: topDecade, topLabel: topLabel, value: value, priciest: priciest, oldest: oldest, neverPlayed: neverPlayed,
    topGenre: topGenre, steel: steel, uhd: uhd };
}

function screenSlides(W) {
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var slides = [];
  function slide(kicker, big, sub, extra, cls) { slides.push(h('div', { class: 'wax-slide ' + (cls || '') }, h('div', { class: 'wax-kicker', text: kicker }), big, sub ? h('div', { class: 'wax-sub', text: sub }) : null, extra || null)); }
  function bigText(t) { return h('div', { class: 'wax-big', text: t }); }
  function coverBig(r) { return h('div', { class: 'wax-cover poster' }, coverEl(r.coverUrl)); }
  slide(state.me + '’s', bigText(W.year + ' on Screen'), 'Your year in movies. Tap to continue.', null, 'wax-title');
  slide('The shelf', bigText(String(W.mine.length)), W.mine.length === 1 ? 'movie in your collection' : 'movies in your collection',
    W.added.length ? h('div', { class: 'wax-sub', text: W.added.length + ' of them came home in ' + W.year + '.' }) : null);
  if (W.plays.length) {
    var max = Math.max.apply(null, W.months.concat([1])), busiest = W.months.indexOf(max);
    slide('Movie nights', bigText(String(W.plays.length)), 'watches logged in ' + W.year + '. Busiest month: ' + MONTHS[busiest] + '.',
      h('div', { class: 'wax-months' }, W.months.map(function (n, i) {
        return h('div', { class: 'wax-month' + (i === busiest ? ' top' : '') }, h('span', { class: 'wax-month-bar', style: 'height:' + Math.max(4, Math.round(n / max * 100)) + '%' }), h('span', { class: 'wax-month-l', text: MONTHS[i].charAt(0) }));
      })));
  }
  if (W.most && W.most.rec) slide('Your most watched', coverBig(W.most.rec), W.most.rec.title, h('div', { class: 'wax-sub', text: W.most.n + ' watch' + (W.most.n === 1 ? '' : 'es') + ' this year' }));
  if (W.topArtist && W.topArtist.n > 1) slide('Favorite director', bigText(W.topArtist.key), W.topArtist.n + ' of their movies on your shelf');
  if (W.topGenre && W.topGenre.n > 1) slide('Your genre', bigText(W.topGenre.key), W.topGenre.n + ' movies');
  if (W.topDecade) slide('Your decade', bigText(W.topDecade.key), W.topDecade.n + ' of your movies are from the ' + W.topDecade.key + '.');
  if (W.steel || W.uhd) slide('Premium shelf', bigText((W.steel ? W.steel + ' steelbook' + (W.steel === 1 ? '' : 's') : '') + (W.steel && W.uhd ? ' · ' : '') + (W.uhd ? W.uhd + ' in 4K' : '')), 'The good stuff.');
  if (W.oldest) slide('The classic', coverBig(W.oldest), 'Your oldest movie: ' + W.oldest.title + ' (' + recYear(W.oldest) + ')');
  if (W.value > 0) slide('The shelf is worth', bigText(moneyShort(W.value)), W.priciest ? 'Crown jewel: ' + W.priciest.title + ' at ' + money(W.priciest.estValue) : 'Estimated, based on your values');
  if (W.neverPlayed.length) slide('Still in the shrink wrap?', bigText(String(W.neverPlayed.length)), W.neverPlayed.length === 1 ? 'movie you’ve never logged a watch on' : 'movies you’ve never logged a watch on',
    h('button', { class: 'btn primary', type: 'button', text: 'Pick one for movie night', onclick: function () { closeModal(); state.spinTab.section = 'pick'; render(); } }));
  slide('That’s a wrap', bigText('Roll credits.'), 'See you next year, ' + state.me + '.', null, 'wax-title');
  return slides;
}

function waxSlides(W) {
  if (isMovies()) return screenSlides(W);
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var slides = [];
  function slide(kicker, big, sub, extra, cls) { slides.push(h('div', { class: 'wax-slide ' + (cls || '') }, h('div', { class: 'wax-kicker', text: kicker }), big, sub ? h('div', { class: 'wax-sub', text: sub }) : null, extra || null)); }
  function bigText(t) { return h('div', { class: 'wax-big', text: t }); }
  function coverBig(r) { return h('div', { class: 'wax-cover' }, coverEl(r.coverUrl)); }
  slide(state.me + '’s', bigText(W.year + ' in Wax'), 'Your year in records. Tap to continue.', null, 'wax-title');
  slide('The crate', bigText(String(W.mine.length)), W.mine.length === 1 ? 'record in your collection' : 'records in your collection',
    W.added.length ? h('div', { class: 'wax-sub', text: W.added.length + ' of them came home in ' + W.year + '.' }) : null);
  if (W.plays.length) {
    var max = Math.max.apply(null, W.months.concat([1])), busiest = W.months.indexOf(max);
    slide('Needle drops', bigText(String(W.plays.length)), 'spins logged in ' + W.year + '. Busiest month: ' + MONTHS[busiest] + '.',
      h('div', { class: 'wax-months' }, W.months.map(function (n, i) {
        return h('div', { class: 'wax-month' + (i === busiest ? ' top' : '') }, h('span', { class: 'wax-month-bar', style: 'height:' + Math.max(4, Math.round(n / max * 100)) + '%' }), h('span', { class: 'wax-month-l', text: MONTHS[i].charAt(0) }));
      })));
  }
  if (W.most && W.most.rec) slide('Your most played', coverBig(W.most.rec), W.most.rec.title + ' · ' + W.most.rec.artist, h('div', { class: 'wax-sub', text: W.most.n + ' spin' + (W.most.n === 1 ? '' : 's') + ' this year' }));
  if (W.topArtist && W.topArtist.n > 1) slide('Most collected artist', bigText(W.topArtist.key), W.topArtist.n + ' records in the crate');
  if (W.topDecade) slide('Your decade', bigText(W.topDecade.key), W.topDecade.n + ' of your records are from the ' + W.topDecade.key + '.');
  if (W.topLabel && W.topLabel.n > 1) slide('Label loyalty', bigText(W.topLabel.key), W.topLabel.n + ' records on this label');
  if (W.oldest) slide('The elder statesman', coverBig(W.oldest), 'Your oldest record: ' + W.oldest.title + ' (' + recYear(W.oldest) + ')');
  if (W.value > 0) slide('The vault is worth', bigText(moneyShort(W.value)), W.priciest ? 'Crown jewel: ' + W.priciest.title + ' at ' + money(W.priciest.estValue) : 'Estimated, based on your values');
  if (W.neverPlayed.length) slide('Still in the shrink wrap?', bigText(String(W.neverPlayed.length)), W.neverPlayed.length === 1 ? 'record you’ve never logged a spin on' : 'records you’ve never logged a spin on',
    h('button', { class: 'btn primary', type: 'button', text: 'Pick one for me', onclick: function () { closeModal(); state.spinTab.section = 'pick'; render(); } }));
  slide('That’s a wrap', bigText('Keep spinning.'), 'See you next year, ' + state.me + '.', null, 'wax-title');
  return slides;
}

function openWax(year) {
  var W = buildWax(year);
  var slides = waxSlides(W);
  var i = 0;
  var bars = h('div', { class: 'wax-progress' }, slides.map(function () { return h('span', null, h('i')); }));
  var stage = h('div', { class: 'wax-stage' });
  function show() {
    clear(stage); stage.appendChild(slides[i]);
    Array.prototype.forEach.call(bars.children, function (b, k) { b.className = k < i ? 'done' : (k === i ? 'now' : ''); });
  }
  function next() { if (i < slides.length - 1) { i++; show(); } else closeModal(); }
  function prev() { if (i > 0) { i--; show(); } }
  var box = h('div', { class: 'wax-box', tabindex: '0' }, bars, stage,
    h('button', { class: 'wax-tap wax-prev', type: 'button', 'aria-label': 'Previous', onclick: prev }),
    h('button', { class: 'wax-tap wax-next', type: 'button', 'aria-label': 'Next', onclick: next }),
    h('button', { class: 'icon-btn wax-close', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal }));
  box.addEventListener('keydown', function (e) { if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); next(); } else if (e.key === 'ArrowLeft') prev(); });
  showModal(box);
  modal.classList.add('wax-modal');
  show();
  setTimeout(function () { box.focus(); }, 50);
}

/* Family overlap */

function albumKey(r) { return mediaOf(r) === 'movie' ? (r.tmdbId || norm(r.title) + '|' + (r.year || '')) : norm(r.artist) + '|' + norm(r.title); }

function renderOverlap() {
  var O = state.overlap || (state.overlap = { other: '' });
  var others = state.members.filter(function (m) { return m.name !== state.me; });
  var wrap = h('div', { class: 'overlap' });
  if (!others.length) { wrap.appendChild(h('div', { class: 'empty', text: 'Nobody else is in the vault yet. Send an invite from More… in ' + L('My Crate', 'My Shelf') + '.' })); return wrap; }
  if (!O.other || !others.some(function (m) { return m.name === O.other; })) O.other = others[0].name;
  wrap.appendChild(h('p', { class: 'muted small', style: 'margin:6px 0 10px', text: L('Compare your crate with someone else’s. Albums match even if you own different pressings.', 'Compare your movie shelf with someone else’s. Movies match even if you own different editions.') }));
  wrap.appendChild(h('div', { class: 'chips' }, others.map(function (m) {
    return h('button', { type: 'button', class: 'chip' + (O.other === m.name ? ' active' : ''), onclick: function () { O.other = m.name; render(); } }, dot(m.name), m.name);
  })));
  var mine = myRecords(), theirs = mediaRecords().filter(function (r) { return r.owner === O.other; });
  var mineKeys = {}, theirKeys = {};
  mine.forEach(function (r) { mineKeys[albumKey(r)] = r; });
  theirs.forEach(function (r) { theirKeys[albumKey(r)] = r; });
  var both = mine.filter(function (r) { return theirKeys[albumKey(r)]; });
  var onlyMe = mine.filter(function (r) { return !theirKeys[albumKey(r)]; });
  var onlyThem = theirs.filter(function (r) { return !mineKeys[albumKey(r)]; });
  var pct = (mine.length + theirs.length) ? Math.round(both.length * 2 / (mine.length + theirs.length) * 100) : 0;
  wrap.appendChild(h('div', { class: 'venn', 'aria-hidden': 'true' },
    h('div', { class: 'venn-c venn-me', style: 'border-color:' + cssColor(memberColor(state.me)) }, h('b', { text: String(onlyMe.length) }), h('span', { text: 'only you' })),
    h('div', { class: 'venn-mid' }, h('b', { text: String(both.length) }), h('span', { text: 'both' })),
    h('div', { class: 'venn-c venn-them', style: 'border-color:' + cssColor(memberColor(O.other)) }, h('b', { text: String(onlyThem.length) }), h('span', { text: 'only ' + O.other }))));
  wrap.appendChild(h('p', { class: 'small muted', style: 'text-align:center', text: 'Taste match: ' + pct + '%' }));
  function strip(title, recs, sub) {
    var row = h('div', { class: 'ov-strip' });
    if (!recs.length) row.appendChild(h('div', { class: 'small muted', text: 'Nothing here.' }));
    sortRecords(recs, 'artist').forEach(function (r) {
      var b = h('button', { type: 'button', class: 'ov-item' + (mediaOf(r) === 'movie' ? ' poster' : ''), title: r.title + ' · ' + r.artist }, coverEl(r.coverUrl, 'sm'), h('span', { class: 'ov-t', text: r.title }), h('span', { class: 'ov-a', text: r.artist }));
      b.addEventListener('click', function () { openDetail(r.id); });
      row.appendChild(b);
    });
    return h('section', { class: 'ov-section' }, h('h3', null, title, h('small', { class: 'muted', text: '  ' + recs.length })), sub ? h('p', { class: 'small muted', text: sub }) : null, row);
  }
  wrap.appendChild(strip('You both have', both, L('Twins! Trade notes on pressings.', 'Twins! Compare editions.')));
  wrap.appendChild(strip('Only ' + O.other + ' has', onlyThem, 'Borrow ideas, or gift ideas for you.'));
  wrap.appendChild(strip('Only you have', onlyMe, 'Gift ideas for ' + O.other + ', or ones to lend.'));
  return wrap;
}
