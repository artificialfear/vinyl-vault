/* Vinyl Vault — "Do we own it?" in-store check (1.13.0). Works offline against barcodes saved on records.
 * All js/*.js files share one global scope (plain scripts, no build step). index.html loads them in order;
 * see HANDOFF.md "Code layout". Never innerHTML with data. */
'use strict';

/** Barcodes are compared on their digits without leading zeros, so UPC-A (12 digits) and EAN-13 (0 + 12) match. */
function barcodeKey(s) { return String(s || '').replace(/\D/g, '').replace(/^0+/, ''); }

function uniq(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }

/** "You own" / "Dad owns" / "You and Dad own" (verb = ['own', 'owns'] or ['have', 'has']). */
function whoPhrase(names, verb) {
  names = uniq(names);
  var you = names.indexOf(state.me) >= 0, others = names.filter(function (n) { return n !== state.me; });
  var list = (you ? ['You'] : []).concat(others);
  var who = list.length > 1 ? list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1] : list[0];
  return who + ' ' + (list.length === 1 && !you ? verb[1] : verb[0]);
}

function openCheck() {
  var input = h('input', { inputmode: 'numeric', placeholder: 'Type the barcode numbers', 'aria-label': 'Barcode number' });
  var q = h('input', { type: 'search', placeholder: L('Or type an artist or album', 'Or type a movie title'), 'aria-label': 'Search the family collection' });
  var found = h('div', { class: 'check-local' });
  q.addEventListener('input', function () {
    clear(found);
    var t = q.value.trim();
    if (t.length < 2) return;
    var hits = mediaRecords().filter(function (r) { return matches(r, t); }).slice(0, 12);
    if (!hits.length) { found.appendChild(h('div', { class: 'small muted', style: 'margin-top:8px', text: 'Nobody in the family has anything matching “' + t + '”.' })); return; }
    hits.forEach(function (r) { found.appendChild(checkRow(r)); });
  });
  showModal(h('div', { class: 'check' },
    h('div', { class: 'modal-head' }, h('div', null, h('h2', { text: 'Do we own it?' }), h('div', { class: 'sub', text: 'Checks everyone’s ' + L('records', 'movies') + '. Nothing gets added.' })),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
    h('button', { class: 'btn primary block scan-btn', type: 'button', onclick: function () { openScanner(checkBarcode); } }, h('span', { 'aria-hidden': 'true', text: '▥ ' }), 'Scan a barcode'),
    h('form', { class: 'row check-code', style: 'margin-top:10px', onsubmit: function (e) { e.preventDefault(); if (input.value.replace(/\D/g, '').length >= 8) checkBarcode(input.value); } },
      h('div', { class: 'grow' }, input), h('button', { class: 'btn', type: 'submit', text: 'Check' })),
    h('div', { style: 'margin-top:14px' }, q), found));
}

function checkRow(r, note) {
  var b = h('button', { type: 'button', class: 'check-row' + (mediaOf(r) === 'movie' ? ' poster' : '') },
    coverEl(r.coverUrl, 'xs'),
    h('span', { class: 'check-row-main' }, h('span', { class: 'r-title', text: r.title }),
      h('span', { class: 'r-sub', text: [r.artist, r.year, mediaOf(r) === 'movie' ? r.format : r.label, r.variant].filter(Boolean).join(' · ') }),
      note ? h('span', { class: 'r-sub', text: note }) : null),
    h('span', { class: 'check-owner' }, dot(r.owner), r.owner === state.me ? 'You' : r.owner));
  b.addEventListener('click', function () { openDetail(r.id); });
  return b;
}

/** Scan result: exact barcode match first (works offline), then an online lookup for other pressings/editions. */
function checkBarcode(code) {
  var digits = String(code || '').replace(/\D/g, ''), key = barcodeKey(digits);
  var exact = state.records.filter(function (r) { return r.barcode && barcodeKey(r.barcode) === key; });
  var box = h('div', { class: 'check-result' }, h('div', { class: 'loading' }, h('span', { class: 'spinner' }), 'Checking ' + digits + '…'));
  showModal(h('div', null,
    h('div', { class: 'modal-head' }, h('div', null, h('h2', { text: 'Do we own it?' }), h('div', { class: 'sub', text: 'Barcode ' + digits })),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
    box,
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', text: '▥ Scan another', onclick: function () { openScanner(checkBarcode); } }),
      h('button', { class: 'btn ghost', type: 'button', text: 'Done', onclick: closeModal }))));

  function verdict(kind, title, sub) {
    return h('div', { class: 'verdict verdict-' + kind }, h('b', { text: title }), sub ? h('div', { class: 'small', text: sub }) : null);
  }
  function show(online, product, related, note) {
    clear(box);
    if (product) box.appendChild(h('div', { class: 'check-product' }, product));
    if (exact.length) {
      var movieExact = mediaOf(exact[0]) === 'movie';
      box.appendChild(verdict('own', '✅ ' + whoPhrase(exact.map(function (r) { return r.owner; }), ['own', 'owns']) + ' this exact ' + (movieExact ? 'edition' : 'pressing'),
        exact.length > 1 ? exact.length + ' copies in the family' : ''));
      exact.forEach(function (r) { box.appendChild(checkRow(r)); });
    }
    var others = related.filter(function (r) { return exact.indexOf(r) < 0; });
    if (others.length) {
      var what = isMovies() ? 'this movie in another edition' : 'a different pressing';
      box.appendChild(verdict(exact.length ? 'info' : 'other', (exact.length ? 'Also: ' : '🔁 ') + whoPhrase(others.map(function (r) { return r.owner; }), ['have', 'has']) + ' ' + what, note || ''));
      others.forEach(function (r) { box.appendChild(checkRow(r)); });
    }
    if (!exact.length && !others.length) {
      box.appendChild(verdict('none', online ? '🆕 Nobody in the family has it' : '🤷 No saved match',
        online ? '' : 'No signal, so only barcodes saved in the app were checked. ' + L('Records', 'Movies') + ' added without a barcode won’t match; try typing the title instead.'));
      if (online) box.appendChild(h('button', { class: 'btn', type: 'button', text: '+ Add it to my ' + L('crate', 'shelf'), onclick: function () {
        closeModal(); state.add.method = 'scan'; setView('add'); runSearch('barcode', digits);
      } }));
    }
    if (!online && (exact.length || others.length)) box.appendChild(h('p', { class: 'small muted', text: 'No signal: this used barcodes saved in the app.' }));
  }

  if (state.offline || navigator.onLine === false || !(isMovies() || state.discogs)) { show(false, null, []); return; }
  if (isMovies()) {
    api('upcLookup', { upc: digits }).then(function (out) {
      var t = out.results && out.results[0];
      var rel = t ? mediaRecords().filter(function (r) { return r.tmdbId === t.tmdbId; }) : [];
      var note = '';
      if (rel.length && out.format) {
        var have = uniq(rel.map(function (r) { return r.format; }).filter(Boolean));
        if (have.length && have.indexOf(out.format) < 0) {
          note = 'Owned as ' + have.join(' / ') + '. This one is ' + out.format +
            (/4k|uhd/i.test(out.format) && !have.some(function (f) { return /4k|uhd/i.test(f); }) ? ': an upgrade.' : '.');
        }
        if (out.edition) note += (note ? ' ' : '') + 'Edition: ' + out.edition + '.';
      }
      show(true, out.found ? h('span', null, h('b', { text: out.product }), out.studio ? ' · ' + out.studio : '') : h('span', { class: 'muted', text: 'Not in the product database.' }), rel, note);
    }).catch(function () { show(false, null, []); });
  } else {
    api('discogsSearch', { q: digits, mode: 'barcode' }).then(function (out) {
      var res = out.results || [];
      var ids = {}, names = {};
      res.forEach(function (x) { ids[x.discogsId] = true; names[norm(x.artist) + '|' + norm(x.album)] = true; });
      exact = exact.concat(mediaRecords().filter(function (r) { return r.discogsId && ids[r.discogsId] && exact.indexOf(r) < 0; }));
      var rel = mediaRecords().filter(function (r) { return exact.indexOf(r) < 0 && names[norm(r.artist) + '|' + norm(r.title)]; });
      var top = res[0];
      show(true, top ? h('span', null, h('b', { text: top.album || top.title }), ' · ' + [top.artist, top.year, top.label, top.country].filter(Boolean).join(' · '))
        : h('span', { class: 'muted', text: 'Not on Discogs.' }), rel);
    }).catch(function () { show(false, null, []); });
  }
}
