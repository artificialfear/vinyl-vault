/* Vinyl Vault — Core: constants, state, DOM helpers, API, routing, filtering and sorting.
 * All js/*.js files share one global scope (plain scripts, no build step). index.html loads them in order;
 * see HANDOFF.md "Code layout". Never innerHTML with data. */
'use strict';

var APP_VERSION = '1.13.3';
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

// Saves get a fresh id per call so the server can ignore a resent copy of the same request (1.13.3).
var ONCE_ACTIONS = { addMember: 1, add: 1, update: 1, delete: 1, restore: 1, spin: 1, unspin: 1 };

function newReqId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}

function api(action, data) {
  var body = Object.assign({ action: action, code: state.code }, data || {});
  if (ONCE_ACTIONS[action]) body.reqId = newReqId();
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
    state.offline = false;
    store.set('cache', { members: state.members, records: state.records, discogs: state.discogs, tmdb: state.tmdb });
    if (state.me && !state.members.some(function (m) { return m.name === state.me; })) {
      state.me = '';
      store.del('me');
    }
    render();
  }).catch(function (err) {
    // No signal: keep showing what's saved on this device (1.13.0).
    if (/reach the server/.test(err.message) || navigator.onLine === false) { state.offline = true; if (!quiet && !state.loaded) toast(err.message, true); }
    else if (!quiet) toast(err.message, true);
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
  if (state.offline) app.appendChild(offlineBanner());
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
