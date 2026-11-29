/* Vinyl Vault — family vinyl collection tracker
 * Frontend for GitHub Pages. Talks to the Apps Script web app in config.js.
 */
(function () {
  'use strict';

  var APP_VERSION = '1.5.0';
  var API_URL = (window.VV_CONFIG && window.VV_CONFIG.API_URL) || '';
  var GRADES = ['', 'M', 'NM', 'VG+', 'VG', 'G+', 'G', 'F', 'P', 'Sealed', 'Generic', 'No Cover'];
  var GRADE_LABELS = { '': '—', M: 'M (Mint)', NM: 'NM (Near Mint)', 'VG+': 'VG+ (Very Good Plus)', VG: 'VG (Very Good)',
    'G+': 'G+ (Good Plus)', G: 'G (Good)', F: 'F (Fair)', P: 'P (Poor)', Sealed: 'Sealed', Generic: 'Generic sleeve', 'No Cover': 'No cover' };
  var SORTS = {
    artist: 'Artist A–Z', added: 'Recently added', played: 'Recently played',
    spins: 'Most played', value: 'Value (high → low)', year: 'Year (old → new)'
  };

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

  var state = {
    code: store.get('code', ''),
    me: store.get('me', ''),
    members: [],
    records: [],
    discogs: false,
    loaded: false,
    view: 'mine',
    mine: { q: '', sort: store.get('sortMine', 'artist'), shelf: '' },
    family: { q: '', sort: 'artist', member: '' },
    add: { method: store.get('addMethod', 'search'), q: '', results: null, searching: false, quick: store.get('quickAdd', false) },
    bulk: null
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
    toast._t = setTimeout(function () { t.className = ''; }, action ? 10000 : (isError ? 4500 : 2500));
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
      state.loaded = true;
      store.set('cache', { members: state.members, records: state.records, discogs: state.discogs });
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
    store.set('cache', { members: state.members, records: state.records, discogs: state.discogs });
  }
  function removeLocal(id) {
    state.records = state.records.filter(function (r) { return r.id !== id; });
    store.set('cache', { members: state.members, records: state.records, discogs: state.discogs });
  }

  /* ---------------- Routing / top level ---------------- */

  function setView(v) {
    if (state.view !== v) glitch();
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

    if (state.view === 'mine') app.appendChild(renderMine());
    else if (state.view === 'family') app.appendChild(renderFamily());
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
      artist: function (a, b) { return sortKeyArtist(a.artist).localeCompare(sortKeyArtist(b.artist)) || String(a.year).localeCompare(String(b.year)) || a.title.localeCompare(b.title); },
      added: function (a, b) { return String(b.addedAt).localeCompare(String(a.addedAt)); },
      played: function (a, b) { return String(b.lastPlayed || '').localeCompare(String(a.lastPlayed || '')); },
      spins: function (a, b) { return (Number(b.spins) || 0) - (Number(a.spins) || 0) || by.artist(a, b); },
      value: function (a, b) { return (Number(b.estValue) || 0) - (Number(a.estValue) || 0); },
      year: function (a, b) { return (parseInt(a.year, 10) || 9999) - (parseInt(b.year, 10) || 9999) || by.artist(a, b); }
    };
    return list.slice().sort(by[sort] || by.artist);
  }

  function sortSelect(current, onchange) {
    var sel = h('select', { 'aria-label': 'Sort', onchange: function () { onchange(sel.value); } });
    Object.keys(SORTS).forEach(function (k) {
      var o = h('option', { value: k, text: 'Sort: ' + SORTS[k] });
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

  function myRecords() { return state.records.filter(function (r) { return r.owner === state.me; }); }

  function renderMine() {
    var mine = myRecords();
    var wrap = h('div');

    var spins = 0, paid = 0, value = 0;
    mine.forEach(function (r) { spins += Number(r.spins) || 0; paid += Number(r.pricePaid) || 0; value += Number(r.estValue) || 0; });
    wrap.appendChild(h('div', { class: 'stats' },
      stat(counterEl(mine.length), mine.length === 1 ? T('countLabel').replace(/s(\b| )/, '$1') : T('countLabel'), 'stat-count'),
      stat(spins, 'total spins', 'stat-spins'),
      stat(moneyShort(paid), 'paid', 'stat-paid'),
      stat(moneyShort(value), 'est. value', 'stat-value')));

    var shelves = uniqueShelves(mine);
    var grid = h('div');
    var shelfSel = h('select', { 'aria-label': 'Shelf', onchange: function () { state.mine.shelf = shelfSel.value; drawGrid(); } },
      h('option', { value: '', text: 'All shelves' }),
      shelves.map(function (s) { var o = h('option', { value: s, text: s }); if (s === state.mine.shelf) o.selected = true; return o; }));

    wrap.appendChild(h('div', { class: 'toolbar' },
      searchBox(state.mine.q, 'Search my crate', function (v) { state.mine.q = v; drawGrid(); }),
      shelves.length ? shelfSel : null,
      sortSelect(state.mine.sort, function (v) { state.mine.sort = v; store.set('sortMine', v); drawGrid(); }),
      h('button', { class: 'btn', type: 'button', text: '⟳', title: 'Refresh', 'aria-label': 'Refresh', onclick: function () { loadAll().then(function () { toast('Up to date'); }); } }),
      h('button', { class: 'btn', type: 'button', text: 'More…', onclick: openMore })));
    wrap.appendChild(grid);

    function drawGrid() {
      clear(grid);
      var list = mine.filter(function (r) { return matches(r, state.mine.q) && (!state.mine.shelf || r.shelf === state.mine.shelf); });
      if (!mine.length) {
        grid.appendChild(h('div', { class: 'empty no-signal' }, h('b', { text: T('emptyTitle') }), T('emptyBody'),
          h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', text: '+ Add a record', onclick: function () { setView('add'); } }))));
        return;
      }
      if (!list.length) { grid.appendChild(h('div', { class: 'empty', text: 'No records match that search.' })); return; }
      var g = h('div', { class: 'grid' });
      sortRecords(list, state.mine.sort).forEach(function (r) { g.appendChild(card(r, false)); });
      grid.appendChild(g);
    }
    drawGrid();
    return wrap;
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

  function card(r, showOwner) {
    var tags = [];
    if (showOwner) tags.push(h('span', { class: 'tag owner', style: 'background:' + cssColor(memberColor(r.owner)), text: r.owner }));
    if (r.year) tags.push(h('span', { class: 'tag', text: r.year }));
    if (r.mediaGrade) tags.push(h('span', { class: 'tag', text: r.mediaGrade }));
    if (!showOwner && r.shelf) tags.push(h('span', { class: 'tag shelf', text: r.shelf }));
    if (!showOwner && Number(r.spins)) tags.push(h('span', { class: 'tag', text: r.spins + ' spin' + (Number(r.spins) === 1 ? '' : 's') }));
    var cover = coverEl(r.coverUrl);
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
      }, 'Everyone ', h('small', { text: String(state.records.length) })));
      state.members.forEach(function (m) {
        var n = state.records.filter(function (r) { return r.owner === m.name; }).length;
        chips.appendChild(h('button', {
          type: 'button', class: 'chip' + (state.family.member === m.name ? ' active' : ''),
          onclick: function () { state.family.member = m.name; drawChips(); drawGrid(); }
        }, dot(m.name), m.name, h('small', { text: String(n) })));
      });
    }

    function drawGrid() {
      clear(grid);
      var list = state.records.filter(function (r) {
        return (!state.family.member || r.owner === state.family.member) && matches(r, state.family.q);
      });
      if (!state.records.length) { grid.appendChild(h('div', { class: 'empty no-signal' }, h('b', { text: T('familyEmptyTitle') }), 'Once anyone adds a record, it shows up here.')); return; }
      if (!list.length) {
        grid.appendChild(h('div', { class: 'empty' }, h('b', { text: 'Nobody has that one' }),
          state.family.q ? 'No one in the family owns a record matching “' + state.family.q + '”.' : 'This crate is empty.'));
        return;
      }
      var g = h('div', { class: 'grid' });
      sortRecords(list, state.family.sort).forEach(function (r) { g.appendChild(card(r, !state.family.member)); });
      grid.appendChild(g);
    }

    wrap.appendChild(h('div', { class: 'toolbar' },
      searchBox(state.family.q, 'Who has it? Search every crate', function (v) { state.family.q = v; drawGrid(); }),
      sortSelect(state.family.sort, function (v) { state.family.sort = v; drawGrid(); })));
    wrap.appendChild(chips);
    wrap.appendChild(grid);
    drawChips();
    drawGrid();
    return wrap;
  }

  /* ---------------- Add ---------------- */

  var ADD_METHODS = [
    { id: 'search', label: 'Search' },
    { id: 'scan', label: 'Scan' },
    { id: 'catno', label: 'Catalog #' },
    { id: 'import', label: 'Import' }
  ];

  function quickDefaults() { return store.get('quickDefaults', { shelf: '', mediaGrade: '', sleeveGrade: '' }); }

  function renderAdd() {
    var A = state.add;
    if (!state.discogs && A.method !== 'import') A.method = 'import';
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

    if (state.discogs) {
      var seg = h('div', { class: 'seg', role: 'tablist' });
      ADD_METHODS.forEach(function (m) {
        seg.appendChild(h('button', {
          type: 'button', role: 'tab', class: 'seg-btn' + (A.method === m.id ? ' active' : ''), 'aria-selected': A.method === m.id ? 'true' : 'false',
          text: m.label, onclick: function () { if (A.method !== m.id) { A.method = m.id; store.set('addMethod', m.id); A.results = null; A.message = ''; render(); } }
        }));
      });
      wrap.appendChild(seg);
    } else {
      wrap.appendChild(h('div', { class: 'notice', text: 'Discogs lookups aren’t turned on, so search and scanning are off. You can still import a list or enter records by hand.' }));
    }

    if (A.method === 'search') wrap.appendChild(searchForm('q', 'Artist, album, or both', 'Search Discogs and pick your exact pressing.'));
    else if (A.method === 'catno') wrap.appendChild(searchForm('catno', 'e.g. SHVL 804', 'Use the catalog number printed on the spine or the center label. It’s the best way to find older records with no barcode.'));
    else if (A.method === 'scan') wrap.appendChild(renderScanPanel());
    else wrap.appendChild(renderImport());

    if (A.method !== 'import') {
      wrap.appendChild(h('div', { style: 'margin-top:10px' },
        h('button', { class: 'btn ghost small', type: 'button', text: 'Can’t find it? Enter manually', onclick: function () { openForm(null, A.quick ? quickDefaults() : {}); } })));
      wrap.appendChild(renderResults());
    }

    if (A.autoScan && A.method === 'scan') { A.autoScan = false; setTimeout(openScanner, 150); }
    return wrap;
  }

  function renderQuickDefaults() {
    var d = quickDefaults();
    function save() { store.set('quickDefaults', d); }
    var shelf = h('input', { list: 'quickShelfList', placeholder: 'Default shelf (optional)', 'aria-label': 'Default shelf', value: d.shelf || '' });
    shelf.addEventListener('input', function () { d.shelf = shelf.value.trim(); save(); });
    function gradeSel(key, label) {
      var sel = h('select', { 'aria-label': label });
      GRADES.forEach(function (g) {
        var o = h('option', { value: g, text: g ? label + ': ' + g : label + ': —' });
        if ((d[key] || '') === g) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () { d[key] = sel.value; save(); });
      return sel;
    }
    return h('div', { class: 'quick-bar' },
      h('div', { class: 'small muted', text: 'Quick-add is on: tapping a result adds it right away with these defaults. A unique barcode match is added automatically.' }),
      h('div', { class: 'quick-fields' }, shelf, gradeSel('mediaGrade', 'Media'), gradeSel('sleeveGrade', 'Sleeve')),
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
      h('p', { class: 'muted small', style: 'margin:4px 0 10px', text: 'Point your camera at the barcode on the back cover. Most records from the early ’80s on have one; older ones usually don’t, so use Catalog # for those.' }),
      h('button', { class: 'btn primary block scan-btn', type: 'button', onclick: openScanner }, h('span', { 'aria-hidden': 'true', text: '▥ ' }), 'Open camera'),
      h('form', { class: 'row', style: 'margin-top:10px', onsubmit: function (e) { e.preventDefault(); runSearch('barcode', digits.value); } },
        h('div', { class: 'grow' }, digits), h('button', { class: 'btn', type: 'submit', text: 'Look up' })));
  }

  function runSearch(mode, q) {
    var A = state.add;
    if (!q || A.searching) return;
    A.q = q; A.lastMode = mode; A.searching = true; A.message = ''; A.results = null;
    render();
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

  function renderResults() {
    var A = state.add;
    var box = h('div', { class: 'results' });
    if (A.searching) { box.appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), 'Searching Discogs…')); return box; }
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
      valueUpdated: rel.lowestPrice === '' ? '' : new Date().toISOString()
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
    if (!force && ownersOf({ discogsId: r.discogsId }).indexOf('you') >= 0) {
      toast('Already in your crate: ' + (r.album || r.title), false, { label: 'Add anyway', fn: function () { quickAdd(r, true); } });
      return;
    }
    A.busy = true;
    toast('Adding ' + (r.album || r.title) + '…');
    api('discogsRelease', { discogsId: r.discogsId }).then(function (out) {
      var rec = releaseToRecord(out.release, r);
      var d = quickDefaults();
      rec.shelf = d.shelf || ''; rec.mediaGrade = d.mediaGrade || ''; rec.sleeveGrade = d.sleeveGrade || '';
      return api('add', { owner: state.me, record: rec });
    }).then(function (out) {
      upsertLocal(out.record);
      A.results = null; A.message = ''; A.q = '';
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
    var video = h('video', { playsinline: true, muted: true, autoplay: true, 'aria-label': 'Camera preview' });
    var status = h('div', { class: 'scan-status', text: 'Starting camera…' });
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
      h('div', { class: 'scan-view' }, video, h('div', { class: 'scan-guide', 'aria-hidden': 'true' }, h('div', { class: 'scan-line' }))),
      status,
      h('p', { class: 'muted small', text: 'Hold the barcode flat inside the box, about 6 inches away. Turn on more light if it struggles.' })));

    var stream = null;
    Promise.all([loadZxing(), navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } })]).then(function (res) {
      var ZX = res[0];
      stream = res[1];
      if (done) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      video.srcObject = stream;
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
        var w = video.videoWidth, hgt = video.videoHeight;
        if (canvas.width !== w || canvas.height !== hgt) { canvas.width = w; canvas.height = hgt; }
        ctx2d.drawImage(video, 0, 0, w, hgt);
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
      return video.play().catch(function () { /* autoplay attribute covers it */ }).then(tick);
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

  function renderCsvImport(I) {
    var C = I.csv || (I.csv = { rows: null });
    var wrap = h('div');
    if (C.rows) {
      return renderReview(C.rows, {
        key: 'csv', intro: C.rows.length + ' records from your list.' + (C.headerless ? ' No header row found, so columns were read as artist, title.' : ''),
        canMatch: state.discogs, onBack: function () { I.csv = null; render(); }
      });
    }
    var area = h('textarea', { rows: '8', placeholder: 'Artist, Title\nPink Floyd, Animals\nFleetwood Mac, Rumours\n\nOr paste straight from a spreadsheet.', 'aria-label': 'Paste your list' });
    var file = h('input', { type: 'file', accept: '.csv,.tsv,.txt,text/csv,text/plain', 'aria-label': 'Choose a CSV file' });
    function load(text) {
      var res = rowsToRecords(parseDelimited(text));
      if (!res.records.length) { toast('Couldn’t find any artist/title rows in that list.', true); return; }
      C.rows = res.records.map(function (rec) { return { rec: rec, include: true, match: rec.discogsId ? 'id' : null }; });
      C.headerless = res.headerless;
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
    var mine = {};
    myRecords().forEach(function (r) { if (r.discogsId) mine[r.discogsId] = true; mine[norm(r.artist) + '|' + norm(r.title)] = true; });
    rows.forEach(function (row) {
      if (row.dupChecked) return;
      row.dupChecked = true;
      row.dup = !!((row.rec.discogsId && mine[row.rec.discogsId]) || mine[norm(row.rec.artist) + '|' + norm(row.rec.title)]);
      if (row.dup) row.include = false;
    });
    var included = rows.filter(function (r) { return r.include; }).length;
    var dups = rows.filter(function (r) { return r.dup; }).length;
    var needMatch = opts.canMatch && rows.some(function (r) { return !r.match; });
    var wrap = h('div');

    wrap.appendChild(h('div', { class: 'review-head' },
      h('div', null, h('b', { text: opts.intro }),
        dups ? h('div', { class: 'small muted', text: dups + ' look like records already in your crate and are unchecked.' }) : null),
      h('button', { class: 'btn ghost small', type: 'button', text: '← Start over', onclick: function () { state.add.review = null; opts.onBack(); } })));

    if (R.matching) {
      wrap.appendChild(progressBar(R.matched, rows.length, 'Matching with Discogs: ' + R.matched + ' of ' + rows.length + '…'));
      wrap.appendChild(h('button', { class: 'btn ghost small', type: 'button', text: 'Stop matching', onclick: function () { R.stop = true; } }));
    } else if (needMatch) {
      wrap.appendChild(h('div', { class: 'notice' },
        'Match these to Discogs to get covers, exact pressings and values. It takes about a second per record (~' + Math.max(1, Math.ceil(rows.filter(function (r) { return !r.match; }).length / 50)) + ' min). ',
        h('button', { class: 'btn primary small', type: 'button', text: 'Match with Discogs', onclick: function () { matchRows(R); } })));
    }

    var shelf = h('input', { list: 'importShelfList', placeholder: 'Shelf (optional)', value: R.shelf, 'aria-label': 'Shelf for imported records' });
    shelf.addEventListener('input', function () { R.shelf = shelf.value.trim(); });
    var importBtn = h('button', { class: 'btn primary', type: 'button', text: R.importing ? 'Importing…' : 'Import ' + included + ' record' + (included === 1 ? '' : 's'), disabled: !included || R.importing || R.matching });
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
      var cover = (cand && cand.thumb) || rec.coverUrl || '';
      var detail = cand ? [cand.year, cand.label, cand.catno, cand.country].filter(Boolean).join(' · ') : [rec.year, rec.label, rec.catno].filter(Boolean).join(' · ');
      var matchEl = null;
      if (row.candidates && row.candidates.length) {
        matchEl = h('select', { class: 'match-select', 'aria-label': 'Discogs match for ' + rec.title });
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
        matchEl = h('div', { class: 'small muted', text: 'No Discogs match, will be added as typed' });
      } else if (row.match === 'id') {
        matchEl = h('div', { class: 'small muted', text: 'Discogs release #' + rec.discogsId });
      }
      list.appendChild(h('div', { class: 'review-row' + (row.include ? '' : ' off') },
        h('label', { class: 'review-check' }, cb),
        h('div', { class: 'review-cover' }, coverEl(cover)),
        h('div', { class: 'review-main' },
          h('div', { class: 'r-title', text: rec.title }),
          h('div', { class: 'r-sub', text: rec.artist + (detail ? ' · ' + detail : '') }),
          row.dup ? h('div', { class: 'small', style: 'color:var(--accent);font-weight:600', text: 'Already in your crate' }) : null,
          matchEl)));
    });
    wrap.appendChild(list);
    return wrap;
  }

  function matchRows(R) {
    R.matching = true; R.stop = false; R.matched = R.rows.filter(function (r) { return r.match; }).length;
    render();
    var todo = R.rows.filter(function (r) { return !r.match; });
    var i = 0;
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
      toast('Imported ' + added.length + ' record' + (added.length === 1 ? '' : 's') + (skipped ? ' (' + skipped + ' skipped)' : ''));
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

  function startBulkUpdate(ids, label) {
    if (state.bulk && state.bulk.running) { toast('An update is already running.'); return; }
    var B = state.bulk = { ids: ids, i: 0, ok: 0, failed: 0, running: true, stop: false, label: label };
    drawBulkBar();
    function step() {
      if (B.stop || B.i >= B.ids.length) return Promise.resolve();
      var id = B.ids[B.i];
      return discogsCall('refreshValue', { owner: state.me, id: id }).then(function (out) {
        upsertLocal(out.record); B.ok++;
      }).catch(function (err) {
        if (/passcode/i.test(err.message)) { B.stop = true; return; }
        B.failed++;
      }).then(function () {
        B.i++;
        drawBulkBar();
        if (B.i % 10 === 0 && state.view !== 'add' && !modal.open) render();
        return sleep(1000).then(step);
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
    var label = B.running ? B.label + ': ' + B.i + ' of ' + B.ids.length + ' (about ' + Math.max(1, Math.ceil((B.ids.length - B.i) * 1.8 / 60)) + ' min left)' : 'Finished: ' + B.ok + ' updated';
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
    if (state.discogs) {
      items.push(item('Fill in missing details', missing.length + ' record' + (missing.length === 1 ? ' is' : 's are') + ' missing a cover, tracklist or value. About ' + Math.max(1, Math.ceil(missing.length * 1.8 / 60)) + ' min.',
        function () { startBulkUpdate(missing.map(function (r) { return r.id; }), 'Filling in details'); }, !missing.length));
      items.push(item('Update all values', 'Refresh the Discogs price for all ' + linked.length + ' linked records. About ' + Math.max(1, Math.ceil(linked.length * 1.8 / 60)) + ' min.',
        function () { startBulkUpdate(linked.map(function (r) { return r.id; }), 'Updating values'); }, !linked.length));
    }
    items.push(item('Export CSV', 'Download your crate as a spreadsheet file.', exportCsv, !mine.length));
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
      if (r.id === excludeId) return;
      var same = (rec.discogsId && r.discogsId === rec.discogsId) ||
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
    if (state.stopScanner) state.stopScanner();
    var t = document.getElementById('toast');
    if (t.parentNode === modal) document.body.appendChild(t);
    if (modal.open) { if (modal.close) modal.close(); else modal.removeAttribute('open'); } }
  modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
  // Esc closes the dialog natively; make sure the camera stops and the toast comes back out.
  modal.addEventListener('close', function () {
    if (state.stopScanner) state.stopScanner();
    state.openId = null;
    var t = document.getElementById('toast');
    if (t.parentNode === modal) document.body.appendChild(t);
  });

  function findRec(id) { return state.records.filter(function (r) { return r.id === id; })[0]; }

  function openDetail(id) {
    var r = findRec(id);
    if (!r) return;
    var mine = r.owner === state.me;
    state.openId = id;
    var kv = h('dl', { class: 'kv' });
    function row(k, v) { if (v === '' || v === null || v === undefined) return; kv.appendChild(h('dt', { text: k })); kv.appendChild(h('dd', { text: String(v) })); }
    if (!mine) row('Owner', r.owner);
    row('Year', r.year);
    row('Label', [r.label, r.catno].filter(Boolean).join(' · '));
    row('Country', r.country);
    row('Format', r.format);
    row('Variant', r.variant);
    row('Media', r.mediaGrade ? GRADE_LABELS[r.mediaGrade] || r.mediaGrade : '');
    row('Sleeve', r.sleeveGrade ? GRADE_LABELS[r.sleeveGrade] || r.sleeveGrade : '');
    row('Shelf', r.shelf);
    row('Paid', money(r.pricePaid));
    row('Est. value', r.estValue !== '' ? money(r.estValue) + (r.valueUpdated ? ' (as of ' + niceDate(r.valueUpdated) + ')' : '') : '');
    row('Spins', Number(r.spins) ? r.spins + (r.lastPlayed ? ' · last ' + niceDate(r.lastPlayed) : '') : '0');
    row('Added', niceDate(r.addedAt));
    row('Notes', r.notes);

    var others = ownersOf(r, r.id).filter(function (n) { return n !== 'you' || !mine; });
    var tracks = parseTracks(r.tracklist);

    var actions = h('div', { class: 'actions' });
    if (mine) {
      var spinBtn = h('button', { class: 'btn primary spin-btn', type: 'button', text: T('spin') });
      spinBtn.addEventListener('click', function () {
        spinBtn.disabled = true;
        api('spin', { owner: state.me, id: r.id }).then(function (out) {
          upsertLocal(out.record);
          closeModal();
          render();
          openNowPlaying(out.record);
        }).catch(function (err) { toast(err.message, true); spinBtn.disabled = false; });
      });
      actions.appendChild(spinBtn);
      actions.appendChild(h('button', { class: 'btn', type: 'button', text: 'Edit', onclick: function () { openForm(r.id, r); } }));
      if (r.discogsId && state.discogs) {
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
          removeLocal(r.id); closeModal(); toast('Record removed'); render();
        }).catch(function (err) { toast(err.message, true); delBtn.disabled = false; });
      });
      actions.appendChild(delBtn);
    }
    if (r.discogsId) {
      actions.appendChild(h('a', { class: 'btn ghost', href: 'https://www.discogs.com/release/' + encodeURIComponent(r.discogsId), target: '_blank', rel: 'noopener', text: 'View on Discogs ↗' }));
    }

    showModal(h('div', null,
      h('div', { class: 'modal-head' },
        h('div', null, h('h2', { text: r.title }), h('div', { class: 'sub', text: r.artist })),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
      h('div', { class: 'detail' },
        coverEl(r.coverUrl),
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
      toast('Spin undone');
      if (state.openId === id && modal.open) openDetail(id);
      render();
    }).catch(function (err) { toast(err.message, true); });
  }

  function parseTracks(s) {
    if (!s) return [];
    try { var a = JSON.parse(s); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }

  /* ---------------- Modal: add/edit form ---------------- */

  function openForm(id, data) {
    var editing = !!id;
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
      f[name] = el;
      return h('div', { class: 'field' + (opts.span ? ' span-all' : '') }, h('label', { text: label }), el);
    }

    var shelves = uniqueShelves(myRecords());
    var datalist = h('datalist', { id: 'shelfList' }, shelves.map(function (s) { return h('option', { value: s }); }));
    var dupes = ownersOf(data, id);
    var saveBtn = h('button', { class: 'btn primary', type: 'submit', text: editing ? 'Save changes' : 'Add to my crate' });

    var form = h('form', {
      onsubmit: function (e) {
        e.preventDefault();
        var rec = {};
        Object.keys(f).forEach(function (k) { rec[k] = f[k].value.trim(); });
        if (!rec.artist || !rec.title) { toast('Artist and title are required.', true); return; }
        rec.discogsId = data.discogsId || '';
        rec.tracklist = data.tracklist || '';
        if (!editing) rec.valueUpdated = data.valueUpdated || '';
        else if (String(rec.estValue) !== String(data.estValue === undefined ? '' : data.estValue)) rec.valueUpdated = new Date().toISOString();
        saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
        var call = editing ? api('update', { owner: state.me, id: id, record: rec }) : api('add', { owner: state.me, record: rec });
        call.then(function (out) {
          upsertLocal(out.record);
          toast(editing ? 'Saved' : 'Added to your crate');
          if (!editing) { state.add.results = null; state.add.q = ''; }
          openDetail(out.record.id);
          if (!editing) setView('mine'); else render();
        }).catch(function (err) { toast(err.message, true); saveBtn.disabled = false; saveBtn.textContent = editing ? 'Save changes' : 'Add to my crate'; });
      }
    },
      h('div', { class: 'modal-head' },
        h('h2', { text: editing ? 'Edit record' : 'Add to my crate' }),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
      dupes.length ? h('div', { class: 'notice warn', text: 'Heads up: already owned by ' + dupes.join(', ') + '.' }) : null,
      data.coverUrl ? h('div', { style: 'width:120px;margin-bottom:8px' }, coverEl(data.coverUrl)) : null,
      h('div', { class: 'form-section', text: 'The record' }),
      h('div', { class: 'form-grid' },
        field('artist', 'Artist *'), field('title', 'Title *'),
        field('year', 'Year', { inputmode: 'numeric' }), field('label', 'Label'),
        field('catno', 'Catalog #'), field('country', 'Country'),
        field('format', 'Format', { span: true, placeholder: 'LP, Album, Reissue, 180g' }),
        field('variant', 'Variant / pressing', { span: true, placeholder: 'e.g. red marble, 1st pressing, signed' })),
      h('div', { class: 'form-section', text: 'Your copy' }),
      h('div', { class: 'form-grid' },
        field('mediaGrade', 'Media grade', { type: 'select', options: GRADES }),
        field('sleeveGrade', 'Sleeve grade', { type: 'select', options: GRADES }),
        field('shelf', 'Shelf / crate', { list: 'shelfList', placeholder: 'e.g. Living room A' }),
        field('pricePaid', 'Price paid ($)', { type: 'number', inputmode: 'decimal', step: '0.01', min: '0' }),
        field('estValue', 'Est. value ($)', { type: 'number', inputmode: 'decimal', step: '0.01', min: '0' }),
        field('coverUrl', 'Cover image URL', { type: 'url', placeholder: 'https://…' }),
        field('notes', 'Notes', { type: 'textarea', span: true })),
      data.discogsId ? h('p', { class: 'muted small', text: 'Est. value starts at the lowest current Discogs listing, which isn’t the same as what copies actually sell for. Adjust it if you know better.' }) : null,
      datalist,
      h('div', { class: 'actions' }, saveBtn, h('button', { class: 'btn ghost', type: 'button', text: 'Cancel', onclick: closeModal })));

    showModal(form);
    setTimeout(function () { (data.artist ? f.mediaGrade : f.artist).focus(); }, 50);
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
    var cols = ['artist', 'title', 'year', 'label', 'catno', 'country', 'format', 'variant', 'mediaGrade', 'sleeveGrade',
      'shelf', 'pricePaid', 'estValue', 'spins', 'lastPlayed', 'addedAt', 'notes', 'discogsId'];
    function cell(v) {
      var s = v === null || v === undefined ? '' : String(v);
      if (/^[=+\-@]/.test(s) && !/^-?\d/.test(s)) s = "'" + s;
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    var lines = [cols.join(',')].concat(sortRecords(myRecords(), 'artist').map(function (r) {
      return cols.map(function (c) { return cell(r[c]); }).join(',');
    }));
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = h('a', { href: URL.createObjectURL(blob), download: 'vinyl-vault-' + state.me.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.csv' });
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
      name: 'VHS Rental', desc: 'Late-night video store. Scanlines, tracking glitches, Be Kind Rewind.', color: '#120B2E',
      swatch: ['#120B2E', '#FF2E88', '#00E5FF', '#FF8A00'], counter: 4, glitch: true, rec: true, np: 'vhs',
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
      swatch: ['#0d0221', '#ff2a6d', '#05d9e8', '#f9c80e'], glitch: true, np: 'synth',
      copy: { spin: '▶ PLAY', undo: 'Undo', loading: 'Booting up…', emptyTitle: 'Grid offline', emptyBody: 'No signal on the grid. Tap “+ Add” to light it up.',
        nowPlaying: 'Now playing', done: 'Done', familyEmptyTitle: 'Grid offline', addTitle: 'Add records', countLabel: 'records' }
    }
  };
  var THEME_ORDER = ['vhs', 'hifi', 'crate', 'mixtape', 'synthwave', 'dark', 'light'];

  function themeId() { var t = document.documentElement.getAttribute('data-theme'); return THEMES[t] ? t : 'dark'; }
  function theme() { return THEMES[themeId()]; }
  function T(key) { var c = theme().copy; return c[key] !== undefined ? c[key] : COPY[key]; }
  function reducedMotion() { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }

  function applyTheme(t) {
    if (!THEMES[t]) t = 'dark';
    document.documentElement.setAttribute('data-theme', t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEMES[t].color);
  }

  function setTheme(t) {
    store.set('theme', t);
    applyTheme(t);
    glitch();
    render();
  }

  function glitch() {
    if (!theme().glitch || reducedMotion()) return;
    document.body.classList.remove('glitching');
    void document.body.offsetWidth; // restart the animation
    document.body.classList.add('glitching');
    clearTimeout(glitch._t);
    glitch._t = setTimeout(function () { document.body.classList.remove('glitching'); }, 380);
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
          h('div', { class: 'theme-info' }, h('b', { text: th.name }), h('span', { class: 'small muted', text: th.desc })));
        grid.appendChild(btn);
      });
    }
    draw();
    showModal(h('div', null,
      h('div', { class: 'modal-head' },
        h('div', null, h('h2', { text: 'Pick a theme' }), h('div', { class: 'sub small', text: 'Just for this device. Everyone in the family can pick their own.' })),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
      grid,
      reducedMotion() ? h('p', { class: 'small muted', text: 'Your device asks for reduced motion, so flicker and glitch effects are turned off.' }) : null));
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
    var stage = buildStage(theme().np, r);
    var undoBtn = h('button', { class: 'btn', type: 'button', text: T('undo') });
    undoBtn.addEventListener('click', function () { closeNowPlaying(); undoSpin(r.id); });
    var box = h('div', { class: 'np-box' },
      h('div', { class: 'np-kicker', text: T('nowPlaying') }),
      stage,
      h('div', { class: 'np-info' }, h('div', { class: 'np-title', text: r.title }), h('div', { class: 'np-artist', text: r.artist })),
      h('div', { class: 'np-meta small', text: 'Spin #' + r.spins + (r.mediaGrade ? ' · ' + r.mediaGrade : '') }),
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
    glitch();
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

  applyTheme(store.get('theme', 'dark'));
  document.getElementById('themeBtn').addEventListener('click', openThemePicker);
  document.getElementById('meChip').addEventListener('click', function () { state.me = ''; store.del('me'); render(); });
  Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (b) {
    b.addEventListener('click', function () { setView(b.getAttribute('data-view')); });
  });

  window.VinylVault = { version: APP_VERSION };

  // Boot: show cached data instantly, then refresh from the Sheet.
  if (API_URL && state.code) {
    var cache = store.get('cache', null);
    if (cache && cache.records) {
      state.members = cache.members || []; state.records = cache.records; state.discogs = !!cache.discogs; state.loaded = true;
    }
    render();
    loadAll(!!cache);
  } else {
    render();
  }
})();
