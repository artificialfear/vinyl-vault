/* Vinyl Vault — family vinyl collection tracker
 * Frontend for GitHub Pages. Talks to the Apps Script web app in config.js.
 */
(function () {
  'use strict';

  var APP_VERSION = '1.2.0';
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
    add: { q: '', results: null, searching: false }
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
      app.appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), 'Loading the crates…'));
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
    var input = h('input', { type: 'password', placeholder: 'Family passcode', autocomplete: 'current-password', 'aria-label': 'Family passcode' });
    var btn = h('button', { class: 'btn primary block', type: 'submit', text: 'Open the vault' });
    var form = h('form', {
      onsubmit: function (e) {
        e.preventDefault();
        var code = input.value.trim();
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
      h('p', { text: 'The family record collection. Enter the family passcode to get in.' }),
      form);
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
      stat(mine.length, mine.length === 1 ? 'record' : 'records'),
      stat(spins, 'total spins'),
      stat(moneyShort(paid), 'paid'),
      stat(moneyShort(value), 'est. value')));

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
      h('button', { class: 'btn', type: 'button', text: 'Export CSV', onclick: exportCsv, disabled: !mine.length }),
      h('button', { class: 'btn', type: 'button', text: 'Invite family', onclick: openInvite })));
    wrap.appendChild(grid);

    function drawGrid() {
      clear(grid);
      var list = mine.filter(function (r) { return matches(r, state.mine.q) && (!state.mine.shelf || r.shelf === state.mine.shelf); });
      if (!mine.length) {
        grid.appendChild(h('div', { class: 'empty' }, h('b', { text: 'Your crate is empty' }), 'Tap “+ Add” to drop in your first record.',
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

  function stat(big, label) { return h('div', { class: 'stat' }, h('b', { text: String(big) }), h('span', { text: label })); }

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
    if (!showOwner && r.shelf) tags.push(h('span', { class: 'tag', text: r.shelf }));
    if (!showOwner && Number(r.spins)) tags.push(h('span', { class: 'tag', text: r.spins + ' spin' + (Number(r.spins) === 1 ? '' : 's') }));
    return h('button', { type: 'button', class: 'card', onclick: function () { openDetail(r.id); } },
      coverEl(r.coverUrl),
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
      if (!state.records.length) { grid.appendChild(h('div', { class: 'empty' }, h('b', { text: 'No records yet' }), 'Once anyone adds a record, it shows up here.')); return; }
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

  function renderAdd() {
    var wrap = h('div', { style: 'max-width:760px;margin:0 auto' });
    var input = h('input', { type: 'search', placeholder: 'Artist, album, or catalog number', value: state.add.q, 'aria-label': 'Search Discogs' });
    var btn = h('button', { class: 'btn primary', type: 'submit', text: 'Search' });
    var results = h('div', { class: 'results' });

    wrap.appendChild(h('h2', { text: 'Add a record', style: 'margin:4px 0 4px' }));
    wrap.appendChild(h('p', { class: 'muted', style: 'margin:0 0 14px',
      text: state.discogs ? 'Search Discogs and pick your exact pressing. Cover art, tracklist and the current lowest price fill in for you.' : 'Discogs lookups aren’t turned on yet, so enter records by hand for now.' }));

    if (state.discogs) {
      wrap.appendChild(h('form', {
        class: 'row',
        onsubmit: function (e) {
          e.preventDefault();
          var q = input.value.trim();
          if (!q) return;
          state.add.q = q; state.add.searching = true; drawResults();
          btn.disabled = true;
          api('discogsSearch', { q: q }).then(function (out) {
            state.add.results = out.results;
          }).catch(function (err) {
            toast(err.message, true);
          }).then(function () { state.add.searching = false; btn.disabled = false; drawResults(); });
        }
      }, h('div', { class: 'grow' }, input), btn));
    }
    wrap.appendChild(h('div', { style: 'margin-top:10px' },
      h('button', { class: 'btn', type: 'button', text: 'Enter manually', onclick: function () { openForm(null, {}); } })));
    wrap.appendChild(results);

    function drawResults() {
      clear(results);
      if (state.add.searching) { results.appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), 'Searching Discogs…')); return; }
      if (!state.add.results) return;
      if (!state.add.results.length) {
        results.appendChild(h('div', { class: 'empty', text: 'No vinyl releases found. Try fewer words, or enter it manually.' }));
        return;
      }
      state.add.results.forEach(function (r) {
        var sub = [r.year, r.label, r.catno, r.country].filter(Boolean).join(' · ');
        var owned = ownersOf({ discogsId: r.discogsId });
        results.appendChild(h('button', { type: 'button', class: 'result', onclick: function () { pickRelease(r); } },
          coverEl(r.thumb),
          h('div', null,
            h('div', { class: 'r-title', text: r.title }),
            h('div', { class: 'r-sub', text: sub }),
            r.format ? h('div', { class: 'r-sub', text: r.format }) : null,
            owned.length ? h('div', { class: 'r-sub', style: 'color:var(--accent);font-weight:600', text: 'Owned by ' + owned.join(', ') }) : null)));
      });
    }
    drawResults();
    if (state.discogs && !state.add.results) setTimeout(function () { input.focus(); }, 50);
    return wrap;
  }

  function pickRelease(r) {
    showModal(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), 'Pulling release details…'));
    api('discogsRelease', { discogsId: r.discogsId }).then(function (out) {
      var rel = out.release;
      openForm(null, {
        artist: rel.artist, title: rel.title, year: rel.year, label: rel.label, catno: rel.catno,
        country: rel.country, format: rel.format, discogsId: rel.discogsId,
        coverUrl: rel.coverUrl || r.cover, tracklist: rel.tracklist,
        estValue: rel.lowestPrice === '' ? '' : rel.lowestPrice,
        valueUpdated: rel.lowestPrice === '' ? '' : new Date().toISOString()
      });
    }).catch(function (err) { closeModal(); toast(err.message, true); });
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
    clear(modalBody);
    modalBody.appendChild(content);
    if (!modal.open) { if (modal.showModal) modal.showModal(); else modal.setAttribute('open', ''); }
  }
  function closeModal() {
    state.openId = null;
    var t = document.getElementById('toast');
    if (t.parentNode === modal) document.body.appendChild(t);
    if (modal.open) { if (modal.close) modal.close(); else modal.removeAttribute('open'); } }
  modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });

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
      var spinBtn = h('button', { class: 'btn primary', type: 'button', text: '▶ Spin it' });
      spinBtn.addEventListener('click', function () {
        spinBtn.disabled = true;
        api('spin', { owner: state.me, id: r.id }).then(function (out) {
          upsertLocal(out.record);
          toast('Spin logged. Enjoy!', false, { label: 'Undo', fn: function () { undoSpin(r.id); } });
          openDetail(r.id); render();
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

  /* ---------------- Theme + wiring ---------------- */

  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f6f1e7' : '#16130f');
    document.getElementById('themeBtn').textContent = t === 'light' ? '☾' : '☀';
  }
  applyTheme(store.get('theme', 'dark'));
  document.getElementById('themeBtn').addEventListener('click', function () {
    var next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    store.set('theme', next); applyTheme(next);
  });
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
