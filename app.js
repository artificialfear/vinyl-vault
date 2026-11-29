/* Vinyl Vault — family vinyl collection tracker
 * Frontend for GitHub Pages. Talks to the Apps Script web app in config.js.
 */
(function () {
  'use strict';

  var APP_VERSION = '1.12.0';
  var API_URL = (window.VV_CONFIG && window.VV_CONFIG.API_URL) || '';
  var GRADES = ['', 'M', 'NM', 'VG+', 'VG', 'G+', 'G', 'F', 'P', 'Sealed', 'Generic', 'No Cover'];
  var GRADE_LABELS = { '': '—', M: 'M (Mint)', NM: 'NM (Near Mint)', 'VG+': 'VG+ (Very Good Plus)', VG: 'VG (Very Good)',
    'G+': 'G+ (Good Plus)', G: 'G (Good)', F: 'F (Fair)', P: 'P (Poor)', Sealed: 'Sealed', Generic: 'Generic sleeve', 'No Cover': 'No cover' };
  var SORTS = {
    artist: 'Artist A–Z', added: 'Recently added', played: 'Recently played',
    spins: 'Most played', value: 'Value (high → low)', rare: 'Rarest (Discogs)', year: 'Year (old → new)'
  };
  var VINYL_ONLY_SORTS = { rare: true };
  function sortLabel(k) {
    if (isMovies()) return ({ artist: 'Title A–Z', played: 'Recently watched', spins: 'Most watched' })[k] || SORTS[k];
    return SORTS[k];
  }

  /** Few Discogs members own it, or far more want it than have it. Needs a value refresh to know. */
  function isRare(r) {
    var have = Number(r.have), want = Number(r.want) || 0;
    if (!have || r.have === '' || mediaOf(r) === 'movie') return false;
    return have < 250 || (want / have >= 3 && have < 1500);
  }

  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('vv.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('vv.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
    del: function (k) { try { localStorage.removeItem('vv.' + k); } catch (e) { /* ignore */ } }
  };

  // Magic link: ?code=… saves the family passcode on this device, then is removed from the address bar.
  (function takeCodeFromUrl() {
    var params;
    try { params = new URLSearchParams(location.search); } catch (e) { return; }
    var linkCode = (params.get('code') || '').trim();
    if (!params.has('code')) return;
    if (linkCode) store.set('code', linkCode);
    params.delete('code');
    var qs = params.toString();
    try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (e) { /* ignore */ }
  })();

  /** Views a device may have saved; anything retired (e.g. the old Cover Wall) falls back to Grid. */
  function validView(v) { return ['grid', 'crate', 'flow', 'timeline'].indexOf(v) >= 0 ? v : 'grid'; }

  var state = {
    code: store.get('code', ''),
    me: store.get('me', ''),
    members: [],
    records: [],
    discogs: false,
    loaded: false,
    view: 'mine',
    mine: { q: '', sort: store.get('sortMine', 'artist'), shelf: '', view: validView(store.get('view.mine', 'grid')) },
    family: { q: '', sort: 'artist', member: '', view: validView(store.get('view.family', 'grid')) },
    add: { method: store.get('addMethod', 'search'), q: '', results: null, searching: false, quick: store.get('quickAdd', false) },
    bulk: null,
    tmdb: false,
    media: store.get('media', 'vinyl') === 'movie' ? 'movie' : 'vinyl'   // 1.12.0: Vinyl | Movies switch (per device)
  };

  var app = document.getElementById('app');
  var modal = document.getElementById('modal');
  var modalBody = document.getElementById('modalBody');

  /* ---------------- DOM helpers (never innerHTML with data) ---------------- */

  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else if (k === 'style') el.setAttribute('style', v);
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, v);
      });
    }
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { append(el, c); }); return; }
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function safeUrl(u) { return /^https:\/\//i.test(String(u || '')) ? String(u) : ''; }

  /** Show a message. Optional action = { label, fn } adds a button and keeps the toast up for 10 s. */
  function toast(msg, isError, action) {
    var t = document.getElementById('toast');
    // An open <dialog> sits in the browser's top layer, above any z-index, so the toast has to live inside it.
    var host = modal.open ? modal : document.body;
    if (t.parentNode !== host) host.appendChild(t);
    clear(t);
    t.appendChild(h('span', { text: msg }));
    if (action) {
      t.appendChild(h('button', { type: 'button', class: 'toast-btn', text: action.label, onclick: function () {
        t.className = '';
        clearTimeout(toast._t);
        action.fn();
      } }));
    }
    t.className = 'show' + (isError ? ' error' : '');
    clearTimeout(toast._t);
    // Shown at the top so it never covers the list; Undo toasts last 6s (were 10s at the bottom — Mat, 2026-11-29).
    toast._t = setTimeout(function () { t.className = ''; }, action ? 6000 : (isError ? 4500 : 2500));
    if (!toast._wired) {
      toast._wired = true;
      // Tap the message (not its button) or flick it up to dismiss early.
      var y0 = null;
      t.addEventListener('click', function (e) { if (!e.target.closest('.toast-btn')) { clearTimeout(toast._t); t.className = ''; } });
      t.addEventListener('pointerdown', function (e) { y0 = e.clientY; });
      t.addEventListener('pointerup', function (e) { if (y0 !== null && y0 - e.clientY > 20) { clearTimeout(toast._t); t.className = ''; } y0 = null; });
    }
  }

  function money(n) {
    if (n === '' || n === null || n === undefined || isNaN(Number(n))) return '';
    return '$' + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function moneyShort(n) {
    return '$' + Math.round(Number(n) || 0).toLocaleString();
  }
  function niceDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function initials(name) {
    return String(name || '?').split(/\s+/).map(function (p) { return p.charAt(0); }).join('').slice(0, 2).toUpperCase();
  }
  function memberColor(name) {
    var m = state.members.filter(function (x) { return x.name === name; })[0];
    return m ? m.color : '#888';
  }
  function dot(name) {
    return h('span', { class: 'dot', style: 'background:' + cssColor(memberColor(name)), text: initials(name) });
  }
  function cssColor(c) { return /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#888'; }
  function sortKeyArtist(s) { return String(s || '').toLowerCase().replace(/^the\s+/, ''); }
  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

  /* ---------------- API ---------------- */

  function api(action, data) {
    var body = Object.assign({ action: action, code: state.code }, data || {});
    return fetch(API_URL, { method: 'POST', body: JSON.stringify(body) })
      .then(function (res) {
        if (!res.ok) throw new Error('Server error (' + res.status + ').');
        return res.json();
      })
      .then(function (out) {
        if (out && out.authError) {
          state.code = '';
          store.del('code');
          render();
          throw new Error(out.error || 'Wrong passcode.');
        }
        if (!out || !out.ok) throw new Error((out && out.error) || 'Something went wrong.');
        return out;
      }, function (err) {
        if (err instanceof TypeError) throw new Error('Could not reach the server. Check your connection.');
        throw err;
      });
  }

  function loadAll(quiet) {
    return api('list').then(function (out) {
      state.members = out.members || [];
      state.records = out.records || [];
      state.discogs = !!out.discogs;
      state.tmdb = !!out.tmdb;
      state.loaded = true;
      store.set('cache', { members: state.members, records: state.records, discogs: state.discogs, tmdb: state.tmdb });
      if (state.me && !state.members.some(function (m) { return m.name === state.me; })) {
        state.me = '';
        store.del('me');
      }
      render();
    }).catch(function (err) {
      if (!quiet) toast(err.message, true);
      render();
    });
  }

  function upsertLocal(rec) {
    var i = state.records.findIndex(function (r) { return r.id === rec.id; });
    if (i >= 0) state.records[i] = rec; else state.records.push(rec);
    store.set('cache', { members: state.members, records: state.records, discogs: state.discogs, tmdb: state.tmdb });
  }
  function removeLocal(id) {
    state.records = state.records.filter(function (r) { return r.id !== id; });
    store.set('cache', { members: state.members, records: state.records, discogs: state.discogs, tmdb: state.tmdb });
  }

  /* ---------------- Routing / top level ---------------- */

  function setView(v) {
    state.view = v;
    Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-view') === v);
    });
    render();
    window.scrollTo(0, 0);
  }

  function render() {
    var tabs = document.getElementById('tabs');
    var chip = document.getElementById('meChip');
    clear(app);

    if (!API_URL) { tabs.hidden = true; chip.hidden = true; app.appendChild(renderNoConfig()); return; }
    if (!state.code) { tabs.hidden = true; chip.hidden = true; app.appendChild(renderGate()); return; }
    if (!state.loaded) {
      tabs.hidden = true; chip.hidden = true;
      app.appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), T('loading')));
      return;
    }
    if (!state.me) { tabs.hidden = true; chip.hidden = true; app.appendChild(renderWhoAreYou()); return; }

    tabs.hidden = false;
    chip.hidden = false;
    clear(chip);
    append(chip, [dot(state.me), state.me]);

    updateTabLabels();
    document.documentElement.setAttribute('data-media', state.media);
    app.appendChild(mediaSwitch());
    if (state.view === 'mine') app.appendChild(renderMine());
    else if (state.view === 'family') app.appendChild(renderFamily());
    else if (state.view === 'spin') app.appendChild(renderSpin());
    else app.appendChild(renderAdd());
  }

  function renderNoConfig() {
    return h('div', { class: 'panel' },
      h('h1', { text: 'Almost there' }),
      h('p', { text: 'This copy of Vinyl Vault isn’t connected to its Google Sheet yet. Paste the Apps Script web app URL into config.js (see SETUP.md).' }));
  }

  function renderGate() {
    var input = h('input', { type: 'password', placeholder: 'Passcode or invite link', autocomplete: 'current-password', 'aria-label': 'Family passcode or invite link' });
    var btn = h('button', { class: 'btn primary block', type: 'submit', text: 'Open the vault' });
    var form = h('form', {
      onsubmit: function (e) {
        e.preventDefault();
        var code = codeFromInput(input.value);
        if (!code) return;
        btn.disabled = true; btn.textContent = 'Checking…';
        state.code = code;
        api('ping').then(function () {
          store.set('code', code);
          state.loaded = false;
          render();
          loadAll();
        }).catch(function (err) {
          state.code = '';
          toast(err.message, true);
          btn.disabled = false; btn.textContent = 'Open the vault';
        });
      }
    }, h('div', { class: 'field' }, input), h('div', { style: 'height:12px' }), btn);
    setTimeout(function () { input.focus(); }, 50);
    return h('div', { class: 'panel' },
      h('h1', { text: 'Vinyl Vault' }),
      h('p', { text: 'The family record collection. Enter the family passcode, or paste the invite link someone texted you.' }),
      form);
  }

  /** Accept a bare passcode or a pasted invite link (…/vinyl-vault/?code=…). */
  function codeFromInput(v) {
    v = String(v || '').trim();
    var m = v.match(/[?&#]code=([^&#\s]+)/);
    if (m) { try { return decodeURIComponent(m[1].replace(/\+/g, ' ')).trim(); } catch (e) { return m[1]; } }
    return v;
  }

  function renderWhoAreYou() {
    var list = h('div', { class: 'member-list' });
    state.members.forEach(function (m) {
      var count = state.records.filter(function (r) { return r.owner === m.name; }).length;
      list.appendChild(h('button', {
        type: 'button', class: 'member-btn',
        onclick: function () { pickMe(m.name); }
      }, dot(m.name), m.name, h('small', { text: count + (count === 1 ? ' record' : ' records') })));
    });
    var nameInput = h('input', { placeholder: 'Your name', maxlength: '40', 'aria-label': 'Your name' });
    var addBtn = h('button', { class: 'btn', type: 'submit', text: 'Add me' });
    var form = h('form', {
      class: 'row',
      onsubmit: function (e) {
        e.preventDefault();
        var name = nameInput.value.trim();
        if (!name) return;
        addBtn.disabled = true;
        api('addMember', { name: name }).then(function (out) {
          state.members = out.members;
          pickMe(out.member.name);
        }).catch(function (err) { toast(err.message, true); addBtn.disabled = false; });
      }
    }, h('div', { class: 'grow' }, nameInput), addBtn);

    return h('div', { class: 'panel' },
      h('h1', { text: 'Who’s digging?' }),
      h('p', { text: state.members.length ? 'Pick your name. You can switch any time from the top bar.' : 'You’re the first one here. Add your name to start your crate.' }),
      list,
      h('div', { class: 'form-section', text: 'New to the vault?' }),
      form,
      h('div', { style: 'height:14px' }),
      h('div', { class: 'row', style: 'justify-content:center' },
        h('button', { class: 'btn ghost small', type: 'button', text: 'Invite family', onclick: openInvite }),
        h('button', { class: 'btn ghost small', type: 'button', text: 'Sign out of this device', onclick: signOut })));
  }

  function pickMe(name) {
    state.me = name;
    store.set('me', name);
    state.view = 'mine';
    setView('mine');
  }

  function signOut() {
    store.del('code'); store.del('me'); store.del('cache');
    state.code = ''; state.me = ''; state.loaded = false; state.records = []; state.members = [];
    render();
  }

  /* ---------------- Filtering / sorting ---------------- */

  function matches(r, q) {
    if (!q) return true;
    var hay = norm([r.artist, r.title, r.label, r.catno, r.year, r.variant, r.shelf, r.notes, r.owner].join(' '));
    return norm(q).split(' ').every(function (w) { return hay.indexOf(w) >= 0; });
  }

  function sortRecords(list, sort) {
    var by = {
      artist: function (a, b) {
        // Movies go A–Z by title ("The" ignored); records by artist.
        if (mediaOf(a) === 'movie' && mediaOf(b) === 'movie') return sortKeyArtist(a.title).localeCompare(sortKeyArtist(b.title)) || String(a.year).localeCompare(String(b.year));
        return sortKeyArtist(a.artist).localeCompare(sortKeyArtist(b.artist)) || String(a.year).localeCompare(String(b.year)) || a.title.localeCompare(b.title);
      },
      added: function (a, b) { return String(b.addedAt).localeCompare(String(a.addedAt)); },
      played: function (a, b) { return String(b.lastPlayed || '').localeCompare(String(a.lastPlayed || '')); },
      spins: function (a, b) { return (Number(b.spins) || 0) - (Number(a.spins) || 0) || by.artist(a, b); },
      value: function (a, b) { return (Number(b.estValue) || 0) - (Number(a.estValue) || 0) || by.artist(a, b); },
      // Fewest owners first (records never checked go last), then most wanted.
      rare: function (a, b) {
        var ha = Number(a.have) || Infinity, hb = Number(b.have) || Infinity;
        return (ha - hb) || ((Number(b.want) || 0) - (Number(a.want) || 0)) || by.artist(a, b);
      },
      year: function (a, b) { return (parseInt(a.year, 10) || 9999) - (parseInt(b.year, 10) || 9999) || by.artist(a, b); }
    };
    return list.slice().sort(by[sort] || by.artist);
  }

  function sortSelect(current, onchange) {
    var sel = h('select', { 'aria-label': 'Sort', onchange: function () { onchange(sel.value); } });
    Object.keys(SORTS).forEach(function (k) {
      if (isMovies() && VINYL_ONLY_SORTS[k]) return;
      var o = h('option', { value: k, text: 'Sort: ' + sortLabel(k) });
      if (k === current) o.selected = true;
      sel.appendChild(o);
    });
    return sel;
  }

  function searchBox(value, placeholder, oninput) {
    var input = h('input', { type: 'search', placeholder: placeholder, value: value, 'aria-label': placeholder });
    input.addEventListener('input', function () { oninput(input.value); });
    return input;
  }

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
      stat(moneyShort(value), 'est. value', 'stat-value')));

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
    var b = h('button', { type: 'button', class: 'tile', title: r.title + ' · ' + r.artist, 'aria-label': r.title + ' by ' + r.artist, onclick: function () { openDetail(r.id); } }, coverEl(r.coverUrl));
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
      h('span', { class: 'list-thumb' }, coverEl(r.coverUrl)),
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
        var b = h('button', { type: 'button', class: 'tl-cover', title: r.title + ' · ' + r.artist, 'aria-label': r.title + ' by ' + r.artist }, coverEl(r.coverUrl));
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

  function stat(big, label, cls) {
    return h('div', { class: 'stat' + (cls ? ' ' + cls : '') }, big instanceof Node ? big : h('b', { text: String(big) }), h('span', { text: label }));
  }

  function uniqueShelves(list) {
    var seen = {};
    list.forEach(function (r) { if (r.shelf) seen[r.shelf] = true; });
    return Object.keys(seen).sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); });
  }

  function coverEl(url) {
    var u = safeUrl(url);
    var c = h('div', { class: 'cover' });
    if (u) {
      var img = h('img', { src: u, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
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
        var b = h('button', { type: 'button', class: 'ov-item' + (mediaOf(r) === 'movie' ? ' poster' : ''), title: r.title + ' · ' + r.artist }, coverEl(r.coverUrl), h('span', { class: 'ov-t', text: r.title }), h('span', { class: 'ov-a', text: r.artist }));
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
      have: rel.have === undefined ? '' : rel.have, want: rel.want === undefined ? '' : rel.want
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

  function openScanner() {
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
        h('div', { class: 'review-cover' + (movie ? ' poster' : '') }, coverEl(cover)),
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
    var added = [], skipped = 0, chunks = [];
    for (var i = 0; i < recs.length; i += 100) chunks.push(recs.slice(i, i + 100));
    chunks.reduce(function (p, chunk) {
      return p.then(function () {
        return api('bulkAdd', { owner: state.me, records: chunk }).then(function (out) {
          out.records.forEach(function (r) { upsertLocal(r); added.push(r); });
          skipped += out.skipped || 0;
        });
      });
    }, Promise.resolve()).then(function () {
      state.add.review = null;
      if (state.add.imp) { state.add.imp.csv = null; state.add.imp.discogs = null; }
      setView('mine');
      var movieImport = added.length && added[0].media === 'movie';
      toast('Imported ' + added.length + (movieImport ? ' movie' : ' record') + (added.length === 1 ? '' : 's') + (skipped ? ' (' + skipped + ' skipped)' : ''));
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
    var c = coverEl(r.coverUrl);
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
          removeLocal(r.id); closeModal(); toast(movie ? 'Movie removed' : 'Record removed'); render();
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

  /* ---------------- Modal: add/edit form ---------------- */

  /* ---------------- Cover photos: pick, crop square, upload on save ---------------- */

  var COVER_OUT = 900; // pixels, square

  /* ---------------- Photo tools: find the cover, straighten it, clean it up ---------------- */

  /** Find the record cover's four corners in a photo (canvas). Returns [tl, tr, br, bl] in canvas pixels,
   *  or null if nothing convincing was found. Works on a small copy: edges → Hough lines → best square-ish quad. */
  function detectCover(srcCanvas, debug) {
    var W0 = srcCanvas.width, H0 = srcCanvas.height;
    var k = Math.min(1, 440 / Math.max(W0, H0));
    var w = Math.max(8, Math.round(W0 * k)), hgt = Math.max(8, Math.round(H0 * k));
    var c = document.createElement('canvas'); c.width = w; c.height = hgt;
    var cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(srcCanvas, 0, 0, w, hgt);
    var px = cx.getImageData(0, 0, w, hgt).data;
    var n = w * hgt, i, x, y;
    // Work per color channel (a red/blue boundary can be invisible in plain brightness), blurred to quiet texture.
    function blurred(chan) {
      var g = new Float32Array(n);
      for (i = 0; i < n; i++) g[i] = chan < 0 ? px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114 : px[i * 4 + chan];
      for (var pass = 0; pass < 2; pass++) {
        var b = new Float32Array(g); // border pixels keep their value (zeros here looked like a frame-shaped edge)
        for (y = 1; y < hgt - 1; y++) for (x = 1; x < w - 1; x++) {
          var p = y * w + x;
          b[p] = (g[p - w - 1] + g[p - w] + g[p - w + 1] + g[p - 1] + g[p] + g[p + 1] + g[p + w - 1] + g[p + w] + g[p + w + 1]) / 9;
        }
        g = b;
      }
      return g;
    }
    var chans = [blurred(0), blurred(1), blurred(2)];
    // Gradient: strongest channel wins; keep its direction (normal angle, 0..180°).
    var mag = new Float32Array(n), ang = new Float32Array(n), mags = [];
    var band = 4; // ignore the outermost pixels: no cover edge is found by the photo's own border
    for (y = band; y < hgt - band; y++) for (x = band; x < w - band; x++) {
      var p2 = y * w + x, bm = 0, bgx = 0, bgy = 0;
      for (var ch = 0; ch < 3; ch++) {
        var g2 = chans[ch];
        var gx = g2[p2 - w + 1] + 2 * g2[p2 + 1] + g2[p2 + w + 1] - g2[p2 - w - 1] - 2 * g2[p2 - 1] - g2[p2 + w - 1];
        var gy = g2[p2 + w - 1] + 2 * g2[p2 + w] + g2[p2 + w + 1] - g2[p2 - w - 1] - 2 * g2[p2 - w] - g2[p2 - w + 1];
        var m = gx * gx + gy * gy;
        if (m > bm) { bm = m; bgx = gx; bgy = gy; }
      }
      mag[p2] = Math.sqrt(bm);
      var a = Math.atan2(bgy, bgx) * 180 / Math.PI; if (a < 0) a += 180; if (a >= 180) a -= 180;
      ang[p2] = a;
      if ((x + y) % 3 === 0) mags.push(mag[p2]);
    }
    mags.sort(function (a2, b2) { return a2 - b2; });
    var p99 = mags[Math.floor(mags.length * 0.99)] || 0;
    var thr = Math.max(40, p99 * 0.3, mags[Math.floor(mags.length * 0.85)] || 0);
    var edge = new Uint8Array(n);
    for (i = 0; i < n; i++) edge[i] = mag[i] > thr ? 1 : 0;
    function angDiff(a1, b1) { var d = Math.abs(a1 - b1) % 180; return Math.min(d, 180 - d); }
    // Gradient-directed Hough: each edge pixel votes only for lines at (about) its own normal angle.
    var NT = 180, diag = Math.ceil(Math.sqrt(w * w + hgt * hgt)), NR = diag * 2 + 1;
    var acc = new Float32Array(NT * NR), cosT = new Float32Array(NT), sinT = new Float32Array(NT);
    for (var t = 0; t < NT; t++) { cosT[t] = Math.cos(t * Math.PI / NT); sinT[t] = Math.sin(t * Math.PI / NT); }
    for (y = 0; y < hgt; y++) for (x = 0; x < w; x++) {
      var e = y * w + x;
      if (!edge[e]) continue;
      var a0 = Math.round(ang[e]);
      for (var dt = -4; dt <= 4; dt++) {
        var tt = (a0 + dt + NT) % NT;
        acc[tt * NR + Math.round(x * cosT[tt] + y * sinT[tt]) + diag] += 1;
      }
    }
    var lines = [];
    for (var rep = 0; rep < 48; rep++) { // striped/lettered covers create many inner lines; keep enough to reach the outer edges
      var best = -1, bi = 0;
      for (i = 0; i < acc.length; i++) if (acc[i] > best) { best = acc[i]; bi = i; }
      if (best < Math.min(w, hgt) * 0.15) break;
      var bt = Math.floor(bi / NR), br = bi % NR - diag;
      lines.push({ t: bt, r: br, v: best });
      // Suppress only the same line (a blurred edge is ~4px wide), so a cover's outer edge right next to
      // an inner stripe or border on the art isn't swallowed by it.
      for (var d2 = -5; d2 <= 5; d2++) {
        var t2 = bt + d2, flip = 1;
        if (t2 < 0) { t2 += NT; flip = -1; } else if (t2 >= NT) { t2 -= NT; flip = -1; }
        for (var rr = -4; rr <= 4; rr++) { var r2 = flip * br + rr + diag; if (r2 >= 0 && r2 < NR) acc[t2 * NR + r2] = 0; }
      }
    }
    if (debug) debug.lines = lines.map(function (L) { return [L.t, L.r, Math.round(L.v)]; }), debug.k = k, debug.w = w, debug.h = hgt;
    if (lines.length < 4) return null;
    function inter(L1, L2) {
      var a1 = cosT[L1.t], b1 = sinT[L1.t], a2 = cosT[L2.t], b2 = sinT[L2.t], det = a1 * b2 - a2 * b1;
      if (Math.abs(det) < 1e-6) return null;
      return { x: (L1.r * b2 - L2.r * b1) / det, y: (a1 * L2.r - a2 * L1.r) / det };
    }
    /** Fraction of points along a side that sit on an edge pointing the right way (± 1px, ± 14°). */
    function support(p1, p2, coarse) {
      var len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      var normal = Math.atan2(p2.x - p1.x, -(p2.y - p1.y)) * 180 / Math.PI; if (normal < 0) normal += 180; if (normal >= 180) normal -= 180;
      var steps = coarse ? 12 : Math.max(16, Math.round(len / 1.5)), hit = 0, nx = -(p2.y - p1.y) / len, ny = (p2.x - p1.x) / len;
      for (var s2 = 0; s2 <= steps; s2++) {
        var bx = p1.x + (p2.x - p1.x) * s2 / steps, by = p1.y + (p2.y - p1.y) * s2 / steps, ok = false;
        for (var o = -2; o <= 2 && !ok; o++) {
          var xx = Math.round(bx + nx * o), yy = Math.round(by + ny * o);
          if (xx < 2 || yy < 2 || xx >= w - 2 || yy >= hgt - 2) continue;
          var q = yy * w + xx;
          if (edge[q] && angDiff(ang[q], normal) < 14) ok = true;
        }
        if (ok) hit++;
      }
      return hit / (steps + 1);
    }
    /** Support along a side's extension beyond a corner; parts outside the photo don't count. */
    function extSupport(p1, p2) {
      var inside = function (p) { return p.x > 3 && p.y > 3 && p.x < w - 3 && p.y < hgt - 3; };
      if (!inside(p1)) return 0;
      var q = p2;
      if (!inside(q)) { // clip to the photo
        for (var f = 1; f > 0.1 && !inside(q); f -= 0.1) q = { x: p1.x + (p2.x - p1.x) * f, y: p1.y + (p2.y - p1.y) * f };
        if (!inside(q) || Math.hypot(q.x - p1.x, q.y - p1.y) < 4) return 0;
      }
      // skip the first few pixels right at the corner (the perpendicular side's edge lives there)
      var len = Math.hypot(q.x - p1.x, q.y - p1.y), skip = Math.min(0.5, 4 / len);
      return support({ x: p1.x + (q.x - p1.x) * skip, y: p1.y + (q.y - p1.y) * skip }, q);
    }
    function order(pts) {
      var cxm = 0, cym = 0;
      pts.forEach(function (p3) { cxm += p3.x / 4; cym += p3.y / 4; });
      pts.sort(function (a2, b2) { return Math.atan2(a2.y - cym, a2.x - cxm) - Math.atan2(b2.y - cym, b2.x - cxm); });
      var start = 0;
      for (var j = 1; j < 4; j++) if (pts[j].x + pts[j].y < pts[start].x + pts[start].y) start = j;
      return [0, 1, 2, 3].map(function (j2) { return pts[(start + j2) % 4]; });
    }
    function area(q) {
      var a2 = 0;
      for (var j = 0; j < 4; j++) { var p3 = q[j], p4 = q[(j + 1) % 4]; a2 += p3.x * p4.y - p4.x * p3.y; }
      return Math.abs(a2) / 2;
    }
    function convex(q) {
      var sign = 0;
      for (var j = 0; j < 4; j++) {
        var a2 = q[j], b2 = q[(j + 1) % 4], c2 = q[(j + 2) % 4];
        var z = (b2.x - a2.x) * (c2.y - b2.y) - (b2.y - a2.y) * (c2.x - b2.x);
        if (Math.abs(z) < 1e-6) return false;
        if (!sign) sign = z > 0 ? 1 : -1; else if ((z > 0 ? 1 : -1) !== sign) return false;
      }
      return true;
    }
    var bestQ = null, bestScore = 0, imgArea = w * hgt, margin = Math.max(w, hgt) * 0.04;
    for (var a1 = 0; a1 < lines.length; a1++) for (var a2 = a1 + 1; a2 < lines.length; a2++) {
      var A = lines[a1], B = lines[a2];
      if (angDiff(A.t, B.t) > 22) continue;
      for (var c1 = 0; c1 < lines.length; c1++) for (var c2 = c1 + 1; c2 < lines.length; c2++) {
        if (c1 === a1 || c1 === a2 || c2 === a1 || c2 === a2 || c1 < a1) continue;
        var C = lines[c1], D = lines[c2];
        if (angDiff(C.t, D.t) > 22 || angDiff(A.t, C.t) < 55) continue;
        var pts = [inter(A, C), inter(A, D), inter(B, D), inter(B, C)];
        if (pts.some(function (p3) { return !p3 || p3.x < -margin || p3.y < -margin || p3.x > w + margin || p3.y > hgt + margin; })) continue;
        var q2 = order(pts.slice());
        if (!convex(q2)) continue;
        var ar = area(q2) / imgArea;
        if (ar < 0.1 || ar > 0.97) continue;
        // never "detect" the photo's own frame
        var fb = Math.max(w, hgt) * 0.025;
        if (q2.every(function (p3) { return (p3.x < fb || p3.x > w - fb) && (p3.y < fb || p3.y > hgt - fb); })) continue;
        var sides = [0, 1, 2, 3].map(function (j) { return Math.hypot(q2[(j + 1) % 4].x - q2[j].x, q2[(j + 1) % 4].y - q2[j].y); });
        var aspect = Math.min(sides[0] + sides[2], sides[1] + sides[3]) / Math.max(sides[0] + sides[2], sides[1] + sides[3]);
        if (aspect < 0.6) continue;
        // cheap look first (12 samples a side), full check only for promising shapes
        if ([0, 1, 2, 3].some(function (j) { return support(q2[j], q2[(j + 1) % 4], true) < 0.4; })) continue;
        var sup = [0, 1, 2, 3].map(function (j) { return support(q2[j], q2[(j + 1) % 4]); });
        var minSup = Math.min.apply(null, sup), meanSup = (sup[0] + sup[1] + sup[2] + sup[3]) / 4;
        if (minSup < 0.55) continue;
        // A real cover's edges stop at its corners. If a side's line keeps going past a corner (an inner
        // stripe meeting the cover's edge, or a patterned background), it's not the cover outline.
        var ext = 0;
        for (var j3 = 0; j3 < 4 && ext <= 0.55; j3++) {
          var P = q2[j3], Q = q2[(j3 + 1) % 4], ex = (Q.x - P.x) * 0.18, ey = (Q.y - P.y) * 0.18;
          ext = Math.max(ext, extSupport(Q, { x: Q.x + ex, y: Q.y + ey }), extSupport(P, { x: P.x - ex, y: P.y - ey }));
        }
        if (ext > 0.55) continue;
        var score = (minSup * 0.4 + meanSup * 0.6) * (1 - 0.6 * ext) * (0.4 + 0.6 * Math.sqrt(ar)) * (0.7 + 0.3 * aspect);
        if (score > bestScore) { bestScore = score; bestQ = q2; }
      }
    }
    if (!bestQ) return null;
    return bestQ.map(function (p3) { return { x: clamp(p3.x / k, 0, W0), y: clamp(p3.y / k, 0, H0) }; });
  }

  /** Homography mapping the square [0,S]² (tl,tr,br,bl) onto the quad. Returns 8 coefficients. */
  function squareToQuad(S, q) { return rectToQuad(S, S, q); }
  /** Homography from a W×H rectangle to the quad (used to straighten the photo). */
  function rectToQuad(W, H, q) {
    var src = [[0, 0], [W, 0], [W, H], [0, H]], M = [], v = [];
    for (var i = 0; i < 4; i++) {
      var x = src[i][0], y = src[i][1], X = q[i].x, Y = q[i].y;
      M.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); v.push(X);
      M.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); v.push(Y);
    }
    // Gaussian elimination with partial pivoting
    for (var col = 0; col < 8; col++) {
      var piv = col;
      for (var r = col + 1; r < 8; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      var tmp = M[col]; M[col] = M[piv]; M[piv] = tmp; var tv = v[col]; v[col] = v[piv]; v[piv] = tv;
      for (r = 0; r < 8; r++) {
        if (r === col) continue;
        var f = M[r][col] / M[col][col];
        for (var c = col; c < 8; c++) M[r][c] -= f * M[col][c];
        v[r] -= f * v[col];
      }
    }
    return v.map(function (val, i2) { return val / M[i2][i2]; });
  }

  /** Straighten the quad from the source pixels into an S×S square (bilinear sampling). */
  function warpToSquare(src, q, S) { return warpToRect(src, q, S, S); }
  /** …or into a W×H rectangle (movie cases are taller than they are wide). */
  function warpToRect(src, q, W, S) {
    var hm = rectToQuad(W, S, q), out = new ImageData(W, S), o = out.data, d = src.data, sw = src.width, sh = src.height;
    for (var y = 0; y < S; y++) for (var x = 0; x < W; x++) {
      var den = hm[6] * x + hm[7] * y + 1;
      var fx = (hm[0] * x + hm[1] * y + hm[2]) / den, fy = (hm[3] * x + hm[4] * y + hm[5]) / den;
      var x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
      x0 = clamp(x0, 0, sw - 2); y0 = clamp(y0, 0, sh - 2);
      var i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4, oi = (y * W + x) * 4;
      for (var ch = 0; ch < 3; ch++) {
        o[oi + ch] = (d[i00 + ch] * (1 - ax) + d[i10 + ch] * ax) * (1 - ay) + (d[i01 + ch] * (1 - ax) + d[i11 + ch] * ax) * ay;
      }
      o[oi + 3] = 255;
    }
    return out;
  }

  /** Clean up: per-channel levels (fixes color casts and dim/washed-out shots, with limits) + light sharpening. */
  function enhanceImage(img) {
    var d = img.data, n = img.width * img.height, ch, i;
    for (ch = 0; ch < 3; ch++) {
      var hist = new Uint32Array(256);
      for (i = 0; i < n; i++) hist[d[i * 4 + ch]]++;
      var lo = 0, hi = 255, acc = 0, cut = n * 0.006;
      while (lo < 255 && (acc += hist[lo]) < cut) lo++;
      acc = 0;
      while (hi > 0 && (acc += hist[hi]) < cut) hi--;
      if (hi - lo < 24) continue;
      var gain = Math.min(2.4, 255 / (hi - lo));
      var lut = new Uint8ClampedArray(256);
      for (var v = 0; v < 256; v++) lut[v] = (v - lo) * gain;
      for (i = 0; i < n; i++) d[i * 4 + ch] = lut[d[i * 4 + ch]];
    }
    // unsharp mask (3x3 box blur, amount 0.45)
    var w = img.width, h2 = img.height, copy = new Uint8ClampedArray(d);
    for (var y = 1; y < h2 - 1; y++) for (var x = 1; x < w - 1; x++) {
      var p = (y * w + x) * 4;
      for (ch = 0; ch < 3; ch++) {
        var s = 0;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) s += copy[p + (dy * w + dx) * 4 + ch];
        d[p + ch] = copy[p + ch] + 0.45 * (copy[p + ch] - s / 9);
      }
    }
    return img;
  }

  /** A cover editor for the add/edit form. Returns { el, pick(), hasPhoto(), commit() };
   *  commit() resolves to the URL to save ('' if removed, null if unchanged). */
  /** aspect = width / height of the finished cover: 1 for records, 0.8 for movie cases and steelbooks. */
  function coverPicker(initialUrl, aspect) {
    aspect = aspect || 1;
    var url = initialUrl || '';
    var thing = aspect === 1 ? 'record cover' : 'case';
    var src = null, srcData = null, quad = null, removed = false, enhanceOn = store.get('enhance', true), detected = false;
    var preview = h('div', { class: 'cover-edit-preview' });
    // Two inputs: one with capture opens the camera directly on phones; the other opens the photo library/files.
    var file = h('input', { type: 'file', accept: 'image/*', class: 'visually-hidden', 'aria-label': 'Choose a cover photo' });
    var cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden cam-input', 'aria-label': 'Take a cover photo' });
    var hasCamera = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
    var stage = h('canvas', { class: 'corner-stage', 'aria-label': 'Photo. Drag the four corner handles onto the corners of the ' + thing + '.' });
    var out = h('canvas', { class: 'corner-preview', width: String(Math.round(240 * aspect)), height: '240', 'aria-label': 'Preview of the straightened cover' });
    var status = h('div', { class: 'small corner-status', 'aria-live': 'polite' });
    var enh = h('input', { type: 'checkbox', 'aria-label': 'Enhance colors and sharpness' });
    enh.checked = enhanceOn;
    enh.addEventListener('change', function () { enhanceOn = enh.checked; store.set('enhance', enhanceOn); schedule(); });
    var editor = h('div', { class: 'corner-editor', hidden: true },
      stage,
      status,
      h('div', { class: 'corner-bottom' },
        h('div', { class: 'corner-preview-wrap' }, out, h('span', { class: 'small muted', text: 'Result' })),
        h('div', { class: 'corner-tools' },
          h('label', { class: 'switch' }, enh, h('span', { class: 'switch-track' }), h('span', { text: 'Enhance' })),
          h('button', { class: 'btn small', type: 'button', text: '⟳ Rotate', onclick: function () { quad = [quad[3], quad[0], quad[1], quad[2]]; schedule(); } }),
          h('button', { class: 'btn small', type: 'button', text: '↺ Auto-detect', onclick: function () { autoDetect(); schedule(); } }),
          h('button', { class: 'btn small', type: 'button', text: '⤢ Whole photo', onclick: function () { quad = fullQuad(1); setStatus('Using the whole photo. Drag the corners to trim.'); schedule(); } }),
          h('button', { class: 'btn small ghost', type: 'button', text: 'Cancel photo', onclick: function () { src = srcData = quad = null; editor.hidden = true; refresh(); } }))),
      h('p', { class: 'small muted', style: 'margin:2px 0 0', text: aspect === 1
        ? 'Tip: lay the record on a plain surface and tilt it away from lights to avoid glare. The photo is saved when you save the record.'
        : 'Tip: lay the case flat on a plain surface. Steelbooks are shiny, so tilt them away from lights. The photo is saved when you save.' }));
    var camBtn = h('button', { class: 'btn small', type: 'button', onclick: function () { cam.click(); } });
    camBtn.hidden = !hasCamera;
    var pickBtn = h('button', { class: 'btn small', type: 'button', onclick: function () { file.click(); } });
    var removeBtn = h('button', { class: 'btn small ghost danger', type: 'button', text: 'Remove cover', onclick: function () { url = ''; removed = true; src = srcData = quad = null; editor.hidden = true; refresh(); } });
    var el = h('div', { class: 'cover-edit' },
      h('div', { class: 'cover-edit-row' }, preview, h('div', { class: 'cover-edit-actions' }, camBtn, pickBtn, removeBtn, file, cam)),
      editor);

    function refresh() {
      clear(preview);
      preview.appendChild(coverEl(url));
      var has = url || src;
      camBtn.textContent = has ? '📷 Retake photo' : '📷 Take photo';
      pickBtn.textContent = hasCamera ? (has ? '🖼 Choose another' : '🖼 Choose photo') : (has ? '📷 Replace photo' : '📷 Add photo');
      removeBtn.hidden = !url || !!src;
      preview.hidden = !!src;
    }
    function setStatus(t) { status.textContent = t; }
    function fullQuad(f) {
      var mx = src.width * (1 - f) / 2, my = src.height * (1 - f) / 2;
      return [{ x: mx, y: my }, { x: src.width - mx, y: my }, { x: src.width - mx, y: src.height - my }, { x: mx, y: src.height - my }];
    }
    function autoDetect() {
      var q = null;
      try { q = detectCover(src); } catch (e) { q = null; }
      detected = !!q;
      if (q) { quad = q; setStatus('Found the cover. Drag a corner if it’s not quite right.'); }
      else {
        var hh = Math.min(src.height, src.width / aspect) * 0.8, ww = hh * aspect, cx0 = src.width / 2, cy0 = src.height / 2;
        quad = [{ x: cx0 - ww / 2, y: cy0 - hh / 2 }, { x: cx0 + ww / 2, y: cy0 - hh / 2 }, { x: cx0 + ww / 2, y: cy0 + hh / 2 }, { x: cx0 - ww / 2, y: cy0 + hh / 2 }];
        setStatus('Couldn’t spot the edges. Drag the four corners onto the ' + thing + '’s corners.');
      }
    }

    // ---- drawing ----
    var drag = -1, dragPt = null, raf = 0;
    function cssW() { return Math.round(stage.getBoundingClientRect().width) || 320; }
    function scale() { return cssW() / src.width; }
    function schedule() { if (!raf) raf = requestAnimationFrame(function () { raf = 0; drawStage(); drawPreview(); }); }
    function drawStage() {
      if (!src) return;
      var W = cssW(), Hh = Math.round(W * src.height / src.width), dpr = window.devicePixelRatio || 1;
      stage.style.height = Hh + 'px';
      if (stage.width !== Math.round(W * dpr) || stage.height !== Math.round(Hh * dpr)) { stage.width = Math.round(W * dpr); stage.height = Math.round(Hh * dpr); }
      var c = stage.getContext('2d'), k = scale();
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.drawImage(src, 0, 0, W, Hh);
      var pts = quad.map(function (p) { return { x: p.x * k, y: p.y * k }; });
      c.beginPath(); c.rect(0, 0, W, Hh);
      c.moveTo(pts[0].x, pts[0].y); for (var i = 1; i < 4; i++) c.lineTo(pts[i].x, pts[i].y); c.closePath();
      c.fillStyle = 'rgba(0,0,0,.5)'; c.fill('evenodd');
      var accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#e4572e';
      c.beginPath(); c.moveTo(pts[0].x, pts[0].y); for (i = 1; i < 4; i++) c.lineTo(pts[i].x, pts[i].y); c.closePath();
      c.lineWidth = 2.5; c.strokeStyle = accent; c.stroke();
      pts.forEach(function (p, j) {
        c.beginPath(); c.arc(p.x, p.y, j === drag ? 13 : 11, 0, Math.PI * 2);
        c.fillStyle = 'rgba(255,255,255,.92)'; c.fill(); c.lineWidth = 3; c.strokeStyle = accent; c.stroke();
      });
      // top-left marker so rotation is visible
      c.fillStyle = accent; c.font = '700 11px system-ui, sans-serif'; c.fillText('TOP', pts[0].x + 14, pts[0].y + 4);
      // magnifier while dragging (your finger hides the corner)
      if (drag >= 0 && dragPt) {
        var R = 52, zoom = 3, lx = dragPt.x < W / 2 ? W - R - 8 : R + 8, ly = R + 8, sx = quad[drag].x, sy = quad[drag].y;
        c.save(); c.beginPath(); c.arc(lx, ly, R, 0, Math.PI * 2); c.clip();
        var sr = R / (zoom * k);
        c.drawImage(src, sx - sr, sy - sr, sr * 2, sr * 2, lx - R, ly - R, R * 2, R * 2);
        c.restore();
        c.beginPath(); c.arc(lx, ly, R, 0, Math.PI * 2); c.lineWidth = 3; c.strokeStyle = '#fff'; c.stroke();
        c.beginPath(); c.moveTo(lx - 10, ly); c.lineTo(lx + 10, ly); c.moveTo(lx, ly - 10); c.lineTo(lx, ly + 10); c.lineWidth = 1.5; c.strokeStyle = accent; c.stroke();
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
    }
    function render(size) {
      var img = warpToRect(srcData, quad, Math.round(size * aspect), size);
      return enhanceOn ? enhanceImage(img) : img;
    }
    function drawPreview() { if (src) out.getContext('2d').putImageData(render(240), 0, 0); }

    // ---- corner dragging ----
    function pos(e) { var r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    stage.addEventListener('pointerdown', function (e) {
      if (!src) return;
      var p = pos(e), k = scale(), bestD = 40;
      drag = -1;
      quad.forEach(function (q, j) { var d = Math.hypot(q.x * k - p.x, q.y * k - p.y); if (d < bestD) { bestD = d; drag = j; } });
      if (drag < 0) return;
      e.preventDefault();
      stage.setPointerCapture(e.pointerId);
      dragPt = p; schedule();
    });
    stage.addEventListener('pointermove', function (e) {
      if (drag < 0) return;
      var p = pos(e), k = scale();
      dragPt = p;
      quad[drag] = { x: clamp(p.x / k, 0, src.width), y: clamp(p.y / k, 0, src.height) };
      schedule();
    });
    function endDrag() { if (drag >= 0) { drag = -1; dragPt = null; schedule(); } }
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', schedule);

    function onPicked(input) {
      var f = input.files && input.files[0];
      input.value = '';
      if (!f) return;
      if (!/^image\//.test(f.type || 'image/')) { toast('That file isn’t a photo.', true); return; }
      var objUrl = URL.createObjectURL(f);
      var im = new Image();
      im.onload = function () {
        // Work from a copy no bigger than 2000px: plenty for a 900px cover, light on phone memory.
        var k2 = Math.min(1, 2000 / Math.max(im.naturalWidth, im.naturalHeight));
        src = document.createElement('canvas');
        src.width = Math.round(im.naturalWidth * k2); src.height = Math.round(im.naturalHeight * k2);
        var sc = src.getContext('2d', { willReadFrequently: true });
        sc.drawImage(im, 0, 0, src.width, src.height);
        srcData = sc.getImageData(0, 0, src.width, src.height);
        URL.revokeObjectURL(objUrl);
        removed = false;
        editor.hidden = false; refresh();
        setStatus('Looking for the cover…');
        requestAnimationFrame(function () { autoDetect(); schedule(); });
      };
      im.onerror = function () { URL.revokeObjectURL(objUrl); toast('Couldn’t open that photo. Try a JPEG or PNG (or take a new one).', true); };
      im.src = objUrl;
    }
    file.addEventListener('change', function () { onPicked(file); });
    cam.addEventListener('change', function () { onPicked(cam); });

    function exportCover() {
      var cv = document.createElement('canvas');
      cv.width = Math.round(COVER_OUT * aspect); cv.height = COVER_OUT;
      cv.getContext('2d').putImageData(render(COVER_OUT), 0, 0);
      var q = 0.86, dataUrl = cv.toDataURL('image/jpeg', q);
      while (dataUrl.length > 1400000 && q > 0.4) { q -= 0.12; dataUrl = cv.toDataURL('image/jpeg', q); }
      return dataUrl;
    }

    refresh();
    return {
      el: el,
      pick: function () { (hasCamera ? cam : file).click(); },
      hasPhoto: function () { return !!src; },
      _debug: function () { return { quad: quad && quad.map(function (p) { return { x: Math.round(p.x), y: Math.round(p.y) }; }), detected: detected, size: src && [src.width, src.height] }; },
      commit: function () {
        if (!src) return Promise.resolve(removed ? '' : null);
        return api('uploadCover', { owner: state.me, mime: 'image/jpeg', data: exportCover() }).then(function (o) { return o.url; });
      }
    };
  }

  var MOVIE_GRADES = ['', 'New', 'Like New', 'Very Good', 'Good', 'Fair', 'Poor'];
  var MOVIE_FORMATS = ['4K UHD', '4K UHD + Blu-ray', 'Blu-ray', '3D Blu-ray', 'DVD', 'Blu-ray + DVD', 'HD DVD', 'VHS', 'LaserDisc'];
  var MOVIE_EDITIONS = ['Steelbook', 'Slipcover', 'Criterion', 'Collector’s Edition', 'Limited Edition', 'Box Set', 'Best Buy Exclusive', 'Target Exclusive', 'Walmart Exclusive', 'Numbered', 'Lenticular', 'Arrow', 'Shout! Factory', 'Vinegar Syndrome', 'Imported'];

  function openForm(id, data, opts) {
    opts = opts || {};
    var editing = !!id;
    var movie = (data.media || (editing ? 'vinyl' : state.media)) === 'movie';
    var f = {};
    function field(name, label, opts) {
      opts = opts || {};
      var el;
      if (opts.type === 'select') {
        el = h('select', { name: name });
        opts.options.forEach(function (o) {
          var opt = h('option', { value: o, text: GRADE_LABELS[o] || o });
          if (String(data[name] || '') === o) opt.selected = true;
          el.appendChild(opt);
        });
      } else if (opts.type === 'textarea') {
        el = h('textarea', { name: name });
        el.value = data[name] || '';
      } else {
        el = h('input', { name: name, type: opts.type || 'text', inputmode: opts.inputmode, list: opts.list, placeholder: opts.placeholder || '', step: opts.step, min: opts.min });
        el.value = (data[name] === undefined || data[name] === null) ? '' : data[name];
      }
      if (opts.type === 'checkbox') {
        el = h('input', { name: name, type: 'checkbox' });
        el.checked = data[name] === 'yes';
        f[name] = el;
        return h('label', { class: 'field check-field' + (opts.span ? ' span-all' : '') }, el, h('span', { text: label }));
      }
      f[name] = el;
      return h('div', { class: 'field' + (opts.span ? ' span-all' : '') }, h('label', { text: label }), el);
    }

    var shelves = uniqueShelves(myRecords());
    var datalist = h('datalist', { id: 'shelfList' }, shelves.map(function (s) { return h('option', { value: s }); }));
    var dupes = ownersOf(data, id);
    var cover = coverPicker(data.coverUrl, movie ? 0.8 : 1);
    window.__vvCover = cover; // inspected by tests
    window.__vvDetect = detectCover;
    var addLabel = movie ? 'Add to my shelf' : 'Add to my crate';
    var saveBtn = h('button', { class: 'btn primary', type: 'submit', text: editing ? 'Save changes' : addLabel });

    var form = h('form', {
      onsubmit: function (e) {
        e.preventDefault();
        var rec = {};
        Object.keys(f).forEach(function (k) { rec[k] = f[k].type === 'checkbox' ? (f[k].checked ? 'yes' : '') : f[k].value.trim(); });
        if (movie) {
          if (!rec.title) { toast('A title is required.', true); return; }
          rec.media = 'movie';
          ['tmdbId', 'runtime', 'genres'].forEach(function (k) { rec[k] = data[k] || ''; });
        } else {
          if (!rec.artist || !rec.title) { toast('Artist and title are required.', true); return; }
          rec.discogsId = data.discogsId || '';
          rec.tracklist = data.tracklist || '';
          if (data.have !== undefined && data.have !== '') { rec.have = data.have; rec.want = data.want; }
        }
        if (!editing) rec.valueUpdated = data.valueUpdated || '';
        else if (String(rec.estValue) !== String(data.estValue === undefined ? '' : data.estValue)) rec.valueUpdated = new Date().toISOString();
        saveBtn.disabled = true; saveBtn.textContent = cover.hasPhoto() ? 'Uploading photo…' : 'Saving…';
        var call = cover.commit().then(function (coverUrl) {
          if (coverUrl !== null) { rec.coverUrl = coverUrl; f.coverUrl.value = coverUrl; }
          saveBtn.textContent = 'Saving…';
          return editing ? api('update', { owner: state.me, id: id, record: rec }) : api('add', { owner: state.me, record: rec });
        });
        call.then(function (out) {
          upsertLocal(out.record);
          toast(editing ? 'Saved' : (movie ? 'Added to your shelf' : 'Added to your crate'));
          if (!editing) { state.add.results = null; state.add.q = ''; state.add.upc = null; }
          openDetail(out.record.id);
          if (!editing) setView('mine'); else render();
        }).catch(function (err) { toast(err.message, true); saveBtn.disabled = false; saveBtn.textContent = editing ? 'Save changes' : addLabel; });
      }
    },
      h('div', { class: 'modal-head' },
        h('h2', { text: editing ? (movie ? 'Edit movie' : 'Edit record') : addLabel }),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
      dupes.length ? h('div', { class: 'notice warn', text: 'Heads up: already owned by ' + dupes.join(', ') + '.' }) : null,
      h('div', { class: 'form-section', text: movie ? 'Cover / case photo' : 'Cover' }),
      cover.el,
      movie ? movieFields() : recordFields(),
      h('div', { class: 'form-section', text: 'Your copy' }),
      h('div', { class: 'form-grid' },
        movie ? field('mediaGrade', 'Disc condition', { type: 'select', options: MOVIE_GRADES }) : field('mediaGrade', 'Media grade', { type: 'select', options: GRADES }),
        movie ? field('sleeveGrade', 'Case / steelbook condition', { type: 'select', options: MOVIE_GRADES }) : field('sleeveGrade', 'Sleeve grade', { type: 'select', options: GRADES }),
        movie ? field('sealed', 'Still sealed', { type: 'checkbox', span: true }) : null,
        field('shelf', movie ? 'Shelf' : 'Shelf / crate', { list: 'shelfList', placeholder: movie ? 'e.g. Media room, top' : 'e.g. Living room A' }),
        field('pricePaid', 'Price paid ($)', { type: 'number', inputmode: 'decimal', step: '0.01', min: '0' }),
        field('estValue', 'Est. value ($)', { type: 'number', inputmode: 'decimal', step: '0.01', min: '0' }),
        field('coverUrl', 'Cover image URL (optional)', { type: 'url', placeholder: 'https://… (or use Add photo above)' }),
        field('notes', 'Notes', { type: 'textarea', span: true })),
      movie ? h('p', { class: 'muted small', text: 'There’s no price lookup for movies, so Est. value is whatever you type (eBay sold listings are a good guide for steelbooks).' }) : null,
      data.discogsId && !movie ? h('p', { class: 'muted small', text: 'Est. value starts at the lowest current Discogs listing, which isn’t the same as what copies actually sell for. Adjust it if you know better.' }) : null,
      datalist,
      h('datalist', { id: 'formatList' }, MOVIE_FORMATS.map(function (s2) { return h('option', { value: s2 }); })),
      h('div', { class: 'actions' }, saveBtn, h('button', { class: 'btn ghost', type: 'button', text: 'Cancel', onclick: closeModal })));

    showModal(form);
    // Opened from "Add cover photo": go straight to the camera on phones, files on computers (must happen inside the same tap).
    if (opts.pickPhoto) cover.pick();
    else setTimeout(function () { (movie ? (data.title ? f.format : f.title) : (data.artist ? f.mediaGrade : f.artist)).focus(); }, 50);

    function recordFields() {
      return [h('div', { class: 'form-section', text: 'The record' }),
        h('div', { class: 'form-grid' },
          field('artist', 'Artist *'), field('title', 'Title *'),
          field('year', 'Year', { inputmode: 'numeric' }), field('label', 'Label'),
          field('catno', 'Catalog #'), field('country', 'Country'),
          field('format', 'Format', { span: true, placeholder: 'LP, Album, Reissue, 180g' }),
          field('variant', 'Variant / pressing', { span: true, placeholder: 'e.g. red marble, 1st pressing, signed' }))];
    }
    function movieFields() {
      var ed = field('variant', 'Edition', { span: true, placeholder: 'e.g. Steelbook, Best Buy Exclusive' });
      // Tap a chip to add/remove that edition word.
      var chips = h('div', { class: 'chips edition-chips' }, MOVIE_EDITIONS.map(function (e) {
        var on = function () { return f.variant.value.split(/\s*,\s*/).indexOf(e) >= 0; };
        var b = h('button', { type: 'button', class: 'chip text-only' + (on() ? ' active' : ''), text: e, onclick: function () {
          var parts = f.variant.value.split(/\s*,\s*/).filter(Boolean);
          parts = on() ? parts.filter(function (x) { return x !== e; }) : parts.concat(e);
          f.variant.value = parts.join(', '); b.classList.toggle('active', on());
        } });
        return b;
      }));
      return [h('div', { class: 'form-section', text: 'The movie' }),
        h('div', { class: 'form-grid' },
          field('title', 'Title *', { span: true }),
          field('year', 'Year', { inputmode: 'numeric' }), field('artist', 'Director'),
          field('format', 'Format', { list: 'formatList', placeholder: '4K UHD, Blu-ray, DVD…' }), field('label', 'Studio / distributor', { placeholder: 'e.g. Arrow, Criterion, Warner' }),
          field('country', 'Region', { placeholder: 'A, B, Region-free' }), field('barcode', 'Barcode (UPC)', { inputmode: 'numeric' }),
          ed, h('div', { class: 'span-all' }, chips))];
    }
  }

  /* ---------------- Invite link ---------------- */

  function inviteLink() {
    return location.origin + location.pathname + '?code=' + encodeURIComponent(state.code);
  }

  function openInvite() {
    var link = inviteLink();
    var input = h('input', { readonly: true, 'aria-label': 'Invite link' });
    input.value = link;
    input.addEventListener('focus', function () { input.select(); });
    var copyBtn = h('button', { class: 'btn primary', type: 'button', text: 'Copy link' });
    copyBtn.addEventListener('click', function () {
      function done() { copyBtn.textContent = 'Copied!'; toast('Invite link copied'); }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link).then(done, function () { input.focus(); input.select(); toast('Press and hold the link to copy it.'); });
      } else {
        input.focus(); input.select();
        try { if (document.execCommand('copy')) done(); } catch (e) { toast('Press and hold the link to copy it.'); }
      }
    });
    var actions = h('div', { class: 'actions' }, copyBtn);
    if (navigator.share) {
      actions.appendChild(h('button', { class: 'btn', type: 'button', text: 'Share…', onclick: function () {
        navigator.share({ title: 'Vinyl Vault', text: 'Our family vinyl collection. Tap to get in:', url: link }).catch(function () { /* cancelled */ });
      } }));
    }
    actions.appendChild(h('button', { class: 'btn ghost', type: 'button', text: 'Close', onclick: closeModal }));
    showModal(h('div', null,
      h('div', { class: 'modal-head' },
        h('h2', { text: 'Invite family' }),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
      h('p', { class: 'muted', style: 'margin-top:0', text: 'Text this link to family. Opening it signs their device in automatically, so they never type the passcode. Then they pick their name or tap \u201cAdd me.\u201d' }),
      input,
      h('p', { class: 'muted small', text: 'The link contains the passcode, so only send it to family. If it ever leaks, change FAMILY_CODE in the Apps Script settings and send a new link.' }),
      h('p', { class: 'muted small', text: 'iPhone tip: if someone adds Vinyl Vault to their home screen and it asks for the passcode, they can paste this same link into the passcode box.' }),
      actions));
  }

  /* ---------------- CSV export ---------------- */

  function exportCsv() {
    var cols = isMovies()
      ? ['title', 'year', 'artist', 'format', 'variant', 'label', 'country', 'barcode', 'sealed', 'mediaGrade', 'sleeveGrade',
        'shelf', 'pricePaid', 'estValue', 'spins', 'lastPlayed', 'addedAt', 'runtime', 'genres', 'notes', 'tmdbId']
      : ['artist', 'title', 'year', 'label', 'catno', 'country', 'format', 'variant', 'mediaGrade', 'sleeveGrade',
        'shelf', 'pricePaid', 'estValue', 'have', 'want', 'spins', 'lastPlayed', 'addedAt', 'notes', 'discogsId'];
    var heads = isMovies() ? { artist: 'director', label: 'studio', country: 'region', variant: 'edition', mediaGrade: 'discCondition', sleeveGrade: 'caseCondition', spins: 'watches', lastPlayed: 'lastWatched' } : {};
    function cell(v) {
      var s = v === null || v === undefined ? '' : String(v);
      if (/^[=+\-@]/.test(s) && !/^-?\d/.test(s)) s = "'" + s;
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    var lines = [cols.map(function (c) { return heads[c] || c; }).join(',')].concat(sortRecords(myRecords(), isMovies() ? 'title' : 'artist').map(function (r) {
      return cols.map(function (c) { return cell(r[c]); }).join(',');
    }));
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = h('a', { href: URL.createObjectURL(blob), download: L('vinyl-vault-', 'movie-shelf-') + state.me.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.csv' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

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
    var u = safeUrl(url);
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

  /* ---------------- Wiring ---------------- */

  applyTheme(store.get('theme', DEFAULT_THEME));
  document.getElementById('themeBtn').addEventListener('click', openThemePicker);
  document.getElementById('meChip').addEventListener('click', function () { state.me = ''; store.del('me'); render(); });
  Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (b) {
    b.addEventListener('click', function () { setView(b.getAttribute('data-view')); });
  });

  var resizeT = null;
  window.addEventListener('resize', function () { clearTimeout(resizeT); resizeT = setTimeout(function () { if (state.relayout && document.body.contains(document.querySelector('.flow-stage'))) state.relayout(); }, 120); });

  window.VinylVault = { version: APP_VERSION };

  // Boot: show cached data instantly, then refresh from the Sheet.
  if (API_URL && state.code) {
    var cache = store.get('cache', null);
    if (cache && cache.records) {
      state.members = cache.members || []; state.records = cache.records; state.discogs = !!cache.discogs; state.tmdb = !!cache.tmdb; state.loaded = true;
    }
    render();
    loadAll(!!cache);
  } else {
    render();
  }
})();
