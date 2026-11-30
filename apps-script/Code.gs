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

var VV_VERSION = '1.7.4';

var SHEETS = {
  records: {
    name: 'Records',
    headers: ['id', 'owner', 'artist', 'title', 'year', 'label', 'catno', 'country', 'format',
      'variant', 'discogsId', 'coverUrl', 'tracklist', 'mediaGrade', 'sleeveGrade', 'notes',
      'pricePaid', 'estValue', 'valueUpdated', 'shelf', 'spins', 'lastPlayed', 'addedAt', 'updatedAt',
      // 1.6.0 (movies). New columns only ever go on the END: rows are written by position.
      'media', 'sealed', 'tmdbId', 'barcode', 'runtime', 'genres',
      // 1.6.0 rarity: how many Discogs members own / want this pressing.
      'have', 'want']
  },
  members: { name: 'Members', headers: ['name', 'color', 'addedAt'] },
  plays: { name: 'Plays', headers: ['recordId', 'owner', 'playedAt'] },
  // 1.7.0. These tabs create themselves the first time they're needed.
  deleted: { name: 'Deleted', headers: null },   // ['deletedAt'] + the Records columns (set below)
  history: { name: 'History', headers: ['date', 'owner', 'media', 'count', 'value'] },
  values: { name: 'Values', headers: ['date', 'recordId', 'estValue'] }
};
SHEETS.deleted.headers = ['deletedAt'].concat(SHEETS.records.headers);
var AUTO_TABS = { deleted: true, history: true, values: true };
var RESTORE_DAYS = 30;
var BACKUPS_TO_KEEP = 8;

var NUMERIC_FIELDS = { pricePaid: true, estValue: true, spins: true, have: true, want: true };

// Fields the client may set on add/update. Everything else is server-controlled.
var EDITABLE_FIELDS = ['artist', 'title', 'year', 'label', 'catno', 'country', 'format', 'variant',
  'discogsId', 'coverUrl', 'tracklist', 'mediaGrade', 'sleeveGrade', 'notes', 'pricePaid',
  'estValue', 'valueUpdated', 'shelf', 'media', 'sealed', 'tmdbId', 'barcode', 'runtime', 'genres', 'have', 'want'];

// Movies (Blu-ray / 4K / DVD / steelbooks). For movies: artist = director, label = studio/distributor,
// country = region, variant = edition, mediaGrade = disc condition, sleeveGrade = case condition.
var MEDIA = ['vinyl', 'movie'];
var MOVIE_GRADES = ['New', 'Like New', 'Very Good', 'Good', 'Fair', 'Poor'];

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
      return { ok: true, version: VV_VERSION, discogs: !!props.getProperty('DISCOGS_TOKEN'), tmdb: !!props.getProperty('TMDB_TOKEN'), nightly: nightlyStatus_() };
    case 'list':
      return { ok: true, members: readMembers_(), records: readRecords_(), discogs: !!props.getProperty('DISCOGS_TOKEN'), tmdb: !!props.getProperty('TMDB_TOKEN'), nightly: nightlyStatus_() };
    case 'addMember':
      return once_(req, function () { return addMember_(req.name); });
    case 'add':
      return once_(req, function () { return addRecord_(req.owner, req.record); });
    case 'bulkAdd':
      return withLock_(function () { return bulkAdd_(req.owner, req.records); });
    case 'update':
      return once_(req, function () { return updateRecord_(req.owner, req.id, req.record); });
    case 'uploadCover':
      return uploadCover_(req.owner, req.data, req.mime);
    case 'delete':
      return once_(req, function () { return deleteRecord_(req.owner, req.id); });
    case 'deleted':
      return { ok: true, records: deletedFor_(req.owner) };
    case 'restore':
      return once_(req, function () { return restoreRecord_(req.owner, req.id); });
    case 'history':
      return historyFor_(req.owner, req.media);
    case 'spin':
      return once_(req, function () { return spinRecord_(req.owner, req.id); });
    case 'myPlays':
      return { ok: true, plays: myPlays_(req.owner) };
    case 'unspin':
      return once_(req, function () { return unspinRecord_(req.owner, req.id); });
    case 'discogsSearch':
      return { ok: true, results: discogsSearch_(req.q, req.mode, req.fields) };
    case 'discogsCollection':
      return discogsCollection_(req.username, req.page);
    case 'discogsRelease':
      return { ok: true, release: discogsRelease_(req.discogsId) };
    case 'refreshValue':
      return refreshValue_(req.owner, req.id);
    case 'tmdbSearch':
      return { ok: true, results: tmdbSearch_(req.q) };
    case 'tmdbDetails':
      return { ok: true, movie: tmdbDetails_(req.tmdbId) };
    case 'upcLookup':
      return upcLookup_(req.upc);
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
  if (MEDIA.indexOf(out.media) < 0) out.media = 'vinyl';   // rows from before 1.6.0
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
      out[f] = GRADES.indexOf(g) >= 0 || MOVIE_GRADES.indexOf(g) >= 0 ? g : '';
    } else if (f === 'media') {
      out[f] = MEDIA.indexOf(String(v)) >= 0 ? String(v) : 'vinyl';
    } else if (f === 'sealed') {
      out[f] = (v === true || v === 'yes') ? 'yes' : '';
    } else if (f === 'barcode') {
      out[f] = String(v || '').replace(/\D/g, '').slice(0, 14);
    } else if (f === 'tmdbId') {
      out[f] = String(v || '').replace(/[^\w:]/g, '').slice(0, 20);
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
  requireNames_(rec);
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

/** Records need an artist and title; movies only need a title (the director is optional). */
function requireNames_(rec) {
  if (rec.media === 'movie') { if (!rec.title) throw new Error('A title is required.'); return; }
  if (!rec.artist || !rec.title) throw new Error('Artist and title are required.');
}

var MAX_BULK = 200;

/** Add many records in one write (imports). Rows missing artist/title are skipped and reported. */
function bulkAdd_(owner, inputs) {
  owner = requireMember_(owner);
  if (!Array.isArray(inputs) || !inputs.length) throw new Error('Nothing to import.');
  if (inputs.length > MAX_BULK) throw new Error('Import at most ' + MAX_BULK + ' records at a time.');
  // 1.7.2: the same batch arriving twice (a retried request, a second tap) is only written once.
  // Key = hash of owner + the batch's exact content; remembered for 6 hours. Runs inside withLock_,
  // so a repeat that arrives while the first is still writing waits and then finds the key.
  var batchKey = 'bulk:' + digest_(owner + '\n' + JSON.stringify(inputs));
  var cache = CacheService.getScriptCache();
  var seen = cache.get(batchKey);
  if (seen) {
    var ids = {};
    JSON.parse(seen).forEach(function (id) { ids[id] = true; });
    return { ok: true, records: readRecords_().filter(function (r) { return ids[r.id]; }), skipped: 0, repeated: true };
  }
  var headers = SHEETS.records.headers;
  var now = nowIso_();
  var added = [];
  var skipped = 0;
  var rows = [];
  inputs.forEach(function (input) {
    var rec;
    try { rec = sanitizeRecord_(input); } catch (e) { skipped++; return; }
    try { requireNames_(rec); } catch (e) { skipped++; return; }
    var row = { id: Utilities.getUuid(), owner: owner, spins: 0, lastPlayed: '', addedAt: now, updatedAt: now };
    Object.keys(rec).forEach(function (k) { row[k] = rec[k]; });
    rows.push(headers.map(function (h) { return row[h] === undefined ? '' : row[h]; }));
    added.push(normalizeRecord_(row));
  });
  if (rows.length) {
    var sh = sheet_('records');
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
  }
  cache.put(batchKey, JSON.stringify(added.map(function (r) { return r.id; })), 6 * 60 * 60);
  return { ok: true, records: added, skipped: skipped };
}

function digest_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function (b) { return ((b + 256) % 256).toString(16); }).map(function (h) { return h.length < 2 ? '0' + h : h; }).join('');
}

