/**
 * Vinyl Vault — Apps Script backend
 * Bound to the "Vinyl Vault" Google Sheet. Deployed as a web app
 * (Execute as: Me, Who has access: Anyone). The GitHub Pages frontend
 * POSTs JSON here as text/plain (no CORS preflight).
 *
 * Script Properties (Project Settings > Script Properties):
 *   FAMILY_CODE    – shared family passcode (required)
 *   DISCOGS_TOKEN  – Discogs personal access token (optional; enables search/value lookups)
 *   COVERS_FOLDER_ID – set automatically: the Drive folder holding uploaded cover photos
 *
 * Sheets (created by setup()):
 *   Records – one row per record, owned by one family member
 *   Members – family members (name, color)
 *   Plays   – listening log (one row per spin)
 */

var VV_VERSION = '1.5.1';

var SHEETS = {
  records: {
    name: 'Records',
    headers: ['id', 'owner', 'artist', 'title', 'year', 'label', 'catno', 'country', 'format',
      'variant', 'discogsId', 'coverUrl', 'tracklist', 'mediaGrade', 'sleeveGrade', 'notes',
      'pricePaid', 'estValue', 'valueUpdated', 'shelf', 'spins', 'lastPlayed', 'addedAt', 'updatedAt']
  },
  members: { name: 'Members', headers: ['name', 'color', 'addedAt'] },
  plays: { name: 'Plays', headers: ['recordId', 'owner', 'playedAt'] }
};

var NUMERIC_FIELDS = { pricePaid: true, estValue: true, spins: true };

// Fields the client may set on add/update. Everything else is server-controlled.
var EDITABLE_FIELDS = ['artist', 'title', 'year', 'label', 'catno', 'country', 'format', 'variant',
  'discogsId', 'coverUrl', 'tracklist', 'mediaGrade', 'sleeveGrade', 'notes', 'pricePaid',
  'estValue', 'valueUpdated', 'shelf'];

var GRADES = ['', 'M', 'NM', 'VG+', 'VG', 'G+', 'G', 'F', 'P', 'Sealed', 'Generic', 'No Cover'];

var MEMBER_COLORS = ['#e4572e', '#2e86ab', '#7a9e3f', '#a23b72', '#f2a541', '#3d5a80', '#c1666b', '#4a7c59'];

var MAX_TEXT = 2000;          // per-field cap
var MAX_TRACKLIST = 20000;    // tracklist JSON cap

/* ------------------------------------------------------------------ */
/* Entry points                                                         */
/* ------------------------------------------------------------------ */

