/* Vinyl Vault — Add/edit form, invite link, CSV export.
 * All js/*.js files share one global scope (plain scripts, no build step). index.html loads them in order;
 * see HANDOFF.md "Code layout". Never innerHTML with data. */
'use strict';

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
        if (data.barcode) rec.barcode = data.barcode;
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