/**
 * Run from the editor (1.7.2). Moves import duplicates to the Deleted tab (restorable for 30 days):
 * rows of the same owner identical in every field except id/addedAt/updatedAt/valueUpdated, whose
 * addedAt differs from the kept copy's by at most 10 minutes (a batch written twice). Two copies
 * added in the same batch, or at different times, are treated as genuinely owning two and kept.
 */
function removeImportDuplicates() {
  return withLock_(function () {
    var sh = sheet_('records');
    var headers = SHEETS.records.headers;
    var skip = { id: 1, addedAt: 1, updatedAt: 1, valueUpdated: 1 };
    var values = sh.getDataRange().getValues();
    var head = values[0];
    var kept = {}, drop = [];
    for (var i = 1; i < values.length; i++) {
      var row = values[i];
      var rec = {};
      head.forEach(function (h, j) { rec[h] = row[j]; });
      if (!rec.id) continue;
      var sig = head.map(function (h, j) { return skip[h] ? '' : String(row[j]); }).join('\u0001');
      var t = Date.parse(rec.addedAt instanceof Date ? rec.addedAt.toISOString() : rec.addedAt);
      var first = kept[sig];
      if (first && first.t !== t && Math.abs(t - first.t) <= 10 * 60 * 1000) drop.push({ rowIndex: i + 1, rec: rec });
      else if (!first) kept[sig] = { t: t };
    }
    if (drop.length) {
      var now = nowIso_();
      var del = sheet_('deleted');
      var out = drop.map(function (d) {
        var r = { deletedAt: now };
        headers.forEach(function (h) { r[h] = d.rec[h]; });
        return SHEETS.deleted.headers.map(function (h) { return r[h] === undefined ? '' : escapeForSheet_(r[h] instanceof Date ? r[h].toISOString() : r[h]); });
      });
      del.getRange(del.getLastRow() + 1, 1, out.length, SHEETS.deleted.headers.length).setValues(out);
      drop.slice().reverse().forEach(function (d) { sh.deleteRow(d.rowIndex); });
    }
    var summary = 'Moved ' + drop.length + ' duplicate' + (drop.length === 1 ? '' : 's') + ' to the Deleted tab.';
    console.log(summary);
    return summary;
  });
}