function doGet() {
  return json_({ ok: true, app: 'Vinyl Vault', version: VV_VERSION });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'Bad request.' });
  }
  try {
    return json_(handle_(req));
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function handle_(req) {
  var props = PropertiesService.getScriptProperties();
  var familyCode = props.getProperty('FAMILY_CODE');
  if (!familyCode) throw new Error('Server not set up: add FAMILY_CODE in Script Properties.');
  if (String(req.code || '') !== String(familyCode)) {
    return { ok: false, error: 'Wrong family passcode.', authError: true };
  }

  switch (req.action) {
    case 'ping':
      return { ok: true, version: VV_VERSION, discogs: !!props.getProperty('DISCOGS_TOKEN') };
    case 'list':
      return { ok: true, members: readMembers_(), records: readRecords_(), discogs: !!props.getProperty('DISCOGS_TOKEN') };
    case 'addMember':
      return withLock_(function () { return addMember_(req.name); });
    case 'add':
      return withLock_(function () { return addRecord_(req.owner, req.record); });
    case 'bulkAdd':
      return withLock_(function () { return bulkAdd_(req.owner, req.records); });
    case 'update':
      return withLock_(function () { return updateRecord_(req.owner, req.id, req.record); });
    case 'uploadCover':
      return uploadCover_(req.owner, req.data, req.mime);
    case 'delete':
      return withLock_(function () { return deleteRecord_(req.owner, req.id); });
    case 'spin':
      return withLock_(function () { return spinRecord_(req.owner, req.id); });
    case 'myPlays':
      return { ok: true, plays: myPlays_(req.owner) };
    case 'unspin':
      return withLock_(function () { return unspinRecord_(req.owner, req.id); });
    case 'discogsSearch':
      return { ok: true, results: discogsSearch_(req.q, req.mode, req.fields) };
    case 'discogsCollection':
      return discogsCollection_(req.username, req.page);
    case 'discogsRelease':
      return { ok: true, release: discogsRelease_(req.discogsId) };
    case 'refreshValue':
      return refreshValue_(req.owner, req.id);
    default:
      throw new Error('Unknown action.');
  }
}

/* ------------------------------------------------------------------ */
/* Setup                                                                */
/* ------------------------------------------------------------------ */

/** Run once from the editor: creates/repairs the three tabs. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEETS).forEach(function (key) {
    var def = SHEETS[key];
    var sh = ss.getSheetByName(def.name) || ss.insertSheet(def.name);
    sh.getRange(1, 1, 1, def.headers.length).setValues([def.headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    // Plain-text format so Sheets never turns catalog numbers, years or ISO dates into dates.
    sh.getRange(1, 1, sh.getMaxRows(), def.headers.length).setNumberFormat('@');
  });
  var blank = ss.getSheetByName('Sheet1');
  if (blank && ss.getSheets().length > 3 && blank.getLastRow() === 0) ss.deleteSheet(blank);
}

/* ------------------------------------------------------------------ */
/* Members                                                              */
/* ------------------------------------------------------------------ */

function readMembers_() {
  return readTable_('members').map(function (m) {
    return { name: unescape_(m.name), color: String(m.color || '#888888') };
  }).filter(function (m) { return m.name; });
}

function addMember_(rawName) {
  var name = cleanText_(rawName, 40);
  if (!name) throw new Error('Enter a name.');
  var members = readMembers_();
  var existing = members.filter(function (m) { return m.name.toLowerCase() === unescape_(name).toLowerCase(); })[0];
  if (existing) return { ok: true, member: existing, members: members };
  var color = MEMBER_COLORS[members.length % MEMBER_COLORS.length];
  sheet_('members').appendRow([name, color, nowIso_()]);
  var member = { name: unescape_(name), color: color };
  members.push(member);
  return { ok: true, member: member, members: members };
}

function requireMember_(owner) {
  var name = String(owner || '');
  var found = readMembers_().some(function (m) { return m.name === name; });
  if (!found) throw new Error('Pick your name first.');
  return name;
}

/* ------------------------------------------------------------------ */
/* Records                                                              */
/* ------------------------------------------------------------------ */

function readRecords_() {
  return readTable_('records').filter(function (r) { return r.id; }).map(normalizeRecord_);
}

function normalizeRecord_(r) {
  var out = {};
  SHEETS.records.headers.forEach(function (h) {
    var v = r[h];
    if (v instanceof Date) v = v.toISOString();
    if (NUMERIC_FIELDS[h]) {
      v = (v === '' || v === null || v === undefined) ? '' : Number(v);
      if (v !== '' && isNaN(v)) v = '';
    } else {
      v = unescape_(v);
    }
    out[h] = v;
  });
  if (out.spins === '') out.spins = 0;
  return out;
}

function sanitizeRecord_(input) {
  input = input || {};
  var out = {};
  EDITABLE_FIELDS.forEach(function (f) {
    if (!(f in input)) return;
    var v = input[f];
    if (NUMERIC_FIELDS[f]) {
      if (v === '' || v === null || v === undefined) { out[f] = ''; return; }
      var n = Number(String(v).replace(/[$,\s]/g, ''));
      if (isNaN(n) || n < 0) throw new Error('"' + f + '" must be a number.');
      out[f] = Math.round(n * 100) / 100;
    } else if (f === 'tracklist') {
      out[f] = cleanTracklist_(v);
    } else if (f === 'coverUrl') {
      var url = String(v || '').trim();
      out[f] = /^https:\/\//i.test(url) ? url.slice(0, MAX_TEXT) : '';
    } else if (f === 'mediaGrade' || f === 'sleeveGrade') {
      var g = String(v || '');
      out[f] = GRADES.indexOf(g) >= 0 ? g : '';
    } else {
      out[f] = cleanText_(v, f === 'notes' ? MAX_TEXT : 300);
    }
  });
  return out;
}

function cleanTracklist_(v) {
  if (!v) return '';
  var arr = v;
  if (typeof v === 'string') {
    try { arr = JSON.parse(v); } catch (e) { return ''; }
  }
  if (!Array.isArray(arr)) return '';
  var clean = arr.slice(0, 80).map(function (t) {
    return {
      position: cleanText_(t && t.position, 10),
      title: cleanText_(t && t.title, 200),
      duration: cleanText_(t && t.duration, 10)
    };
  });
  var s = JSON.stringify(clean);
  return s.length > MAX_TRACKLIST ? '' : s;
}

function addRecord_(owner, input) {
  owner = requireMember_(owner);
  var rec = sanitizeRecord_(input);
  if (!rec.artist || !rec.title) throw new Error('Artist and title are required.');
  var now = nowIso_();
  var row = {
    id: Utilities.getUuid(), owner: owner, spins: 0, lastPlayed: '', addedAt: now, updatedAt: now
  };
  Object.keys(rec).forEach(function (k) { row[k] = rec[k]; });
  sheet_('records').appendRow(SHEETS.records.headers.map(function (h) {
    return row[h] === undefined ? '' : row[h];
  }));
  return { ok: true, record: normalizeRecord_(row) };
}

var MAX_BULK = 200;

/** Add many records in one write (imports). Rows missing artist/title are skipped and reported. */
function bulkAdd_(owner, inputs) {
  owner = requireMember_(owner);
  if (!Array.isArray(inputs) || !inputs.length) throw new Error('Nothing to import.');
  if (inputs.length > MAX_BULK) throw new Error('Import at most ' + MAX_BULK + ' records at a time.');
  var headers = SHEETS.records.headers;
  var now = nowIso_();
  var added = [];
  var skipped = 0;
  var rows = [];
  inputs.forEach(function (input) {
    var rec;
    try { rec = sanitizeRecord_(input); } catch (e) { skipped++; return; }
    if (!rec.artist || !rec.title) { skipped++; return; }
    var row = { id: Utilities.getUuid(), owner: owner, spins: 0, lastPlayed: '', addedAt: now, updatedAt: now };
    Object.keys(rec).forEach(function (k) { row[k] = rec[k]; });
    rows.push(headers.map(function (h) { return row[h] === undefined ? '' : row[h]; }));
    added.push(normalizeRecord_(row));
  });
  if (rows.length) {
    var sh = sheet_('records');
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
  }
  return { ok: true, records: added, skipped: skipped };
}

function updateRecord_(owner, id, input) {
  owner = requireMember_(owner);
  var found = findRecordRow_(id);
  if (found.record.owner !== owner) throw new Error('You can only edit your own records.');
  var rec = sanitizeRecord_(input);
  var merged = {};
  Object.keys(found.record).forEach(function (k) { merged[k] = found.record[k]; });
  Object.keys(rec).forEach(function (k) { merged[k] = rec[k]; });
  if (!merged.artist || !merged.title) throw new Error('Artist and title are required.');
  merged.updatedAt = nowIso_();
  writeRecordRow_(found.rowIndex, merged);
  if (found.record.coverUrl && found.record.coverUrl !== merged.coverUrl) trashOwnCover_(found.record.coverUrl);
  return { ok: true, record: normalizeRecord_(merged) };
}

function deleteRecord_(owner, id) {
  owner = requireMember_(owner);
  var found = findRecordRow_(id);
  if (found.record.owner !== owner) throw new Error('You can only delete your own records.');
  sheet_('records').deleteRow(found.rowIndex);
  trashOwnCover_(found.record.coverUrl);
  return { ok: true, id: id };
}

/* ------------------------------------------------------------------ */
/* Cover photos (uploaded by the family, stored in Mat's Drive)         */
/* ------------------------------------------------------------------ */

var MAX_COVER_BYTES = 1.5 * 1024 * 1024;
var COVER_URL_RE = /^https:\/\/drive\.google\.com\/thumbnail\?id=([\w-]+)/;

function coversFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('COVERS_FOLDER_ID');
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* deleted: make a new one */ }
  }
  var folder = DriveApp.createFolder('Vinyl Vault Covers');
  props.setProperty('COVERS_FOLDER_ID', folder.getId());
  return folder;
}

/**
 * Run once from the editor (pick authorizeDrive > Run) to grant Drive access and create the covers folder.
 * Google only asks for Drive permission when Drive is actually used, so running setup() alone doesn't prompt.
 */
function authorizeDrive() {
  var folder = coversFolder_();
  Logger.log('Drive access OK. Covers folder: ' + folder.getUrl());
  return folder.getName();
}

/** Save a cover photo (already resized/cropped on the phone) and return a URL any viewer can load. */
function uploadCover_(owner, data, mime) {
  owner = requireMember_(owner);
  mime = String(mime || '');
  if (['image/jpeg', 'image/png', 'image/webp'].indexOf(mime) < 0) throw new Error('Photos must be JPEG, PNG or WebP.');
  var b64 = String(data || '').replace(/^data:[^,]*,/, '');
  if (!b64 || !/^[A-Za-z0-9+\/=]+$/.test(b64)) throw new Error('That photo could not be read.');
  if (b64.length * 0.75 > MAX_COVER_BYTES) throw new Error('That photo is too big. Try a smaller one.');
  var ext = mime === 'image/png' ? 'png' : (mime === 'image/webp' ? 'webp' : 'jpg');
  var name = owner.replace(/[^\w-]+/g, '_') + '-' + new Date().getTime() + '.' + ext;
  var file = coversFolder_().createFile(Utilities.newBlob(Utilities.base64Decode(b64), mime, name));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return { ok: true, url: 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w1000' };
}

/** Trash an uploaded cover that is no longer used. Only ever touches files inside the covers folder. */
function trashOwnCover_(url) {
  var m = String(url || '').match(COVER_URL_RE);
  if (!m) return;
  var folderId = PropertiesService.getScriptProperties().getProperty('COVERS_FOLDER_ID');
  if (!folderId) return;
  try {
    var file = DriveApp.getFileById(m[1]);
    var parents = file.getParents(), inFolder = false;
    while (parents.hasNext()) { if (parents.next().getId() === folderId) inFolder = true; }
    if (inFolder) file.setTrashed(true);
  } catch (e) { /* already gone or not ours */ }
}

function spinRecord_(owner, id) {
  owner = requireMember_(owner);
  var found = findRecordRow_(id);
  if (found.record.owner !== owner) throw new Error('You can only log spins on your own records.');
  var now = nowIso_();
  var rec = found.record;
  rec.spins = (Number(rec.spins) || 0) + 1;
  rec.lastPlayed = now;
  rec.updatedAt = now;
  writeRecordRow_(found.rowIndex, rec);
  sheet_('plays').appendRow([id, owner, now]);
  return { ok: true, record: normalizeRecord_(rec) };
}

/** Undo the most recent spin of a record: drop its latest Plays row and roll back count + lastPlayed. */
function unspinRecord_(owner, id) {
  owner = requireMember_(owner);
  var found = findRecordRow_(id);
  if (found.record.owner !== owner) throw new Error('You can only change spins on your own records.');
  var plays = sheet_('plays');
  var values = plays.getDataRange().getValues();
  var lastRow = -1;
  var previous = '';
  for (var i = values.length - 1; i >= 1; i--) {
    if (String(values[i][0]) === String(id) && unescape_(values[i][1]) === owner) {
      if (lastRow === -1) {
        lastRow = i + 1;
      } else {
        previous = values[i][2] instanceof Date ? values[i][2].toISOString() : String(values[i][2] || '');
        break;
      }
    }
  }
  if (lastRow === -1) throw new Error('There is no spin to undo.');
  plays.deleteRow(lastRow);
  var rec = found.record;
  rec.spins = Math.max(0, (Number(rec.spins) || 0) - 1);
  rec.lastPlayed = previous;
  rec.updatedAt = nowIso_();
  writeRecordRow_(found.rowIndex, rec);
  return { ok: true, record: normalizeRecord_(rec) };
}

/** The caller's listening log (newest last), for Year in Wax. Capped to the latest 5,000 plays. */
function myPlays_(owner) {
  owner = requireMember_(owner);
  var out = [];
  readTable_('plays').forEach(function (p) {
    if (unescape_(p.owner) !== owner || !p.recordId) return;
    out.push({ recordId: String(p.recordId), playedAt: p.playedAt instanceof Date ? p.playedAt.toISOString() : String(p.playedAt) });
  });
  return out.slice(-5000);
}

function findRecordRow_(id) {
  if (!id) throw new Error('Missing record id.');
  var sh = sheet_('records');
  var values = sh.getDataRange().getValues();
  var headers = values[0];
  var idCol = headers.indexOf('id');
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][idCol]) === String(id)) {
      var rec = {};
      headers.forEach(function (h, c) { rec[h] = values[i][c]; });
      return { rowIndex: i + 1, record: normalizeRecord_(rec) };
    }
  }
  throw new Error('Record not found. It may have been deleted.');
}