function updateRecord_(owner, id, input) {
  owner = requireMember_(owner);
  var found = findRecordRow_(id);
  if (found.record.owner !== owner) throw new Error('You can only edit your own records.');
  var rec = sanitizeRecord_(input);
  var merged = {};
  Object.keys(found.record).forEach(function (k) { merged[k] = found.record[k]; });
  Object.keys(rec).forEach(function (k) { merged[k] = rec[k]; });
  requireNames_(merged);
  merged.updatedAt = nowIso_();
  writeRecordRow_(found.rowIndex, merged);
  if (found.record.coverUrl && found.record.coverUrl !== merged.coverUrl) trashOwnCover_(found.record.coverUrl);
  return { ok: true, record: normalizeRecord_(merged) };
}

function deleteRecord_(owner, id) {
  owner = requireMember_(owner);
  var found = findRecordRow_(id);
  if (found.record.owner !== owner) throw new Error('You can only delete your own records.');
  // 1.7.0: keep it in the Deleted tab for 30 days (restorable); its uploaded photo is only trashed when it's purged.
  var row = { deletedAt: nowIso_() };
  SHEETS.records.headers.forEach(function (h) { row[h] = found.record[h]; });
  sheet_('deleted').appendRow(SHEETS.deleted.headers.map(function (h) { return row[h] === undefined ? '' : escapeForSheet_(row[h]); }));
  sheet_('records').deleteRow(found.rowIndex);
  return { ok: true, id: id };
}

/** Re-apply the formula guard to values read back from the sheet (they were unescaped on read). */
function escapeForSheet_(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@]/.test(v) && !/^-?\d/.test(v) ? "'" + v : v;
}

/** The caller's deleted records from the last 30 days, newest first. */
function deletedFor_(owner) {
  owner = requireMember_(owner);
  var cutoff = Date.now() - RESTORE_DAYS * 864e5;
  return readTable_('deleted').filter(function (r) { return r.id && String(r.owner) === owner && Date.parse(r.deletedAt) >= cutoff; })
    .map(function (r) {
      var rec = normalizeRecord_(r);
      rec.deletedAt = r.deletedAt instanceof Date ? r.deletedAt.toISOString() : String(r.deletedAt);
      return rec;
    })
    .sort(function (a, b) { return String(b.deletedAt).localeCompare(String(a.deletedAt)); });
}

function findDeletedRow_(id) {
  var sh = sheet_('deleted');
  var values = sh.getDataRange().getValues(), headers = values[0], idCol = headers.indexOf('id');
  for (var i = values.length - 1; i >= 1; i--) {
    if (String(values[i][idCol]) === String(id)) {
      var rec = {};
      headers.forEach(function (h, c) { rec[h] = values[i][c]; });
      return { rowIndex: i + 1, record: rec };
    }
  }
  return null;
}

function restoreRecord_(owner, id) {
  owner = requireMember_(owner);
  var found = findDeletedRow_(id);
  if (!found) throw new Error('That record can’t be restored any more (it was deleted over ' + RESTORE_DAYS + ' days ago).');
  if (String(found.record.owner) !== owner) throw new Error('You can only restore your own records.');
  var rec = normalizeRecord_(found.record);
  rec.updatedAt = nowIso_();
  sheet_('records').appendRow(SHEETS.records.headers.map(function (h) { return rec[h] === undefined ? '' : escapeForSheet_(rec[h]); }));
  sheet_('deleted').deleteRow(found.rowIndex);
  return { ok: true, record: rec };
}