function writeRecordRow_(rowIndex, rec) {
  var headers = SHEETS.records.headers;
  sheet_('records').getRange(rowIndex, 1, 1, headers.length).setValues([headers.map(function (h) {
    return rec[h] === undefined ? '' : rec[h];
  })]);
}

/* ------------------------------------------------------------------ */
/* Discogs                                                              */
/* ------------------------------------------------------------------ */

function discogsFetch_(path) {
  var token = PropertiesService.getScriptProperties().getProperty('DISCOGS_TOKEN');
  if (!token) throw new Error('Discogs lookups are off: add DISCOGS_TOKEN in Script Properties.');
  var res = UrlFetchApp.fetch('https://api.discogs.com' + path, {
    method: 'get',
    muteHttpExceptions: true,
    headers: { 'Authorization': 'Discogs token=' + token, 'User-Agent': 'VinylVault/' + VV_VERSION }
  });
  var code = res.getResponseCode();
  if (code === 429) throw new Error('Discogs is busy. Wait a minute and try again.');
  if (code === 404) throw new Error('Discogs could not find that release.');
  if (code !== 200) throw new Error('Discogs error (' + code + ').');
  return JSON.parse(res.getContentText());
}

/**
 * mode: 'q' (default, free text), 'barcode', 'catno', or 'fields' (artist / title / catno / year, for list imports).
 */
function discogsSearch_(q, mode, fields) {
  var params = ['type=release', 'format=Vinyl', 'per_page=' + (mode === 'fields' ? 5 : 25)];
  if (mode === 'barcode') {
    var digits = String(q || '').replace(/\D/g, '');
    if (digits.length < 8) throw new Error('That barcode looks too short. Check the numbers under the bars.');
    params.push('barcode=' + digits);
  } else if (mode === 'catno') {
    var cat = cleanText_(q, 60);
    if (!cat) return [];
    params.push('catno=' + encodeURIComponent(cat));
  } else if (mode === 'fields') {
    fields = fields || {};
    var artist = cleanText_(fields.artist, 120), title = cleanText_(fields.title, 120);
    if (!artist && !title) return [];
    if (artist) params.push('artist=' + encodeURIComponent(artist));
    if (title) params.push('release_title=' + encodeURIComponent(title));
    var fc = cleanText_(fields.catno, 60);
    if (fc) params.push('catno=' + encodeURIComponent(fc));
  } else {
    q = cleanText_(q, 120);
    if (!q) return [];
    params.push('q=' + encodeURIComponent(q));
  }
  var data = discogsFetch_('/database/search?' + params.join('&'));
  if (mode === 'barcode' && !(data.results || []).length) {
    // UPC-A (12 digits) and EAN-13 (same code with a leading 0) are the same product; Discogs may store either.
    var alt = digits.length === 12 ? '0' + digits : (digits.length === 13 && digits.charAt(0) === '0' ? digits.slice(1) : '');
    if (alt) data = discogsFetch_('/database/search?' + params.join('&').replace('barcode=' + digits, 'barcode=' + alt));
  }
  return (data.results || []).map(function (r) {
    var parts = splitDiscogsTitle_(r.title);
    return {
      discogsId: String(r.id),
      title: String(r.title || ''),
      artist: parts.artist,
      album: parts.album,
      year: r.year ? String(r.year) : '',
      label: stripDiscogsNum_((r.label && r.label[0]) || ''),
      catno: r.catno || '',
      country: r.country || '',
      format: (r.format || []).join(', '),
      thumb: r.thumb || '',
      cover: r.cover_image || ''
    };
  });
}