/** Remove deleted records older than 30 days for good (and their uploaded photos, unless a live record uses the same one). */
function purgeDeleted_() {
  var sh = sheet_('deleted');
  var values = sh.getDataRange().getValues();
  if (values.length < 2) return 0;
  var headers = values[0], at = headers.indexOf('deletedAt'), cov = headers.indexOf('coverUrl');
  var cutoff = Date.now() - RESTORE_DAYS * 864e5, live = {}, n = 0;
  readRecords_().forEach(function (r) { if (r.coverUrl) live[r.coverUrl] = true; });
  for (var i = values.length - 1; i >= 1; i--) {
    var t = values[i][at] instanceof Date ? values[i][at].getTime() : Date.parse(values[i][at]);
    if (isNaN(t) || t >= cutoff) continue;
    var url = String(values[i][cov] || '');
    sh.deleteRow(i + 1);
    if (url && !live[url]) trashOwnCover_(url);
    n++;
  }
  return n;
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
  // Values read back from the sheet were unescaped, so re-apply the formula guard on every write (spin/update/refresh).
  sheet_('records').getRange(rowIndex, 1, 1, headers.length).setValues([headers.map(function (h) {
    return rec[h] === undefined ? '' : escapeForSheet_(rec[h]);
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
    barcode: ((r.identifiers || []).filter(function (x) { return /barcode/i.test(x.type || ''); })[0] || {}).value || '',
    have: r.community && r.community.have !== undefined ? Number(r.community.have) || 0 : '',
    want: r.community && r.community.want !== undefined ? Number(r.community.want) || 0 : '',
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
  if (found.record.media === 'movie') throw new Error('Value lookups come from Discogs, which only covers vinyl. Type a value for movies instead.');
  if (found.record.owner !== owner) throw new Error('You can only update your own records.');
  if (!found.record.discogsId) throw new Error('This record is not linked to Discogs.');
  var rel = discogsRelease_(found.record.discogsId);
  return withLock_(function () {
    var fresh = findRecordRow_(id);
    var rec = applyRelease_(fresh.record, rel);
    writeRecordRow_(fresh.rowIndex, rec);
    return { ok: true, record: normalizeRecord_(rec), noListings: rel.lowestPrice === '' };
  });
}

/** Copy a fresh Discogs lookup onto a record: value, rarity, barcode, and any blanks left by imports. */
function applyRelease_(rec, rel) {
  if (rel.lowestPrice !== '') rec.estValue = rel.lowestPrice;
  if (rel.have !== '') { rec.have = rel.have; rec.want = rel.want; }
  // Fill gaps left by imports, never overwrite what the owner typed.
  ['coverUrl', 'tracklist', 'year', 'label', 'catno', 'country', 'format', 'barcode'].forEach(function (f) {
    if (!rec[f] && rel[f]) rec[f] = f === 'tracklist' ? cleanTracklist_(rel[f]) : (f === 'coverUrl' ? rel[f] : (f === 'barcode' ? String(rel[f]).replace(/\D/g, '').slice(0, 14) : cleanText_(rel[f], 300)));
  });
  rec.valueUpdated = nowIso_();
  rec.updatedAt = rec.valueUpdated;
  return rec;
}

/* ------------------------------------------------------------------ */
/* Movies: TMDB (search, posters, details) and UPC barcode lookup       */
/* ------------------------------------------------------------------ */

var TMDB_IMG = 'https://image.tmdb.org/t/p/';

function tmdbFetch_(path) {
  var key = PropertiesService.getScriptProperties().getProperty('TMDB_TOKEN');
  if (!key) throw new Error('Movie lookups are off: add TMDB_TOKEN in Script Properties.');
  key = String(key).trim();
  // Accept either the long "API Read Access Token" (Bearer) or the short v3 "API Key".
  var bearer = key.length > 40;
  var url = 'https://api.themoviedb.org/3' + path + (bearer ? '' : (path.indexOf('?') >= 0 ? '&' : '?') + 'api_key=' + encodeURIComponent(key));
  var res = UrlFetchApp.fetch(url, {
    method: 'get', muteHttpExceptions: true,
    headers: bearer ? { 'Authorization': 'Bearer ' + key, 'Accept': 'application/json' } : { 'Accept': 'application/json' }
  });
  var code = res.getResponseCode();
  if (code === 401) throw new Error('TMDB rejected the key. Check TMDB_TOKEN in Script Properties.');
  if (code === 429) throw new Error('TMDB is busy. Wait a few seconds and try again.');
  if (code === 404) throw new Error('TMDB could not find that title.');
  if (code !== 200) throw new Error('TMDB error (' + code + ').');
  return JSON.parse(res.getContentText());
}

/** Movies and TV shows (box sets) matching free text. Ids are "movie:123" or "tv:456". */
function tmdbSearch_(q) {
  q = cleanText_(q, 120);
  if (!q) return [];
  var m = q.match(/^(.*?)\s*\(?((?:19|20)\d\d)\)?\s*$/);   // "Alien 1979" → year filter
  var text = m && m[1] ? m[1] : q;
  var data = tmdbFetch_('/search/multi?include_adult=false&language=en-US&query=' + encodeURIComponent(text));
  var out = (data.results || []).filter(function (r) { return r.media_type === 'movie' || r.media_type === 'tv'; }).map(function (r) {
    var date = r.release_date || r.first_air_date || '';
    return {
      tmdbId: r.media_type + ':' + r.id,
      kind: r.media_type,
      title: r.title || r.name || '',
      year: date.slice(0, 4),
      poster: r.poster_path ? TMDB_IMG + 'w342' + r.poster_path : '',
      overview: String(r.overview || '').slice(0, 240)
    };
  });
  if (m && m[2]) {
    var y = m[2];
    out.sort(function (a, b) { return (b.year === y) - (a.year === y); });
  }
  return out.slice(0, 20);
}

/** Full details for one movie / TV show, mapped onto record fields. */
function tmdbDetails_(tmdbId) {
  var parts = String(tmdbId || '').match(/^(movie|tv):(\d+)$/);
  if (!parts) throw new Error('Missing TMDB id.');
  var kind = parts[1], id = parts[2];
  var r = tmdbFetch_('/' + kind + '/' + id + '?language=en-US&append_to_response=credits');
  var crew = (r.credits && r.credits.crew) || [];
  var directors = kind === 'tv'
    ? (r.created_by || []).map(function (c) { return c.name; })
    : crew.filter(function (c) { return c.job === 'Director'; }).map(function (c) { return c.name; });
  var cast = ((r.credits && r.credits.cast) || []).slice(0, 6).map(function (c) { return c.name; });
  var date = r.release_date || r.first_air_date || '';
  var runtime = kind === 'tv' ? (r.number_of_seasons ? r.number_of_seasons + ' season' + (r.number_of_seasons === 1 ? '' : 's') : '') : (r.runtime ? r.runtime + ' min' : '');
  return {
    media: 'movie',
    tmdbId: kind + ':' + r.id,
    title: r.title || r.name || '',
    artist: directors.slice(0, 3).join(', '),
    year: date.slice(0, 4),
    label: ((r.production_companies || [])[0] || {}).name || '',
    coverUrl: r.poster_path ? TMDB_IMG + 'w780' + r.poster_path : '',
    runtime: runtime,
    genres: (r.genres || []).map(function (g) { return g.name; }).slice(0, 4).join(', '),
    overview: String(r.overview || '').slice(0, 1000),
    cast: cast.join(', ')
  };
}

/**
 * Barcode → product title (UPCitemdb's free tier, ~100 lookups/day, no key) → format/edition hints + TMDB matches.
 * Product titles look like "The Batman (4K Ultra HD + Blu-ray + Digital) (Steelbook)".
 */
function upcLookup_(upc) {
  var digits = String(upc || '').replace(/\D/g, '');
  if (digits.length < 8) throw new Error('That barcode looks too short. Check the numbers under the bars.');
  var res = UrlFetchApp.fetch('https://api.upcitemdb.com/prod/trial/lookup?upc=' + digits, { method: 'get', muteHttpExceptions: true, headers: { 'Accept': 'application/json' } });
  var code = res.getResponseCode();
  if (code === 429) throw new Error('Too many barcode lookups today (the free limit is about 100). Search by title instead.');
  if (code !== 200 && code !== 404) throw new Error('Barcode lookup error (' + code + ').');
  var data = code === 200 ? JSON.parse(res.getContentText()) : {};
  var item = (data.items || [])[0];
  if (!item || !item.title) return { ok: true, found: false, barcode: digits, results: [] };
  var parsed = parseDiscTitle_(item.title);
  var results = [];
  if (PropertiesService.getScriptProperties().getProperty('TMDB_TOKEN') && parsed.title) {
    try { results = tmdbSearch_(parsed.title); } catch (e) { results = []; }
  }
  return { ok: true, found: true, barcode: digits, product: String(item.title).slice(0, 200), studio: String(item.brand || '').slice(0, 100),
    title: parsed.title, format: parsed.format, edition: parsed.edition, results: results };
}

/** Pull "4K UHD" / "Blu-ray" / "Steelbook" etc. out of a retail product title and return the clean movie title. */
function parseDiscTitle_(t) {
  var s = String(t || '');
  var low = s.toLowerCase();
  var fmts = [];
  if (/4k|ultra\s*hd|uhd/.test(low)) fmts.push('4K UHD');
  if (/blu-?ray|bd\b/.test(low) && !/3d/.test(low)) fmts.push('Blu-ray');
  if (/3d/.test(low)) fmts.push('3D Blu-ray');
  if (/\bdvd\b/.test(low)) fmts.push('DVD');
  var eds = [];
  [['steelbook', 'Steelbook'], ['slipcover|slip cover', 'Slipcover'], ['criterion', 'Criterion'], ['collector', "Collector's Edition"],
    ['limited', 'Limited Edition'], ['box set|boxset|collection', 'Box Set'], ['best buy', 'Best Buy Exclusive'], ['target', 'Target Exclusive'],
    ['walmart', 'Walmart Exclusive'], ['anniversary', 'Anniversary Edition']].forEach(function (e) {
    if (new RegExp(e[0]).test(low)) eds.push(e[1]);
  });
  var title = s.replace(/[\[(][^\])]*[\])]/g, ' ')            // drop (…) and […]
    .replace(/\b(4k|ultra\s*hd|uhd|blu-?ray|dvd|digital(\s*(hd|copy|code))?|steelbook|widescreen|full\s*screen|special edition|collector'?s edition)\b/ig, ' ')
    .replace(/\s*[-–+,:|]\s*$/, '').replace(/\s{2,}/g, ' ').replace(/[\s\-–+,:|]+$/, '').trim();
  return { title: title, format: fmts.join(' + '), edition: eds.join(', ') };
}

/* ------------------------------------------------------------------ */
/* Nightly job (1.7.0): values + rarity, weekly snapshots, backups      */
/* ------------------------------------------------------------------ */

var NIGHTLY_BUDGET_MS = 4.5 * 60 * 1000;   // Apps Script stops a run at 6 minutes
var REFRESH_EVERY_DAYS = 6;                 // a record's value is re-checked at most about weekly
var DISCOGS_GAP_MS = 1100;                  // stays under Discogs' 60 requests a minute

/** Run once from the editor (pick installTriggers > Run) to schedule nightlyJob every night around 3 am. */
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'nightlyJob') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('nightlyJob').timeBased().everyDays(1).atHour(3).create();
  Logger.log('Nightly job scheduled (about 3 am every day).');
  return 'scheduled';
}

/** Every night: purge old deletions, weekly snapshot + Sheet backup, then refresh as many Discogs values as time allows. */
function nightlyJob() {
  var started = Date.now(), props = PropertiesService.getScriptProperties();
  var status = { at: nowIso_(), refreshed: 0, failed: 0, purged: 0, snapshot: false, backup: false };
  var week = 6.5 * 864e5;
  try {
    status.purged = withLock_(purgeDeleted_);
    if (Date.now() - Number(props.getProperty('LAST_SNAPSHOT') || 0) > week) {
      withLock_(snapshot_); props.setProperty('LAST_SNAPSHOT', String(Date.now())); status.snapshot = true;
    }
    if (Date.now() - Number(props.getProperty('LAST_BACKUP') || 0) > week) {
      try { backupSheet_(); props.setProperty('LAST_BACKUP', String(Date.now())); status.backup = true; }
      catch (e) { status.backupError = String(e && e.message || e).slice(0, 200); }
    }
    // Movies with no TMDB link (e.g. imported before the key was set): find posters/details. Up to 2 minutes a night.
    if (props.getProperty('TMDB_TOKEN')) {
      var m = matchMovies_(Math.min(started + NIGHTLY_BUDGET_MS, Date.now() + 2 * 60 * 1000));
      status.moviesMatched = m.matched; status.moviesUnmatched = m.unmatched; status.moviesWaiting = m.waiting;
    }
    if (props.getProperty('DISCOGS_TOKEN')) {
      var cutoff = Date.now() - REFRESH_EVERY_DAYS * 864e5;
      var due = readRecords_().filter(function (r) {
        return r.media !== 'movie' && r.discogsId && !(Date.parse(r.valueUpdated) > cutoff);
      }).sort(function (a, b) { return (Date.parse(a.valueUpdated) || 0) - (Date.parse(b.valueUpdated) || 0); });
      for (var i = 0; i < due.length; i++) {
        if (Date.now() - started > NIGHTLY_BUDGET_MS) break;
        var rel;
        try { rel = discogsRelease_(due[i].discogsId); }
        catch (e) { status.failed++; if (/busy/i.test(e.message)) break; continue; }
        try {
          withLock_(function () {
            var fresh = findRecordRow_(due[i].id);
            writeRecordRow_(fresh.rowIndex, applyRelease_(fresh.record, rel));
          });
          status.refreshed++;
        } catch (e) { status.failed++; }
        Utilities.sleep(DISCOGS_GAP_MS);
      }
      status.waiting = Math.max(0, due.length - status.refreshed - status.failed);
    }
  } catch (e) {
    status.error = String(e && e.message || e).slice(0, 200);
  }
  props.setProperty('NIGHTLY_STATUS', JSON.stringify(status));
  return status;
}

/** Titles compare without "The", punctuation or "&" vs "and": "The 'Burbs" = "Burbs". */
function normTitle_(t) {
  return String(t || '').toLowerCase().replace(/&/g, ' and ').replace(/^\s*(the|a|an)\s+/, '').replace(/[^a-z0-9]+/g, '');
}

/**
 * Link movies that have no tmdbId to TMDB, but only on a confident match: same title (ignoring "The"/punctuation)
 * and a year within 1 (disc years can be off by one). Each movie is tried at most once a month (valueUpdated marks
 * the attempt; movies don't use it otherwise). Blank fields are filled; nothing the owner typed is overwritten.
 */
function matchMovies_(deadline) {
  var monthAgo = Date.now() - 30 * 864e5, out = { matched: 0, unmatched: 0, waiting: 0 };
  var todo = readRecords_().filter(function (r) { return r.media === 'movie' && !r.tmdbId && r.title && !(Date.parse(r.valueUpdated) > monthAgo); });
  for (var i = 0; i < todo.length; i++) {
    if (Date.now() > deadline) { out.waiting = todo.length - i; break; }
    var r = todo[i], best = null;
    try {
      var want = normTitle_(r.title), y = Number(r.year) || 0;
      var results = tmdbSearch_(r.title + (y ? ' ' + y : ''));
      for (var k = 0; k < results.length && !best; k++) {
        var c = results[k];
        if (normTitle_(c.title) === want && (!y || !c.year || Math.abs(Number(c.year) - y) <= 1)) best = c;
      }
      var det = best ? tmdbDetails_(best.tmdbId) : null;
      withLock_(function () {
        var fresh = findRecordRow_(r.id), rec = fresh.record;
        if (rec.tmdbId) return;
        if (det) ['tmdbId', 'coverUrl', 'artist', 'runtime', 'genres', 'label', 'year'].forEach(function (f) { if (!rec[f] && det[f]) rec[f] = det[f]; });
        rec.valueUpdated = nowIso_();
        writeRecordRow_(fresh.rowIndex, rec);
      });
      if (det) out.matched++; else out.unmatched++;
    } catch (e) {
      if (/busy|rejected/i.test(e.message)) { out.waiting = todo.length - i; break; }
      out.unmatched++;
    }
    Utilities.sleep(120);
  }
  return out;
}

/* ---- Linking leftover movies by hand (1.7.4) — run from the editor ----
 * 1. suggestMovieLinks(): lists every movie without a tmdbId in a "Link movies" tab, with up to 5 TMDB
 *    candidates each and a "pick" column (prefilled only on an exact title match).
 * 2. Check / fill in the pick column (a candidate id like movie:603 or tv:1399; blank = leave unlinked).
 * 3. applyMovieLinks(): links each picked movie (fills blank fields only) and removes the tab.
 */
var LINK_TAB = 'Link movies';

function movieQuery_(title) {
  return String(title || '').replace(/\s*\((?:TV Series|TV Mini Series)\)/ig, ' ').replace(/\s*\(\d{4}(?:-\d{0,4})?\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

function suggestMovieLinks() {
  var todo = readRecords_().filter(function (r) { return r.media === 'movie' && !r.tmdbId && r.title; });
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var old = ss.getSheetByName(LINK_TAB);
  if (old) ss.deleteSheet(old);
  var sh = ss.insertSheet(LINK_TAB);
  var head = ['id', 'owner', 'title', 'year', 'format', 'pick', 'c1', 'c2', 'c3', 'c4', 'c5'];
  var rows = todo.map(function (r) {
    var q = movieQuery_(r.title), tv = /\(TV (Mini )?Series\)/i.test(r.title), results = [];
    try { results = tmdbSearch_(q + (r.year ? ' ' + r.year : '')); } catch (e) { results = []; }
    if (tv) results.sort(function (a, b) { return (b.kind === 'tv') - (a.kind === 'tv'); });
    var want = normTitle_(q), pick = '';
    var y = Number(r.year) || 0;
    results.some(function (c) { if (normTitle_(c.title) === want && (!tv || c.kind === 'tv') && (tv || !y || !c.year || Math.abs(Number(c.year) - y) <= 1)) { pick = c.tmdbId; return true; } return false; });
    var cands = results.slice(0, 5).map(function (c) { return c.tmdbId + ' · ' + c.title + (c.year ? ' (' + c.year + ')' : ''); });
    while (cands.length < 5) cands.push('');
    Utilities.sleep(120);
    return [r.id, r.owner, r.title, r.year, r.format, pick].concat(cands).map(function (v) { return escapeForSheet_(String(v)); });
  });
  sh.getRange(1, 1, 1, head.length).setValues([head]);
  if (rows.length) sh.getRange(2, 1, rows.length, head.length).setValues(rows);
  var msg = rows.length + ' unlinked movies listed in the "' + LINK_TAB + '" tab.';
  console.log(msg);
  return msg;
}

function applyMovieLinks() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(LINK_TAB);
  if (!sh) throw new Error('Run suggestMovieLinks first.');
  var values = sh.getDataRange().getValues(), linked = 0, skipped = 0, failed = [];
  for (var i = 1; i < values.length; i++) {
    var id = String(values[i][0] || ''), pick = String(values[i][5] || '').trim();
    if (!id || !/^(movie|tv):\d+$/.test(pick)) { skipped++; continue; }
    try {
      var det = tmdbDetails_(pick);
      withLock_(function () {
        var fresh = findRecordRow_(id), rec = fresh.record;
        if (rec.tmdbId) return;
        ['tmdbId', 'coverUrl', 'artist', 'runtime', 'genres', 'label', 'year'].forEach(function (f) { if (!rec[f] && det[f]) rec[f] = det[f]; });
        rec.updatedAt = nowIso_();
        writeRecordRow_(fresh.rowIndex, rec);
      });
      linked++;
    } catch (e) { failed.push(values[i][2] + ': ' + e.message); }
    Utilities.sleep(120);
  }
  if (!failed.length) ss.deleteSheet(sh);
  var msg = 'Linked ' + linked + ', left ' + skipped + ' unlinked' + (failed.length ? '. Failed (tab kept): ' + failed.join('; ') : '.');
  console.log(msg);
  return msg;
}

function nightlyStatus_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('NIGHTLY_STATUS') || 'null'); } catch (e) { return null; }
}

/** Weekly totals per member and media (History), plus each valued record's value (Values). */
function snapshot_() {
  var date = nowIso_().slice(0, 10), totals = {}, vals = [];
  readRecords_().forEach(function (r) {
    var k = r.owner + '|' + r.media;
    totals[k] = totals[k] || { count: 0, value: 0 };
    totals[k].count++;
    if (r.estValue !== '') { totals[k].value += Number(r.estValue) || 0; vals.push([date, r.id, Number(r.estValue)]); }
  });
  var rows = Object.keys(totals).map(function (k) {
    var p = k.split('|');
    return [date, p[0], p[1], totals[k].count, Math.round(totals[k].value * 100) / 100];
  });
  var hs = sheet_('history'), vs = sheet_('values');
  if (rows.length) hs.getRange(hs.getLastRow() + 1, 1, rows.length, 5).setValues(rows);
  if (vals.length) vs.getRange(vs.getLastRow() + 1, 1, vals.length, 3).setValues(vals);
  return rows.length;
}

/** Totals over time for the caller + biggest value changes since about a month ago (or the oldest snapshot). */
function historyFor_(owner, media) {
  owner = requireMember_(owner);
  media = media === 'movie' ? 'movie' : 'vinyl';
  var points = readTable_('history').filter(function (r) { return String(r.owner) === owner && String(r.media || 'vinyl') === media; })
    .map(function (r) { return { date: r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10), count: Number(r.count) || 0, value: Number(r.value) || 0 }; })
    .sort(function (a, b) { return a.date.localeCompare(b.date); });
  var mine = {};
  readRecords_().forEach(function (r) { if (r.owner === owner && r.media === media) mine[r.id] = r; });
  // Compare with the latest snapshot that's at least 4 weeks old; if there isn't one yet, the oldest snapshot.
  var monthAgo = new Date(Date.now() - 28 * 864e5).toISOString().slice(0, 10), snaps = {}, past = {};
  readTable_('values').forEach(function (v) {
    var id = String(v.recordId);
    if (!mine[id]) return;
    (snaps[id] = snaps[id] || []).push({ date: v.date instanceof Date ? v.date.toISOString().slice(0, 10) : String(v.date).slice(0, 10), value: Number(v.estValue) || 0 });
  });
  Object.keys(snaps).forEach(function (id) {
    var list = snaps[id].sort(function (a, b) { return a.date.localeCompare(b.date); });
    var old = list.filter(function (x) { return x.date <= monthAgo; });
    past[id] = old.length ? old[old.length - 1] : list[0];
  });
  var changes = Object.keys(past).map(function (id) {
    var r = mine[id], now = Number(r.estValue) || 0;
    return { id: id, title: r.title, artist: r.artist, coverUrl: r.coverUrl, from: past[id].value, to: now, since: past[id].date, change: Math.round((now - past[id].value) * 100) / 100 };
  }).filter(function (c) { return c.change !== 0 && c.since < nowIso_().slice(0, 10); });
  changes.sort(function (a, b) { return b.change - a.change; });
  return { ok: true, points: points, risers: changes.filter(function (c) { return c.change > 0; }).slice(0, 5),
    fallers: changes.filter(function (c) { return c.change < 0; }).reverse().slice(0, 5), nightly: nightlyStatus_() };
}