/** Search results title is "Artist - Album". */
function splitDiscogsTitle_(t) {
  t = String(t || '');
  var i = t.indexOf(' - ');
  if (i < 0) return { artist: '', album: t };
  return { artist: stripDiscogsNum_(t.slice(0, i).replace(/\*$/, '')), album: t.slice(i + 3) };
}

var DISCOGS_GRADES = [
  [/\bnear mint\b|\(nm|\bm-/i, 'NM'], [/\bmint\b|\(m\)/i, 'M'], [/very good plus|vg\+/i, 'VG+'], [/very good|\(vg\)/i, 'VG'],
  [/good plus|g\+/i, 'G+'], [/\bgood\b|\(g\)/i, 'G'], [/\bfair\b|\(f\)/i, 'F'], [/\bpoor\b|\(p\)/i, 'P'],
  [/generic/i, 'Generic'], [/no cover/i, 'No Cover'], [/sealed/i, 'Sealed']
];

function discogsGrade_(s) {
  s = String(s || '');
  for (var i = 0; i < DISCOGS_GRADES.length; i++) if (DISCOGS_GRADES[i][0].test(s)) return DISCOGS_GRADES[i][1];
  return '';
}

/** One page (100) of a public Discogs collection, mapped to Vinyl Vault records. Vinyl only. */
function discogsCollection_(username, page) {
  username = String(username || '').trim().replace(/^.*discogs\.com\/(user\/)?/i, '').replace(/\/.*$/, '');
  if (!/^[\w.\-]{1,60}$/.test(username)) throw new Error('Enter a Discogs username.');
  page = Math.max(1, Math.min(200, parseInt(page, 10) || 1));
  var data;
  try {
    data = discogsFetch_('/users/' + encodeURIComponent(username) + '/collection/folders/0/releases?per_page=100&sort=artist&page=' + page);
  } catch (e) {
    if (/\((401|403)\)|could not find/i.test(e.message)) {
      throw new Error('Could not open that collection. Check the username, and make sure their collection is public in Discogs settings (or use a Discogs CSV export instead).');
    }
    throw e;
  }
  var items = [];
  var nonVinyl = 0;
  (data.releases || []).forEach(function (it) {
    var b = it.basic_information || {};
    var isVinyl = (b.formats || []).some(function (f) { return /vinyl/i.test(f.name || ''); });
    if (!isVinyl) { nonVinyl++; return; }
    var label = (b.labels && b.labels[0]) || {};
    var notes = {};
    (it.notes || []).forEach(function (n) { notes[n.field_id] = n.value; });
    items.push({
      discogsId: String(b.id || it.id),
      artist: (b.artists || []).map(function (a, i, arr) {
        return stripDiscogsNum_(a.anv || a.name) + (i < arr.length - 1 ? ' ' + (a.join && a.join !== ',' ? a.join + ' ' : '& ') : '');
      }).join('').replace(/\s+/g, ' ').trim(),
      title: b.title || '',
      year: b.year ? String(b.year) : '',
      label: stripDiscogsNum_(label.name || ''),
      catno: label.catno || '',
      format: (b.formats || []).map(function (f) {
        return [f.qty && f.qty !== '1' ? f.qty + '×' : '', f.name || '', (f.descriptions || []).join(', '), f.text || ''].filter(String).join(' ').trim();
      }).join('; '),
      coverUrl: b.cover_image || '',
      mediaGrade: discogsGrade_(notes[1]),
      sleeveGrade: discogsGrade_(notes[2]),
      notes: notes[3] ? String(notes[3]) : ''
    });
  });
  var pg = data.pagination || {};
  return { ok: true, items: items, nonVinyl: nonVinyl, page: pg.page || page, pages: pg.pages || 1, total: pg.items || items.length };
}

function discogsRelease_(id) {
  id = String(id || '').replace(/\D/g, '');
  if (!id) throw new Error('Missing Discogs id.');
  var r = discogsFetch_('/releases/' + id + '?curr_abbr=USD');
  var label = (r.labels && r.labels[0]) || {};
  var fmt = (r.formats || []).map(function (f) {
    return [f.qty && f.qty !== '1' ? f.qty + '×' : '', f.name || '', (f.descriptions || []).join(', '), f.text || '']
      .filter(String).join(' ').trim();
  }).join('; ');
  var image = (r.images && r.images[0] && (r.images[0].uri || r.images[0].uri150)) || '';
  return {
    discogsId: String(r.id),
    artist: stripDiscogsNum_(r.artists_sort || ((r.artists || []).map(function (a) { return a.name; }).join(', '))),
    title: r.title || '',
    year: r.year ? String(r.year) : (r.released || ''),
    label: stripDiscogsNum_(label.name || ''),
    catno: label.catno || '',
    country: r.country || '',
    format: fmt,
    coverUrl: image,
    tracklist: JSON.stringify((r.tracklist || []).filter(function (t) { return t.type_ !== 'heading'; }).map(function (t) {
      return { position: t.position || '', title: t.title || '', duration: t.duration || '' };
    })),
    lowestPrice: (r.lowest_price === null || r.lowest_price === undefined) ? '' : Number(r.lowest_price),
    numForSale: r.num_for_sale || 0
  };
}

/** Discogs appends " (2)" to disambiguate artist/label names; hide it. */
function stripDiscogsNum_(s) {
  return String(s || '').replace(/\s\(\d+\)$/, '');
}

function refreshValue_(owner, id) {
  owner = requireMember_(owner);
  // Read outside the lock (network call), then write under the lock.
  var found = findRecordRow_(id);
  if (found.record.owner !== owner) throw new Error('You can only update your own records.');
  if (!found.record.discogsId) throw new Error('This record is not linked to Discogs.');
  var rel = discogsRelease_(found.record.discogsId);
  return withLock_(function () {
    var fresh = findRecordRow_(id);
    var rec = fresh.record;
    if (rel.lowestPrice !== '') rec.estValue = rel.lowestPrice;
    // Fill gaps left by imports, never overwrite what the owner typed.
    ['coverUrl', 'tracklist', 'year', 'label', 'catno', 'country', 'format'].forEach(function (f) {
      if (!rec[f] && rel[f]) rec[f] = f === 'tracklist' ? cleanTracklist_(rel[f]) : (f === 'coverUrl' ? rel[f] : cleanText_(rel[f], 300));
    });
    rec.valueUpdated = nowIso_();
    rec.updatedAt = rec.valueUpdated;
    writeRecordRow_(fresh.rowIndex, rec);
    return { ok: true, record: normalizeRecord_(rec), noListings: rel.lowestPrice === '' };
  });
}

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

function sheet_(key) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS[key].name);
  if (!sh) throw new Error('Missing "' + SHEETS[key].name + '" tab. Run setup() in the script editor.');
  return sh;
}

function readTable_(key) {
  var values = sheet_(key).getDataRange().getValues();
  if (values.length < 2) return [];
  var headers = values[0];
  return values.slice(1).map(function (row) {
    var o = {};
    headers.forEach(function (h, i) { o[h] = row[i]; });
    return o;
  });
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('Someone else is saving right now. Try again.');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function cleanText_(v, max) {
  var s = (v === null || v === undefined) ? '' : String(v);
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  // Block spreadsheet formula injection.
  if (/^[=+\-@]/.test(s) && !/^-?\d/.test(s)) s = "'" + s;
  return s.slice(0, max || 300);
}

/** Undo the formula-guard apostrophe if Sheets kept it. */
function unescape_(v) {
  var s = (v === null || v === undefined) ? '' : String(v);
  return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
}

function nowIso_() {
  return new Date().toISOString();
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