/** Copy the whole Sheet into a "Vinyl Vault Backups" Drive folder; keep the newest 8 copies. */
function backupSheet_() {
  var props = PropertiesService.getScriptProperties();
  var folder = null, id = props.getProperty('BACKUPS_FOLDER_ID');
  if (id) { try { folder = DriveApp.getFolderById(id); if (folder.isTrashed()) folder = null; } catch (e) { folder = null; } }
  if (!folder) { folder = DriveApp.createFolder('Vinyl Vault Backups'); props.setProperty('BACKUPS_FOLDER_ID', folder.getId()); }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  DriveApp.getFileById(ss.getId()).makeCopy('Vinyl Vault backup ' + nowIso_().slice(0, 10), folder);
  var files = [], it = folder.getFiles();
  while (it.hasNext()) files.push(it.next());
  files.sort(function (a, b) { return b.getDateCreated().getTime() - a.getDateCreated().getTime(); });
  files.slice(BACKUPS_TO_KEEP).forEach(function (f) { f.setTrashed(true); });
  return files.length;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

var headersChecked_ = {};
function sheet_(key) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEETS[key].name);
  if (!sh && AUTO_TABS[key]) {
    sh = ss.insertSheet(SHEETS[key].name);
    sh.getRange(1, 1, 1, SHEETS[key].headers.length).setValues([SHEETS[key].headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), SHEETS[key].headers.length).setNumberFormat('@');
  }
  if (!sh) throw new Error('Missing "' + SHEETS[key].name + '" tab. Run setup() in the script editor.');
  if (!headersChecked_[key]) { headersChecked_[key] = true; ensureHeaders_(sh, SHEETS[key].headers); }
  return sh;
}

/**
 * Columns added in later versions are appended to the header row the first time a request touches the tab,
 * so values written by position always land under a header (and existing rows simply read '' for them).
 * Never reorders or renames: if the existing headers don't match the start of the list, it stops with an error.
 */
function ensureHeaders_(sh, headers) {
  var have = sh.getRange(1, 1, 1, headers.length).getValues()[0];
  var n = 0;
  while (n < headers.length && have[n] !== '' && have[n] !== null && have[n] !== undefined) n++;
  for (var i = 0; i < n; i++) {
    if (String(have[i]) !== headers[i]) throw new Error('The "' + sh.getName() + '" tab columns were changed by hand (column ' + (i + 1) + ' should be "' + headers[i] + '"). Undo that change or run setup().');
  }
  if (n === headers.length) return;
  sh.getRange(1, n + 1, 1, headers.length - n).setValues([headers.slice(n)]).setFontWeight('bold');
  sh.getRange(1, n + 1, sh.getMaxRows(), headers.length - n).setNumberFormat('@');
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

/**
 * 1.7.3: a save the app sends carries a reqId (new for every tap). If the same request reaches us twice
 * (the connection resent it after a slow response), the second gets the first's answer and changes nothing.
 * Checked inside the lock, so a resend that arrives while the first is still saving waits for it.
 */
function once_(req, fn) {
  var id = typeof req.reqId === 'string' && /^[\w-]{8,64}$/.test(req.reqId) ? 'req:' + req.reqId : '';
  return withLock_(function () {
    var cache = id ? CacheService.getScriptCache() : null;
    var seen = cache && cache.get(id);
    if (seen) return JSON.parse(seen);
    var out = fn();
    if (cache) { var text = JSON.stringify(out); if (text.length < 90000) cache.put(id, text, 60 * 60); }
    return out;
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
