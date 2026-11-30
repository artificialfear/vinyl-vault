// Backend tests: loads apps-script/Code.gs in a vm with in-memory Apps Script mocks.
// Run: node tests/backend.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

function makeEnv(props) {
  const sheets = [];
  function makeSheet(name) {
    const data = []; // array of rows
    const sh = {
      _data: data,
      getName: () => name,
      getMaxRows: () => Math.max(1000, data.length),
      getLastRow: () => data.length,
      setFrozenRows: () => sh,
      appendRow(row) {
        // Real Sheets: a value starting with "'" is stored without the apostrophe in text cells.
        data.push(row.map(storeValue));
        return sh;
      },
      deleteRow(i) { data.splice(i - 1, 1); },
      getDataRange() { return sh.getRange(1, 1, Math.max(data.length, 1), Math.max(...data.map(r => r.length), 1)); },
      getRange(r, c, nr, nc) {
        nr = nr || 1; nc = nc || 1;
        const range = {
          getValues() {
            const out = [];
            for (let i = 0; i < nr; i++) {
              const row = data[r - 1 + i] || [];
              const o = [];
              for (let j = 0; j < nc; j++) o.push(row[c - 1 + j] === undefined ? '' : row[c - 1 + j]);
              out.push(o);
            }
            return out;
          },
          setValues(vals) {
            assert.strictEqual(vals.length, nr, 'setValues row count mismatch');
            vals.forEach((row, i) => {
              assert.strictEqual(row.length, nc, 'setValues col count mismatch');
              while (data.length < r + i) data.push([]);
              row.forEach((v, j) => { data[r - 1 + i][c - 1 + j] = storeValue(v); });
            });
            return range;
          },
          setFontWeight: () => range,
          setNumberFormat: () => range
        };
        return range;
      }
    };
    return sh;
  }
  function storeValue(v) {
    if (typeof v === 'string' && /^=/.test(v)) throw new Error('Formula written to sheet: ' + v);
    if (typeof v === 'string' && v.charAt(0) === "'") return v.slice(1);
    return v;
  }
  const ss = {
    getId: () => 'SS1',
    getSheetByName: n => sheets.find(s => s.getName() === n) || null,
    insertSheet: n => { const s = makeSheet(n); sheets.push(s); return s; },
    getSheets: () => sheets.slice(),
    deleteSheet: s => sheets.splice(sheets.indexOf(s), 1)
  };
  const fetchLog = [];
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }) },
    DriveApp: (function () {
      let n = 0;
      const folders = {}, files = {};
      function iter(list) { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; }
      const api = {
        Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' }, Permission: { VIEW: 'VIEW' },
        _folders: folders, _files: files,
        createFolder(name) {
          const id = 'folder' + (++n);
          const folder = folders[id] = { name, trashed: false, _files: [], getId: () => id, getName: () => name, getUrl: () => 'https://drive.google.com/drive/folders/' + id, isTrashed: () => folder.trashed,
            getFiles: () => iter(folder._files.filter(f => !f.trashed)),
            createFile(blob) {
              const fid = 'file' + (++n);
              const created = new Date(Date.UTC(2026, 0, 1) + n * 1000);
              const file = files[fid] = { blob, sharing: null, trashed: false, parent: folder, getId: () => fid, getDateCreated: () => created,
                setSharing(a, p) { file.sharing = a + ':' + p; return file; }, setTrashed(t) { file.trashed = t; return file; },
                getParents: () => iter([folder]) };
              folder._files.push(file);
              return file;
            } };
          return folder;
        },
        getFolderById(id) { if (!folders[id]) throw new Error('No folder'); return folders[id]; },
        getFileById(id) {
          if (id === 'SS1') return { makeCopy: (name, folder) => { const f = folder.createFile({ name }); f.name = name; return f; } };
          if (!files[id]) throw new Error('No file'); return files[id];
        },
        _addStrayFile(id) { const f = files[id] = { trashed: false, getId: () => id, setTrashed(t) { f.trashed = t; }, getParents: () => iter([{ getId: () => 'someOtherFolder' }]) }; return f; }
      };
      return api;
    })(),
    Logger: { log() {} },
    ScriptApp: (function () {
      const triggers = [];
      return {
        _triggers: triggers,
        getProjectTriggers: () => triggers.slice(),
        deleteTrigger: t => triggers.splice(triggers.indexOf(t), 1),
        newTrigger: fn => ({ timeBased: () => ({ everyDays: d => ({ atHour: hr => ({ create: () => { const t = { fn, d, hr, getHandlerFunction: () => fn }; triggers.push(t); return t; } }) }) }) })
      };
    })(),
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    CacheService: (function () { const m = {}; return { _m: m, getScriptCache: () => ({ get: k => (k in m ? m[k] : null), put: (k, v) => { assert.ok(v.length < 100000, 'cache value too big'); m[k] = v; } }) }; })(),
    Utilities: { DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, text) => Array.from(crypto.createHash('sha256').update(text, 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
      sleep: ms => { ctx._clock += ms; }, getUuid: () => crypto.randomUUID(), base64Decode: b => Array.from(Buffer.from(b, 'base64')), newBlob: (bytes, mime, name) => ({ bytes, mime, name }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput(s) { return { _s: s, setMimeType() { return this; }, getContent() { return this._s; } }; }
    },
    UrlFetchApp: {
      _handler: null,
      fetch(url, opts) {
        fetchLog.push({ url, opts });
        const r = ctx.UrlFetchApp._handler(url, opts);
        return { getResponseCode: () => r.code, getContentText: () => JSON.stringify(r.body) };
      }
    },
    console
  };
  ctx._clock = 0;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8'), ctx);
  ctx.setup();
  ctx.fetchLog = fetchLog;
  ctx.ss = ss;
  return ctx;
}

function call(ctx, body) {
  return JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
}

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + e.stack); process.exitCode = 1; }
}

const CODE = 'spin-the-black-circle';
function env(extra) { return makeEnv(Object.assign({ FAMILY_CODE: CODE }, extra || {})); }
function withMembers(ctx, ...names) { names.forEach(n => assert.ok(call(ctx, { code: CODE, action: 'addMember', name: n }).ok)); return ctx; }
function addRec(ctx, owner, record) { return call(ctx, { code: CODE, action: 'add', owner, record }); }

console.log('Vinyl Vault backend');

test('setup creates the three tabs with headers', () => {
  const ctx = env();
  ['Records', 'Members', 'Plays'].forEach(n => assert.ok(ctx.ss.getSheetByName(n), n));
  assert.deepStrictEqual(ctx.ss.getSheetByName('Plays')._data[0], ['recordId', 'owner', 'playedAt']);
});

test('missing FAMILY_CODE is a setup error', () => {
  const ctx = makeEnv({});
  const out = call(ctx, { code: 'x', action: 'ping' });
  assert.strictEqual(out.ok, false);
  assert.match(out.error, /FAMILY_CODE/);
});

test('wrong passcode returns authError', () => {
  const out = call(env(), { code: 'nope', action: 'list' });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.authError, true);
});

test('bad JSON body is rejected cleanly', () => {
  const ctx = env();
  const out = JSON.parse(ctx.doPost({ postData: { contents: '{nope' } }).getContent());
  assert.strictEqual(out.ok, false);
});

test('ping reports discogs availability', () => {
  assert.strictEqual(call(env(), { code: CODE, action: 'ping' }).discogs, false);
  assert.strictEqual(call(env({ DISCOGS_TOKEN: 't' }), { code: CODE, action: 'ping' }).discogs, true);
});

test('addMember assigns colors and dedupes case-insensitively', () => {
  const ctx = env();
  const a = call(ctx, { code: CODE, action: 'addMember', name: 'Mat' });
  const b = call(ctx, { code: CODE, action: 'addMember', name: 'chris' });
  const c = call(ctx, { code: CODE, action: 'addMember', name: 'MAT' });
  assert.notStrictEqual(a.member.color, b.member.color);
  assert.strictEqual(c.member.name, 'Mat');
  assert.strictEqual(call(ctx, { code: CODE, action: 'list' }).members.length, 2);
});

test('add requires a known member and artist + title', () => {
  const ctx = withMembers(env(), 'Mat');
  assert.match(addRec(ctx, 'Stranger', { artist: 'A', title: 'B' }).error, /Pick your name/);
  assert.match(addRec(ctx, 'Mat', { artist: 'A' }).error, /required/);
});

test('add stores record, ignores server-controlled fields, coerces numbers', () => {
  const ctx = withMembers(env(), 'Mat');
  const out = addRec(ctx, 'Mat', {
    artist: 'Pink Floyd', title: 'Animals', year: '1977', catno: '1-34474', pricePaid: '$24.99',
    estValue: '40', spins: 99, owner: 'Hacker', id: 'forced', mediaGrade: 'VG+', sleeveGrade: 'Bogus',
    coverUrl: 'http://insecure.example/x.jpg'
  });
  assert.ok(out.ok, out.error);
  const r = out.record;
  assert.strictEqual(r.owner, 'Mat');
  assert.notStrictEqual(r.id, 'forced');
  assert.strictEqual(r.spins, 0);
  assert.strictEqual(r.pricePaid, 24.99);
  assert.strictEqual(r.estValue, 40);
  assert.strictEqual(r.catno, '1-34474');
  assert.strictEqual(r.mediaGrade, 'VG+');
  assert.strictEqual(r.sleeveGrade, '');
  assert.strictEqual(r.coverUrl, '');
  const listed = call(ctx, { code: CODE, action: 'list' }).records;
  assert.strictEqual(listed.length, 1);
  assert.strictEqual(listed[0].title, 'Animals');
});

test('negative or non-numeric prices are rejected', () => {
  const ctx = withMembers(env(), 'Mat');
  assert.match(addRec(ctx, 'Mat', { artist: 'A', title: 'B', pricePaid: '-5' }).error, /number/);
  assert.match(addRec(ctx, 'Mat', { artist: 'A', title: 'B', estValue: 'lots' }).error, /number/);
});

test('formula-looking text is neutralized and reads back unchanged', () => {
  const ctx = withMembers(env(), 'Mat');
  const out = addRec(ctx, 'Mat', { artist: '+44', title: '=HYPERLINK("x")', notes: '-M- live' });
  assert.ok(out.ok, out.error);
  const r = call(ctx, { code: CODE, action: 'list' }).records[0];
  assert.strictEqual(r.artist, '+44');
  assert.strictEqual(r.title, '=HYPERLINK("x")');
  assert.strictEqual(r.notes, '-M- live');
});

test('spin, update and value refresh never write formula-looking text raw (bug before 1.7.0)', () => {
  const ctx = withMembers(env({ DISCOGS_TOKEN: 't' }), 'Mat');
  ctx.UrlFetchApp._handler = () => ({ code: 200, body: { id: 1, lowest_price: 5 } });
  const id = addRec(ctx, 'Mat', { artist: '+44', title: '@home', notes: '=HYPERLINK("x")', discogsId: '1' }).record.id;
  assert.ok(call(ctx, { code: CODE, action: 'spin', owner: 'Mat', id }).ok);
  assert.ok(call(ctx, { code: CODE, action: 'update', owner: 'Mat', id, record: { shelf: 'B' } }).ok);
  assert.ok(call(ctx, { code: CODE, action: 'refreshValue', owner: 'Mat', id }).ok);
  const r = call(ctx, { code: CODE, action: 'list' }).records[0];
  assert.strictEqual(r.notes, '=HYPERLINK("x")'); assert.strictEqual(r.artist, '+44'); assert.strictEqual(r.title, '@home'); assert.strictEqual(r.spins, 1);
});

test('readback also strips an apostrophe Sheets kept', () => {
  const ctx = withMembers(env(), 'Mat');
  const id = addRec(ctx, 'Mat', { artist: 'X', title: 'Y' }).record.id;
  const sh = ctx.ss.getSheetByName('Records');
  sh._data[1][2] = "'+44";
  const r = call(ctx, { code: CODE, action: 'list' }).records.find(x => x.id === id);
  assert.strictEqual(r.artist, '+44');
});

test('update: owner only, merges fields, keeps spins', () => {
  const ctx = withMembers(env(), 'Mat', 'Chris');
  const id = addRec(ctx, 'Mat', { artist: 'Tool', title: 'Lateralus', shelf: 'A' }).record.id;
  call(ctx, { code: CODE, action: 'spin', owner: 'Mat', id });
  assert.match(call(ctx, { code: CODE, action: 'update', owner: 'Chris', id, record: { shelf: 'B' } }).error, /own records/);
  const out = call(ctx, { code: CODE, action: 'update', owner: 'Mat', id, record: { shelf: 'B', spins: 0 } });
  assert.ok(out.ok, out.error);
  assert.strictEqual(out.record.shelf, 'B');
  assert.strictEqual(out.record.artist, 'Tool');
  assert.strictEqual(out.record.spins, 1);
});

test('update cannot blank out artist/title', () => {
  const ctx = withMembers(env(), 'Mat');
  const id = addRec(ctx, 'Mat', { artist: 'Tool', title: 'Lateralus' }).record.id;
  assert.match(call(ctx, { code: CODE, action: 'update', owner: 'Mat', id, record: { title: '' } }).error, /required/);
});

test('spin increments, sets lastPlayed, logs to Plays', () => {
  const ctx = withMembers(env(), 'Mat');
  const id = addRec(ctx, 'Mat', { artist: 'Ghost', title: 'Meliora' }).record.id;
  call(ctx, { code: CODE, action: 'spin', owner: 'Mat', id });
  const out = call(ctx, { code: CODE, action: 'spin', owner: 'Mat', id });
  assert.strictEqual(out.record.spins, 2);
  assert.ok(out.record.lastPlayed);
  assert.strictEqual(ctx.ss.getSheetByName('Plays')._data.length, 3);
});

test('unspin removes the latest play and restores previous lastPlayed', () => {
  const ctx = withMembers(env(), 'Mat', 'Chris');
  const id = addRec(ctx, 'Mat', { artist: 'Ghost', title: 'Meliora' }).record.id;
  const other = addRec(ctx, 'Mat', { artist: 'Tool', title: 'Lateralus' }).record.id;
  const first = call(ctx, { code: CODE, action: 'spin', owner: 'Mat', id }).record.lastPlayed;
  call(ctx, { code: CODE, action: 'spin', owner: 'Mat', id: other });
  const plays = ctx.ss.getSheetByName('Plays')._data;
  plays[1][2] = '2026-01-01T00:00:00.000Z'; // make the first spin clearly older
  call(ctx, { code: CODE, action: 'spin', owner: 'Mat', id });
  assert.strictEqual(plays.length, 4);
  assert.match(call(ctx, { code: CODE, action: 'unspin', owner: 'Chris', id }).error, /own records/);
  const out = call(ctx, { code: CODE, action: 'unspin', owner: 'Mat', id });
  assert.ok(out.ok, out.error);
  assert.strictEqual(out.record.spins, 1);
  assert.strictEqual(out.record.lastPlayed, '2026-01-01T00:00:00.000Z');
  assert.strictEqual(plays.length, 3);
  assert.ok(plays.some(r => r[0] === other), 'other record\'s play untouched');
  const again = call(ctx, { code: CODE, action: 'unspin', owner: 'Mat', id });
  assert.strictEqual(again.record.spins, 0);
  assert.strictEqual(again.record.lastPlayed, '');
  assert.match(call(ctx, { code: CODE, action: 'unspin', owner: 'Mat', id }).error, /no spin to undo/);
  void first;
});

test('myPlays returns only the caller\'s plays', () => {
  const ctx = withMembers(env(), 'Mat', 'Chris');
  const a = addRec(ctx, 'Mat', { artist: 'A', title: 'One' }).record.id;
  const b = addRec(ctx, 'Chris', { artist: 'B', title: 'Two' }).record.id;
  call(ctx, { code: CODE, action: 'spin', owner: 'Mat', id: a });
  call(ctx, { code: CODE, action: 'spin', owner: 'Mat', id: a });
  call(ctx, { code: CODE, action: 'spin', owner: 'Chris', id: b });
  const out = call(ctx, { code: CODE, action: 'myPlays', owner: 'Mat' });
  assert.ok(out.ok, out.error);
  assert.strictEqual(out.plays.length, 2);
  assert.ok(out.plays.every(p => p.recordId === a && p.playedAt));
  assert.match(call(ctx, { code: CODE, action: 'myPlays', owner: 'Nobody' }).error, /Pick your name/);
});

test('delete: owner only, removes the right row', () => {
  const ctx = withMembers(env(), 'Mat', 'Chris');
  const a = addRec(ctx, 'Mat', { artist: 'A', title: 'One' }).record.id;
  const b = addRec(ctx, 'Mat', { artist: 'B', title: 'Two' }).record.id;
  assert.match(call(ctx, { code: CODE, action: 'delete', owner: 'Chris', id: a }).error, /own records/);
  assert.ok(call(ctx, { code: CODE, action: 'delete', owner: 'Mat', id: a }).ok);
  const left = call(ctx, { code: CODE, action: 'list' }).records;
  assert.deepStrictEqual(left.map(r => r.id), [b]);
  assert.match(call(ctx, { code: CODE, action: 'delete', owner: 'Mat', id: a }).error, /not found/);
});

test('tracklist is sanitized JSON', () => {
  const ctx = withMembers(env(), 'Mat');
  const r = addRec(ctx, 'Mat', { artist: 'A', title: 'B', tracklist: JSON.stringify([{ position: 'A1', title: 'Song', duration: '3:00', extra: 'x' }]) }).record;
  assert.deepStrictEqual(JSON.parse(r.tracklist), [{ position: 'A1', title: 'Song', duration: '3:00' }]);
  const bad = addRec(ctx, 'Mat', { artist: 'A', title: 'C', tracklist: 'not json' }).record;
  assert.strictEqual(bad.tracklist, '');
});

test('discogs actions need a token', () => {
  const out = call(env(), { code: CODE, action: 'discogsSearch', q: 'tool' });
  assert.match(out.error, /DISCOGS_TOKEN/);
});

test('discogsSearch maps results and sends auth header', () => {
  const ctx = env({ DISCOGS_TOKEN: 'tok' });
  ctx.UrlFetchApp._handler = () => ({ code: 200, body: { results: [{ id: 123, title: 'Tool - Lateralus', year: '2005', label: ['Volcano'], catno: '82876', country: 'US', format: ['Vinyl', 'LP', 'Picture Disc'], thumb: 'https://i.discogs.com/t.jpg', cover_image: 'https://i.discogs.com/c.jpg' }] } });
  const out = call(ctx, { code: CODE, action: 'discogsSearch', q: 'tool lateralus' });
  assert.ok(out.ok, out.error);
  assert.deepStrictEqual(out.results[0], { discogsId: '123', title: 'Tool - Lateralus', artist: 'Tool', album: 'Lateralus', year: '2005', label: 'Volcano', catno: '82876', country: 'US', format: 'Vinyl, LP, Picture Disc', thumb: 'https://i.discogs.com/t.jpg', cover: 'https://i.discogs.com/c.jpg' });
  const sent = ctx.fetchLog[0];
  assert.match(sent.url, /format=Vinyl/);
  assert.match(sent.url, /q=tool%20lateralus/);
  assert.strictEqual(sent.opts.headers.Authorization, 'Discogs token=tok');
  assert.ok(sent.opts.headers['User-Agent']);
});

test('discogsRelease maps fields and strips (2) suffixes', () => {
  const ctx = env({ DISCOGS_TOKEN: 'tok' });
  ctx.UrlFetchApp._handler = () => ({ code: 200, body: {
    id: 55, title: 'Ænima', year: 1996, country: 'US', artists_sort: 'Tool (2)',
    labels: [{ name: 'Zoo Entertainment (2)', catno: '61422-31087-1' }],
    formats: [{ name: 'Vinyl', qty: '2', descriptions: ['LP', 'Album'], text: 'Gatefold' }],
    images: [{ uri: 'https://i.discogs.com/big.jpg' }],
    tracklist: [{ type_: 'heading', title: 'Side A' }, { type_: 'track', position: 'A1', title: 'Stinkfist', duration: '5:11' }],
    lowest_price: 89.5, num_for_sale: 12
  } });
  const rel = call(ctx, { code: CODE, action: 'discogsRelease', discogsId: '55' }).release;
  assert.strictEqual(rel.artist, 'Tool');
  assert.strictEqual(rel.label, 'Zoo Entertainment');
  assert.strictEqual(rel.year, '1996');
  assert.strictEqual(rel.format, '2× Vinyl LP, Album Gatefold');
  assert.strictEqual(rel.lowestPrice, 89.5);
  assert.deepStrictEqual(JSON.parse(rel.tracklist), [{ position: 'A1', title: 'Stinkfist', duration: '5:11' }]);
});

test('Discogs rate limit gives a friendly error', () => {
  const ctx = env({ DISCOGS_TOKEN: 'tok' });
  ctx.UrlFetchApp._handler = () => ({ code: 429, body: {} });
  assert.match(call(ctx, { code: CODE, action: 'discogsSearch', q: 'x' }).error, /busy/);
});

test('refreshValue updates estValue, or reports no listings', () => {
  const ctx = withMembers(env({ DISCOGS_TOKEN: 'tok' }), 'Mat', 'Chris');
  const id = addRec(ctx, 'Mat', { artist: 'Tool', title: 'Ænima', discogsId: '55', estValue: '10' }).record.id;
  let price = 72;
  ctx.UrlFetchApp._handler = () => ({ code: 200, body: { id: 55, title: 'Ænima', lowest_price: price } });
  const out = call(ctx, { code: CODE, action: 'refreshValue', owner: 'Mat', id });
  assert.ok(out.ok, out.error);
  assert.strictEqual(out.record.estValue, 72);
  assert.ok(out.record.valueUpdated);
  price = null;
  const none = call(ctx, { code: CODE, action: 'refreshValue', owner: 'Mat', id });
  assert.strictEqual(none.noListings, true);
  assert.strictEqual(none.record.estValue, 72);
  assert.match(call(ctx, { code: CODE, action: 'refreshValue', owner: 'Chris', id }).error, /own records/);
  const plain = addRec(ctx, 'Mat', { artist: 'X', title: 'Y' }).record.id;
  assert.match(call(ctx, { code: CODE, action: 'refreshValue', owner: 'Mat', id: plain }).error, /not linked/);
});

test('search modes build the right Discogs query', () => {
  const ctx = env({ DISCOGS_TOKEN: 'tok' });
  ctx.UrlFetchApp._handler = () => ({ code: 200, body: { results: [{ id: 9, title: 'Pink Floyd* - Animals', label: ['Harvest (2)'], format: ['Vinyl'] }] } });
  const bc = call(ctx, { code: CODE, action: 'discogsSearch', mode: 'barcode', q: '0 77774-6031 2 9' });
  assert.match(ctx.fetchLog.at(-1).url, /barcode=077774603129(&|$)/);
  assert.doesNotMatch(ctx.fetchLog.at(-1).url, /[?&]q=/);
  assert.strictEqual(bc.results[0].artist, 'Pink Floyd');
  assert.strictEqual(bc.results[0].album, 'Animals');
  assert.strictEqual(bc.results[0].label, 'Harvest');
  call(ctx, { code: CODE, action: 'discogsSearch', mode: 'catno', q: 'SHVL 815' });
  assert.match(ctx.fetchLog.at(-1).url, /catno=SHVL%20815/);
  call(ctx, { code: CODE, action: 'discogsSearch', mode: 'fields', fields: { artist: 'Tool', title: 'Ænima' } });
  assert.match(ctx.fetchLog.at(-1).url, /artist=Tool&release_title=%C3%86nima/);
  assert.match(ctx.fetchLog.at(-1).url, /per_page=5/);
  assert.match(call(ctx, { code: CODE, action: 'discogsSearch', mode: 'barcode', q: '123' }).error, /too short/);
});

test('barcode search retries UPC/EAN variant when empty', () => {
  const ctx = env({ DISCOGS_TOKEN: 'tok' });
  ctx.UrlFetchApp._handler = (url) => ({ code: 200, body: { results: /barcode=0077774603129/.test(url) ? [{ id: 1, title: 'A - B' }] : [] } });
  const out = call(ctx, { code: CODE, action: 'discogsSearch', mode: 'barcode', q: '077774603129' });
  assert.strictEqual(out.results.length, 1);
  assert.strictEqual(ctx.fetchLog.length, 2);
});

test('bulkAdd writes all rows in one go, skips incomplete ones', () => {
  const ctx = withMembers(env(), 'Mat');
  addRec(ctx, 'Mat', { artist: 'Existing', title: 'Row' });
  const out = call(ctx, { code: CODE, action: 'bulkAdd', owner: 'Mat', records: [
    { artist: 'A', title: 'One', mediaGrade: 'VG+', discogsId: '1' },
    { artist: '', title: 'No artist' },
    { artist: 'B', title: 'Two', pricePaid: 'bad' },
    { artist: 'C', title: 'Three', shelf: 'Crate C' }
  ] });
  assert.ok(out.ok, out.error);
  assert.strictEqual(out.records.length, 2);
  assert.strictEqual(out.skipped, 2);
  const all = call(ctx, { code: CODE, action: 'list' }).records;
  assert.deepStrictEqual(all.map(r => r.title), ['Row', 'One', 'Three']);
  assert.ok(all.every(r => r.owner === 'Mat' && r.id));
  assert.match(call(ctx, { code: CODE, action: 'bulkAdd', owner: 'Mat', records: new Array(201).fill({ artist: 'x', title: 'y' }) }).error, /at most 200/);
});

test('bulkAdd: the same batch sent twice is written once', () => {
  const ctx = withMembers(env(), 'Chris');
  const batch = [{ media: 'movie', title: 'The Goonies', year: '1985', format: 'Blu-ray' }, { media: 'movie', title: 'Dune', year: '2021', format: 'Blu-ray' }];
  const a = call(ctx, { code: CODE, action: 'bulkAdd', owner: 'Chris', records: batch });
  assert.ok(a.ok, a.error);
  const b = call(ctx, { code: CODE, action: 'bulkAdd', owner: 'Chris', records: JSON.parse(JSON.stringify(batch)) });
  assert.ok(b.ok, b.error);
  assert.strictEqual(b.repeated, true);
  assert.deepStrictEqual(b.records.map(r => r.id).sort(), a.records.map(r => r.id).sort(), 'returns the rows already written');
  assert.strictEqual(call(ctx, { code: CODE, action: 'list' }).records.length, 2);
  // A different batch (or the same batch for someone else) still goes in.
  const c = call(ctx, { code: CODE, action: 'bulkAdd', owner: 'Chris', records: [batch[0], { media: 'movie', title: 'Alien', format: 'Blu-ray' }] });
  assert.ok(!c.repeated && c.records.length === 2);
  assert.strictEqual(call(ctx, { code: CODE, action: 'list' }).records.length, 4);
});

test('a resent save (same reqId) is applied once; a new tap (new reqId) is applied again', () => {
  const ctx = withMembers(env(), 'Amanda');
  const req = { code: CODE, action: 'add', owner: 'Amanda', record: { artist: 'Quarterflash', title: 'Quarterflash' }, reqId: 'a1b2c3d4-0001' };
  const first = call(ctx, req);
  const again = call(ctx, JSON.parse(JSON.stringify(req)));
  assert.ok(first.ok && again.ok);
  assert.strictEqual(again.record.id, first.record.id, 'resend gets the first answer');
  assert.strictEqual(call(ctx, { code: CODE, action: 'list' }).records.length, 1);
  assert.ok(call(ctx, Object.assign({}, req, { reqId: 'a1b2c3d4-0002' })).ok);
  assert.strictEqual(call(ctx, { code: CODE, action: 'list' }).records.length, 2, 'a real second copy still goes in');
  assert.ok(call(ctx, Object.assign({}, req, { reqId: undefined })).ok, 'older apps without reqId still work');
  // plays: a resent spin counts once
  const id = first.record.id;
  call(ctx, { code: CODE, action: 'spin', owner: 'Amanda', id, reqId: 'spin-000001' });
  call(ctx, { code: CODE, action: 'spin', owner: 'Amanda', id, reqId: 'spin-000001' });
  assert.strictEqual(call(ctx, { code: CODE, action: 'list' }).records.find(r => r.id === id).spins, 1);
  // a failed save isn't remembered, so retrying it can still succeed
  const bad = { code: CODE, action: 'add', owner: 'Amanda', record: { artist: '', title: '' }, reqId: 'bad-0000001' };
  assert.ok(!call(ctx, bad).ok);
  assert.ok(call(ctx, Object.assign({}, bad, { record: { artist: 'A', title: 'B' } })).ok);
});

test('removeImportDuplicates moves a twice-written batch to Deleted, keeps real second copies', () => {
  const ctx = withMembers(env(), 'Chris', 'Mat');
  const batch = [{ media: 'movie', title: 'Godzilla', year: '2014', format: 'Blu-ray' }, { media: 'movie', title: 'The Goonies', year: '1985', format: 'Blu-ray' }];
  call(ctx, { code: CODE, action: 'bulkAdd', owner: 'Chris', records: batch });
  call(ctx, { code: CODE, action: 'bulkAdd', owner: 'Chris', records: [batch[0], batch[1], { media: 'movie', title: 'x' }] }); // differs → written
  call(ctx, { code: CODE, action: 'bulkAdd', owner: 'Chris', records: [{ media: 'movie', title: 'Twins', format: 'DVD' }, { media: 'movie', title: 'Twins', format: 'DVD' }] }); // same batch: two copies
  call(ctx, { code: CODE, action: 'bulkAdd', owner: 'Mat', records: batch }); // someone else's
  addRec(ctx, 'Chris', { media: 'movie', title: 'Alien', format: 'Blu-ray' });
  addRec(ctx, 'Chris', { media: 'movie', title: 'Alien', format: 'Blu-ray' });
  const sh = ctx.ss.getSheetByName('Records');
  const h = sh._data[0], at = h.indexOf('addedAt'), ti = h.indexOf('title');
  const stamp = ['', '2026-11-29T20:52:40.000Z', '2026-11-29T20:52:40.000Z', '2026-11-29T20:52:56.000Z', '2026-11-29T20:52:56.000Z', '2026-11-29T20:52:56.000Z',
    '2026-11-29T20:53:10.000Z', '2026-11-29T20:53:10.000Z', '2026-11-29T20:53:20.000Z', '2026-11-29T20:53:20.000Z', '2026-11-01T10:00:00.000Z', '2026-11-29T21:00:00.000Z'];
  sh._data.forEach((row, i) => { if (i) row[at] = stamp[i]; });
  const msg = vm.runInContext('removeImportDuplicates()', ctx);
  assert.strictEqual(msg, 'Moved 2 duplicates to the Deleted tab.');
  const left = call(ctx, { code: CODE, action: 'list' }).records;
  assert.deepStrictEqual(left.filter(r => r.owner === 'Chris').map(r => r.title), ['Godzilla', 'The Goonies', 'x', 'Twins', 'Twins', 'Alien', 'Alien']);
  assert.strictEqual(left.filter(r => r.owner === 'Mat').length, 2);
  const del = call(ctx, { code: CODE, action: 'deleted', owner: 'Chris' }).records;
  assert.deepStrictEqual(del.map(r => r.title).sort(), ['Godzilla', 'The Goonies']);
  assert.strictEqual(vm.runInContext('removeImportDuplicates()', ctx), 'Moved 0 duplicates to the Deleted tab.');
});

test('discogsCollection maps vinyl items, grades and notes', () => {
  const ctx = env({ DISCOGS_TOKEN: 'tok' });
  ctx.UrlFetchApp._handler = (url) => ({ code: 200, body: {
    pagination: { page: 1, pages: 3, items: 250 },
    releases: [
      { id: 1, notes: [{ field_id: 1, value: 'Very Good Plus (VG+)' }, { field_id: 2, value: 'Near Mint (NM or M-)' }, { field_id: 3, value: 'Gift from Dad' }],
        basic_information: { id: 1, title: 'Rumours', year: 1977, cover_image: 'https://i.discogs.com/r.jpg',
          artists: [{ name: 'Fleetwood Mac', anv: '', join: '' }], labels: [{ name: 'Warner Bros. Records', catno: 'BSK 3010' }],
          formats: [{ name: 'Vinyl', qty: '1', descriptions: ['LP', 'Album'] }] } },
      { id: 2, basic_information: { id: 2, title: 'CD thing', artists: [{ name: 'X' }], formats: [{ name: 'CD' }] } },
      { id: 3, notes: [{ field_id: 1, value: 'Good Plus (G+)' }], basic_information: { id: 3, title: 'Duet', year: 0,
          artists: [{ name: 'Simon (3)', join: '&' }, { name: 'Garfunkel' }], labels: [], formats: [{ name: 'Vinyl', qty: '2', descriptions: ['LP'] }] } }
    ] } });
  const out = call(ctx, { code: CODE, action: 'discogsCollection', username: 'https://www.discogs.com/user/matdigs/collection', page: 1 });
  assert.ok(out.ok, out.error);
  assert.match(ctx.fetchLog[0].url, /\/users\/matdigs\/collection\/folders\/0\/releases\?per_page=100&sort=artist&page=1/);
  assert.strictEqual(out.items.length, 2);
  assert.strictEqual(out.nonVinyl, 1);
  assert.strictEqual(out.pages, 3);
  assert.deepStrictEqual(
    [out.items[0].artist, out.items[0].mediaGrade, out.items[0].sleeveGrade, out.items[0].notes, out.items[0].catno, out.items[0].format],
    ['Fleetwood Mac', 'VG+', 'NM', 'Gift from Dad', 'BSK 3010', 'Vinyl LP, Album']);
  assert.strictEqual(out.items[1].artist, 'Simon & Garfunkel');
  assert.strictEqual(out.items[1].mediaGrade, 'G+');
  assert.strictEqual(out.items[1].year, '');
});

test('private or missing collection gives a helpful error', () => {
  const ctx = env({ DISCOGS_TOKEN: 'tok' });
  ctx.UrlFetchApp._handler = () => ({ code: 403, body: {} });
  assert.match(call(ctx, { code: CODE, action: 'discogsCollection', username: 'someone' }).error, /public/);
  ctx.UrlFetchApp._handler = () => ({ code: 404, body: {} });
  assert.match(call(ctx, { code: CODE, action: 'discogsCollection', username: 'nobody' }).error, /public/);
  assert.match(call(ctx, { code: CODE, action: 'discogsCollection', username: 'bad name!' }).error, /username/);
});

test('refreshValue fills empty details but keeps typed ones', () => {
  const ctx = withMembers(env({ DISCOGS_TOKEN: 'tok' }), 'Mat');
  const id = addRec(ctx, 'Mat', { artist: 'Tool', title: 'Ænima', discogsId: '55', label: 'My label' }).record.id;
  ctx.UrlFetchApp._handler = () => ({ code: 200, body: { id: 55, title: 'Ænima', year: 1996, labels: [{ name: 'Zoo', catno: 'Z-1' }],
    images: [{ uri: 'https://i.discogs.com/a.jpg' }], tracklist: [{ position: 'A1', title: 'Stinkfist', duration: '5:11' }], lowest_price: 50 } });
  const r = call(ctx, { code: CODE, action: 'refreshValue', owner: 'Mat', id }).record;
  assert.strictEqual(r.label, 'My label');
  assert.strictEqual(r.catno, 'Z-1');
  assert.strictEqual(r.year, '1996');
  assert.strictEqual(r.coverUrl, 'https://i.discogs.com/a.jpg');
  assert.strictEqual(JSON.parse(r.tracklist)[0].title, 'Stinkfist');
  assert.strictEqual(r.estValue, 50);
});

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('uploadCover saves to a covers folder, shares by link, returns a viewable URL', () => {
  const ctx = withMembers(env(), 'Mat');
  const out = call(ctx, { code: CODE, action: 'uploadCover', owner: 'Mat', mime: 'image/png', data: 'data:image/png;base64,' + PNG_1PX });
  assert.ok(out.ok, out.error);
  const m = out.url.match(/^https:\/\/drive\.google\.com\/thumbnail\?id=(file\d+)&sz=w1000$/);
  assert.ok(m, out.url);
  const file = ctx.DriveApp._files[m[1]];
  assert.strictEqual(file.sharing, 'ANYONE_WITH_LINK:VIEW');
  assert.strictEqual(file.parent.name, 'Vinyl Vault Covers');
  assert.strictEqual(file.blob.mime, 'image/png');
  assert.match(file.blob.name, /^Mat-\d+\.png$/);
  // second upload reuses the same folder
  const out2 = call(ctx, { code: CODE, action: 'uploadCover', owner: 'Mat', mime: 'image/jpeg', data: PNG_1PX });
  const f2 = ctx.DriveApp._files[out2.url.match(/id=(file\d+)/)[1]];
  assert.strictEqual(f2.parent, file.parent);
  assert.strictEqual(Object.keys(ctx.DriveApp._folders).length, 1);
});

test('uploadCover rejects bad input', () => {
  const ctx = withMembers(env(), 'Mat');
  assert.match(call(ctx, { code: CODE, action: 'uploadCover', owner: 'Mat', mime: 'image/gif', data: PNG_1PX }).error, /JPEG, PNG or WebP/);
  assert.match(call(ctx, { code: CODE, action: 'uploadCover', owner: 'Mat', mime: 'image/jpeg', data: 'not base64!!' }).error, /could not be read/);
  assert.match(call(ctx, { code: CODE, action: 'uploadCover', owner: 'Mat', mime: 'image/jpeg', data: 'A'.repeat(2200000) }).error, /too big/);
  assert.match(call(ctx, { code: CODE, action: 'uploadCover', owner: 'Stranger', mime: 'image/jpeg', data: PNG_1PX }).error, /Pick your name/);
});

test('authorizeDrive creates (and then reuses) the covers folder', () => {
  const ctx = env(); ctx.Logger = { log() {} };
  const a = ctx.authorizeDrive(), b = ctx.authorizeDrive();
  assert.strictEqual(a, 'Vinyl Vault Covers');
  assert.strictEqual(a, b);
});

test('replacing or deleting trashes the old uploaded photo, never other files', () => {
  const ctx = withMembers(env(), 'Mat');
  const up = u => call(ctx, { code: CODE, action: 'uploadCover', owner: 'Mat', mime: 'image/png', data: PNG_1PX }).url;
  const fileOf = url => ctx.DriveApp._files[url.match(/id=(file\d+)/)[1]];
  const a = up(), b = up();
  const id = addRec(ctx, 'Mat', { artist: 'A', title: 'Photo', coverUrl: a }).record.id;
  call(ctx, { code: CODE, action: 'update', owner: 'Mat', id, record: { coverUrl: b } });
  assert.strictEqual(fileOf(a).trashed, true, 'old photo trashed on replace');
  assert.strictEqual(fileOf(b).trashed, false);
  call(ctx, { code: CODE, action: 'update', owner: 'Mat', id, record: { shelf: 'X' } });
  assert.strictEqual(fileOf(b).trashed, false, 'unrelated edit keeps the photo');
  call(ctx, { code: CODE, action: 'delete', owner: 'Mat', id });
  assert.strictEqual(fileOf(b).trashed, false, '1.7.0: photo kept while the record can still be restored');
  ctx.ss.getSheetByName('Deleted')._data.forEach((row, i) => { if (i) row[0] = '2020-01-01T00:00:00.000Z'; });
  vm.runInContext('purgeDeleted_()', ctx);
  assert.strictEqual(fileOf(b).trashed, true, 'photo trashed when the deleted record is purged');
  // A Drive file outside the covers folder is never touched, even if a record points at it.
  const stray = ctx.DriveApp._addStrayFile('strayFile');
  const id2 = addRec(ctx, 'Mat', { artist: 'B', title: 'Linked', coverUrl: 'https://drive.google.com/thumbnail?id=strayFile&sz=w1000' }).record.id;
  call(ctx, { code: CODE, action: 'delete', owner: 'Mat', id: id2 });
  assert.strictEqual(stray.trashed, false);
  // Discogs covers are not Drive files: nothing to trash, no error.
  const id3 = addRec(ctx, 'Mat', { artist: 'C', title: 'Discogs', coverUrl: 'https://i.discogs.com/x.jpg' }).record.id;
  assert.ok(call(ctx, { code: CODE, action: 'delete', owner: 'Mat', id: id3 }).ok);
});

console.log('Movies (1.6.0)');

test('an old Records tab (24 columns) gains the movie columns on the END, and old rows read as vinyl', () => {
  const ctx = withMembers(env(), 'Mat');
  const sh = ctx.ss.getSheetByName('Records');
  const oldHeaders = vm.runInContext('SHEETS.records.headers.slice(0, 24)', ctx);
  sh._data.length = 0;
  sh._data.push(oldHeaders.slice());
  const vals = { id: 'r-old', owner: 'Mat', artist: 'Pink Floyd', title: 'Animals', spins: 3 };
  sh._data.push(oldHeaders.map(h => (h in vals ? vals[h] : '')));
  vm.runInContext('headersChecked_ = {};', ctx);   // a fresh execution: the header check runs once per request
  const list = call(ctx, { code: CODE, action: 'list' });
  assert.ok(list.ok, list.error);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sh._data[0].slice(0, 24))), JSON.parse(JSON.stringify(oldHeaders)), 'existing headers untouched');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sh._data[0].slice(24))), ['media', 'sealed', 'tmdbId', 'barcode', 'runtime', 'genres', 'have', 'want']);
  const old = list.records.find(r => r.id === 'r-old');
  assert.strictEqual(old.media, 'vinyl');
  assert.strictEqual(old.spins, 3);
  assert.strictEqual(old.title, 'Animals');
  const m = addRec(ctx, 'Mat', { media: 'movie', title: 'Alien', sealed: 'yes', barcode: '0-24543-60263-3' });
  assert.ok(m.ok, m.error);
  const again = call(ctx, { code: CODE, action: 'list' }).records.find(r => r.title === 'Alien');
  assert.strictEqual(again.media, 'movie');
  assert.strictEqual(again.sealed, 'yes');
  assert.strictEqual(again.barcode, '024543602633');
});

test('hand-edited headers stop with a clear error instead of misplacing data', () => {
  const ctx = withMembers(env(), 'Mat');
  const sh = ctx.ss.getSheetByName('Records');
  sh._data[0][3] = 'Album';
  vm.runInContext('headersChecked_ = {};', ctx);
  assert.match(call(ctx, { code: CODE, action: 'list' }).error, /changed by hand \(column 4 should be "title"\)/);
});

test('movies need only a title; vinyl still needs artist + title', () => {
  const ctx = withMembers(env(), 'Chris');
  assert.ok(addRec(ctx, 'Chris', { media: 'movie', title: 'Dune: Part Two' }).ok);
  assert.match(addRec(ctx, 'Chris', { media: 'movie', artist: 'Denis Villeneuve' }).error, /title is required/);
  assert.match(addRec(ctx, 'Chris', { title: 'Untitled' }).error, /Artist and title/);
  const id = addRec(ctx, 'Chris', { media: 'movie', title: 'Heat' }).record.id;
  assert.ok(call(ctx, { code: CODE, action: 'update', owner: 'Chris', id, record: { artist: '' } }).ok, 'clearing a movie director is fine');
  const imp = call(ctx, { code: CODE, action: 'bulkAdd', owner: 'Chris', records: [{ media: 'movie', title: 'Ran' }, { media: 'movie' }, { title: 'No artist vinyl' }] });
  assert.strictEqual(imp.records.length, 1); assert.strictEqual(imp.skipped, 2);
});

test('movie fields are cleaned: condition scale, media, sealed, barcode digits', () => {
  const ctx = withMembers(env(), 'Chris');
  const r = addRec(ctx, 'Chris', { media: 'movie', title: 'Alien', mediaGrade: 'Like New', sleeveGrade: 'Dented', sealed: true,
    barcode: 'UPC 0 24543 60263 3', tmdbId: 'movie:348<script>', format: '4K UHD + Blu-ray', variant: 'Steelbook', runtime: '117 min', genres: 'Horror, Science Fiction' }).record;
  assert.strictEqual(r.mediaGrade, 'Like New');
  assert.strictEqual(r.sleeveGrade, '');
  assert.strictEqual(r.sealed, 'yes');
  assert.strictEqual(r.barcode, '024543602633');
  assert.strictEqual(r.tmdbId, 'movie:348script');
  assert.strictEqual(r.runtime, '117 min');
  const v = addRec(ctx, 'Chris', { media: 'cassette', artist: 'A', title: 'B' }).record;
  assert.strictEqual(v.media, 'vinyl');
});

test('refreshValue (Discogs) refuses movies with a helpful message', () => {
  const ctx = withMembers(env({ DISCOGS_TOKEN: 't' }), 'Chris');
  const id = addRec(ctx, 'Chris', { media: 'movie', title: 'Alien' }).record.id;
  assert.match(call(ctx, { code: CODE, action: 'refreshValue', owner: 'Chris', id }).error, /only covers vinyl/);
});

test('TMDB actions need a key; ping/list report it', () => {
  const ctx = env();
  assert.match(call(ctx, { code: CODE, action: 'tmdbSearch', q: 'alien' }).error, /add TMDB_TOKEN/);
  assert.strictEqual(call(ctx, { code: CODE, action: 'ping' }).tmdb, false);
  assert.strictEqual(call(env({ TMDB_TOKEN: 'k' }), { code: CODE, action: 'ping' }).tmdb, true);
});

test('tmdbSearch: movies + TV, posters, year hint, Bearer vs api_key', () => {
  const long = 'eyJhbGciOiJIUzI1NiJ9.' + 'x'.repeat(60);
  const ctx = env({ TMDB_TOKEN: long });
  ctx.UrlFetchApp._handler = () => ({ code: 200, body: { results: [
    { media_type: 'movie', id: 1, title: 'Alien', release_date: '2003-10-31', poster_path: '/a.jpg' },
    { media_type: 'person', id: 9, name: 'Ridley Scott' },
    { media_type: 'movie', id: 348, title: 'Alien', release_date: '1979-05-25', poster_path: '/b.jpg', overview: 'In space…' },
    { media_type: 'tv', id: 7, name: 'Alien: Earth', first_air_date: '2025-08-12' }] } });
  const out = call(ctx, { code: CODE, action: 'tmdbSearch', q: 'Alien 1979' });
  assert.ok(out.ok, out.error);
  assert.deepStrictEqual(out.results.map(r => r.tmdbId), ['movie:348', 'movie:1', 'tv:7'], '1979 first, people dropped');
  assert.strictEqual(out.results[0].poster, 'https://image.tmdb.org/t/p/w342/b.jpg');
  const f = ctx.fetchLog[ctx.fetchLog.length - 1];
  assert.match(f.url, /search\/multi\?.*query=Alien$/);
  assert.strictEqual(f.opts.headers.Authorization, 'Bearer ' + long);
  const ctx2 = env({ TMDB_TOKEN: 'abc123' });
  ctx2.UrlFetchApp._handler = () => ({ code: 200, body: { results: [] } });
  call(ctx2, { code: CODE, action: 'tmdbSearch', q: 'heat' });
  assert.match(ctx2.fetchLog[0].url, /&api_key=abc123$/);
  assert.ok(!ctx2.fetchLog[0].opts.headers.Authorization);
  ctx2.UrlFetchApp._handler = () => ({ code: 401, body: {} });
  assert.match(call(ctx2, { code: CODE, action: 'tmdbSearch', q: 'heat' }).error, /rejected the key/);
});

test('tmdbDetails maps director, studio, runtime, genres, poster; TV uses creators + seasons', () => {
  const ctx = env({ TMDB_TOKEN: 'k' });
  ctx.UrlFetchApp._handler = (url) => /\/movie\/348/.test(url)
    ? { code: 200, body: { id: 348, title: 'Alien', release_date: '1979-05-25', runtime: 117, poster_path: '/p.jpg',
        genres: [{ name: 'Horror' }, { name: 'Science Fiction' }], production_companies: [{ name: 'Brandywine Productions' }],
        credits: { crew: [{ job: 'Producer', name: 'X' }, { job: 'Director', name: 'Ridley Scott' }], cast: [{ name: 'Sigourney Weaver' }] } } }
    : { code: 200, body: { id: 7, name: 'Band of Brothers', first_air_date: '2001-09-09', number_of_seasons: 1, created_by: [{ name: 'Tom Hanks' }, { name: 'Steven Spielberg' }], credits: {} } };
  const m = call(ctx, { code: CODE, action: 'tmdbDetails', tmdbId: 'movie:348' }).movie;
  assert.strictEqual(m.artist, 'Ridley Scott'); assert.strictEqual(m.label, 'Brandywine Productions');
  assert.strictEqual(m.runtime, '117 min'); assert.strictEqual(m.genres, 'Horror, Science Fiction');
  assert.strictEqual(m.coverUrl, 'https://image.tmdb.org/t/p/w780/p.jpg'); assert.strictEqual(m.year, '1979'); assert.strictEqual(m.media, 'movie');
  assert.match(ctx.fetchLog[0].url, /append_to_response=credits/);
  const t = call(ctx, { code: CODE, action: 'tmdbDetails', tmdbId: 'tv:7' }).movie;
  assert.strictEqual(t.artist, 'Tom Hanks, Steven Spielberg'); assert.strictEqual(t.runtime, '1 season');
  assert.match(call(ctx, { code: CODE, action: 'tmdbDetails', tmdbId: '348; drop' }).error, /Missing TMDB id/);
});

test('upcLookup: product title → clean title, format, edition, TMDB matches', () => {
  const ctx = env({ TMDB_TOKEN: 'k' });
  ctx.UrlFetchApp._handler = (url) => /upcitemdb/.test(url)
    ? { code: 200, body: { items: [{ title: 'The Batman (4K Ultra HD + Blu-ray + Digital) (Steelbook) [Best Buy Exclusive]', brand: 'Warner Bros.' }] } }
    : { code: 200, body: { results: [{ media_type: 'movie', id: 414906, title: 'The Batman', release_date: '2022-03-01' }] } };
  const out = call(ctx, { code: CODE, action: 'upcLookup', upc: '883929 799987' });
  assert.ok(out.ok, out.error);
  assert.strictEqual(out.title, 'The Batman');
  assert.strictEqual(out.format, '4K UHD + Blu-ray');
  assert.strictEqual(out.edition, 'Steelbook, Best Buy Exclusive');
  assert.strictEqual(out.studio, 'Warner Bros.');
  assert.strictEqual(out.results[0].tmdbId, 'movie:414906');
  assert.match(ctx.fetchLog[0].url, /upc=883929799987$/);
  assert.match(ctx.fetchLog[1].url, /query=The%20Batman(&|$)/);
  ctx.UrlFetchApp._handler = () => ({ code: 200, body: { items: [] } });
  const none = call(ctx, { code: CODE, action: 'upcLookup', upc: '12345678' });
  assert.ok(none.ok); assert.strictEqual(none.found, false);
  ctx.UrlFetchApp._handler = () => ({ code: 429, body: {} });
  assert.match(call(ctx, { code: CODE, action: 'upcLookup', upc: '12345678' }).error, /about 100/);
  assert.match(call(ctx, { code: CODE, action: 'upcLookup', upc: '123' }).error, /too short/);
});

test('disc titles parse the common retail formats', () => {
  const ctx = env();
  const p = t => JSON.parse(JSON.stringify(vm.runInContext('parseDiscTitle_(' + JSON.stringify(t) + ')', ctx)));
  assert.deepStrictEqual(p('Jaws [Blu-ray]'), { title: 'Jaws', format: 'Blu-ray', edition: '' });
  assert.strictEqual(p('Avatar 3D Blu-ray').format, '3D Blu-ray');
  assert.strictEqual(p('Alien - 4K UHD Steelbook').title, 'Alien');
  assert.strictEqual(p('Alien - 4K UHD Steelbook').edition, 'Steelbook');
  assert.strictEqual(p('Seven Samurai (The Criterion Collection) [Blu-ray]').title, 'Seven Samurai');
  assert.strictEqual(p('Gladiator DVD Widescreen').title, 'Gladiator');
});

test('refreshValue also stores Discogs have/want (rarity); clients may send them on add', () => {
  const ctx = withMembers(env({ DISCOGS_TOKEN: 't' }), 'Mat');
  ctx.UrlFetchApp._handler = () => ({ code: 200, body: { id: 5, title: 'X', lowest_price: 80, community: { have: 112, want: 950 } } });
  const id = addRec(ctx, 'Mat', { artist: 'A', title: 'X', discogsId: '5' }).record.id;
  const out = call(ctx, { code: CODE, action: 'refreshValue', owner: 'Mat', id });
  assert.ok(out.ok, out.error);
  assert.strictEqual(out.record.have, 112); assert.strictEqual(out.record.want, 950); assert.strictEqual(out.record.estValue, 80);
  const listed = call(ctx, { code: CODE, action: 'list' }).records.find(r => r.id === id);
  assert.strictEqual(listed.have, 112);
  const added = addRec(ctx, 'Mat', { artist: 'B', title: 'Y', have: '40', want: 'lots' });
  assert.match(added.error, /"want" must be a number/);
  assert.strictEqual(addRec(ctx, 'Mat', { artist: 'B', title: 'Y', have: '40', want: '7' }).record.have, 40);
});

console.log('Safety net + nightly job (1.7.0)');

function withFakeClock(ctx, start) {
  ctx._clock = start;
  vm.runInContext('Date.now = function () { return _clock; };', ctx);
}

test('delete moves a record to Deleted; owner can list and restore it (same id, same fields)', () => {
  const ctx = withMembers(env(), 'Mat', 'Chris');
  const r = addRec(ctx, 'Mat', { artist: 'Tool', title: 'Lateralus', notes: '=SUM(A1)', pricePaid: '45', shelf: 'A' }).record;
  assert.ok(call(ctx, { code: CODE, action: 'spin', owner: 'Mat', id: r.id }).ok, 'spinning a record whose notes look like a formula is safe');
  assert.ok(call(ctx, { code: CODE, action: 'delete', owner: 'Mat', id: r.id }).ok);
  assert.ok(ctx.ss.getSheetByName('Deleted'), 'Deleted tab created on demand');
  assert.strictEqual(call(ctx, { code: CODE, action: 'list' }).records.length, 0);
  assert.deepStrictEqual(call(ctx, { code: CODE, action: 'deleted', owner: 'Chris' }).records, []);
  const del = call(ctx, { code: CODE, action: 'deleted', owner: 'Mat' }).records;
  assert.strictEqual(del.length, 1); assert.strictEqual(del[0].title, 'Lateralus'); assert.ok(del[0].deletedAt);
  assert.match(call(ctx, { code: CODE, action: 'restore', owner: 'Chris', id: r.id }).error, /own records/);
  const back = call(ctx, { code: CODE, action: 'restore', owner: 'Mat', id: r.id });
  assert.ok(back.ok, back.error);
  const listed = call(ctx, { code: CODE, action: 'list' }).records;
  assert.strictEqual(listed.length, 1);
  const x = listed[0];
  assert.strictEqual(x.id, r.id); assert.strictEqual(x.notes, '=SUM(A1)'); assert.strictEqual(x.pricePaid, 45); assert.strictEqual(x.spins, 1); assert.strictEqual(x.shelf, 'A');
  assert.strictEqual(call(ctx, { code: CODE, action: 'deleted', owner: 'Mat' }).records.length, 0, 'gone from Deleted after restore');
  assert.match(call(ctx, { code: CODE, action: 'restore', owner: 'Mat', id: r.id }).error, /can’t be restored/);
});

test('purge removes deletions older than 30 days, keeps newer ones', () => {
  const ctx = withMembers(env(), 'Mat');
  const ids = ['Old', 'New'].map(t => addRec(ctx, 'Mat', { artist: 'A', title: t }).record.id);
  ids.forEach(id => call(ctx, { code: CODE, action: 'delete', owner: 'Mat', id }));
  const sh = ctx.ss.getSheetByName('Deleted');
  sh._data[1][0] = new Date(Date.now() - 31 * 864e5).toISOString();
  assert.strictEqual(vm.runInContext('purgeDeleted_()', ctx), 1);
  const left = call(ctx, { code: CODE, action: 'deleted', owner: 'Mat' }).records.map(r => r.title);
  assert.deepStrictEqual(left, ['New']);
});

test('installTriggers schedules exactly one nightly job', () => {
  const ctx = env();
  vm.runInContext('installTriggers(); installTriggers();', ctx);
  assert.strictEqual(ctx.ScriptApp._triggers.length, 1);
  assert.strictEqual(ctx.ScriptApp._triggers[0].fn, 'nightlyJob');
  assert.strictEqual(ctx.ScriptApp._triggers[0].hr, 3);
});

test('nightlyJob refreshes the stalest vinyl first, skips movies and fresh ones, fills barcode + rarity', () => {
  const ctx = withMembers(env({ DISCOGS_TOKEN: 't' }), 'Mat');
  const fetched = [];
  ctx.UrlFetchApp._handler = (url) => { const id = url.match(/releases\/(\d+)/)[1]; fetched.push(id);
    return { code: 200, body: { id: +id, title: 'T', lowest_price: 10 + Number(id), community: { have: 50, want: 400 }, identifiers: [{ type: 'Barcode', value: '0 75678-1234-5' }] } }; };
  const mk = (t, d, extra) => addRec(ctx, 'Mat', Object.assign({ artist: 'A', title: t, discogsId: d }, extra)).record.id;
  const never = mk('Never', '1');
  const old = mk('Old', '2', { valueUpdated: '2020-01-01T00:00:00Z' });
  const fresh = mk('Fresh', '3', { valueUpdated: new Date().toISOString() });
  addRec(ctx, 'Mat', { media: 'movie', title: 'Movie', discogsId: '4' });
  mk('NoLink', '');
  const st = vm.runInContext('nightlyJob()', ctx);
  assert.deepStrictEqual(fetched, ['1', '2'], 'never-checked first, then oldest; fresh/movie/unlinked skipped');
  assert.strictEqual(st.refreshed, 2);
  const recs = call(ctx, { code: CODE, action: 'list' }).records;
  const n = recs.find(r => r.id === never);
  assert.strictEqual(n.estValue, 11); assert.strictEqual(n.have, 50); assert.strictEqual(n.want, 400); assert.strictEqual(n.barcode, '07567812345');
  assert.ok(n.valueUpdated);
  assert.strictEqual(recs.find(r => r.id === fresh).estValue, '');
  const ping = call(ctx, { code: CODE, action: 'ping' });
  assert.strictEqual(ping.nightly.refreshed, 2, 'ping reports the last run');
  assert.ok(st.snapshot && st.backup, 'first run takes a snapshot and a backup');
});

test('nightlyJob stops at the time budget and when Discogs says slow down', () => {
  const ctx = withMembers(env({ DISCOGS_TOKEN: 't' }), 'Mat');
  for (let i = 1; i <= 400; i++) {
    const sh = ctx.ss.getSheetByName('Records');
    const headers = sh._data[0];
    sh._data.push(headers.map(h => ({ id: 'r' + i, owner: 'Mat', artist: 'A', title: 'T' + i, discogsId: String(i), media: 'vinyl', spins: 0 })[h] ?? ''));
  }
  withFakeClock(ctx, 1e12);
  ctx.UrlFetchApp._handler = () => ({ code: 200, body: { id: 1, lowest_price: 5 } });
  const st = vm.runInContext('nightlyJob()', ctx);
  assert.ok(st.refreshed > 200 && st.refreshed < 260, 'about 4.5 min of 1.1 s lookups (' + st.refreshed + ')');
  assert.strictEqual(st.waiting, 400 - st.refreshed);
  const ctx2 = withMembers(env({ DISCOGS_TOKEN: 't' }), 'Mat');
  addRec(ctx2, 'Mat', { artist: 'A', title: 'X', discogsId: '1' }); addRec(ctx2, 'Mat', { artist: 'A', title: 'Y', discogsId: '2' });
  let calls = 0;
  ctx2.UrlFetchApp._handler = () => { calls++; return { code: 429, body: {} }; };
  const st2 = vm.runInContext('nightlyJob()', ctx2);
  assert.strictEqual(calls, 1, 'stops after the first 429'); assert.strictEqual(st2.refreshed, 0);
});

test('weekly snapshot + backup happen once a week; backups keep the newest 8', () => {
  const ctx = withMembers(env(), 'Mat', 'Chris');
  addRec(ctx, 'Mat', { artist: 'A', title: 'X', estValue: '20' });
  addRec(ctx, 'Mat', { artist: 'B', title: 'Y', estValue: '30.5' });
  addRec(ctx, 'Mat', { artist: 'C', title: 'Z' });
  addRec(ctx, 'Chris', { media: 'movie', title: 'Alien', estValue: '40' });
  withFakeClock(ctx, Date.parse('2026-12-06T08:00:00Z'));
  vm.runInContext('nightlyJob()', ctx);
  const hist = ctx.ss.getSheetByName('History')._data;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(hist.slice(1).map(r => r.slice(1)))).sort(), [['Chris', 'movie', 4 - 3, 40], ['Mat', 'vinyl', 3, 50.5]].sort());
  assert.strictEqual(ctx.ss.getSheetByName('Values')._data.length, 1 + 3, 'one value row per valued record');
  ctx._clock += 864e5;
  const st = vm.runInContext('nightlyJob()', ctx);
  assert.ok(!st.snapshot && !st.backup, 'not again the next day');
  for (let w = 0; w < 10; w++) { ctx._clock += 7 * 864e5; vm.runInContext('nightlyJob()', ctx); }
  const folderId = ctx.PropertiesService.getScriptProperties().getProperty('BACKUPS_FOLDER_ID');
  const folder = ctx.DriveApp.getFolderById(folderId);
  assert.strictEqual(folder._files.filter(f => !f.trashed).length, 8, 'newest 8 backups kept');
  assert.strictEqual(folder._files.length, 11);
  assert.match(folder._files[0].name, /^Vinyl Vault backup \d{4}-\d\d-\d\d$/);
});

test('history: my totals over time + biggest risers/fallers vs about a month ago', () => {
  const ctx = withMembers(env(), 'Mat', 'Chris');
  const a = addRec(ctx, 'Mat', { artist: 'A', title: 'Riser', estValue: '80' }).record.id;
  const b = addRec(ctx, 'Mat', { artist: 'B', title: 'Faller', estValue: '15' }).record.id;
  const c = addRec(ctx, 'Mat', { artist: 'C', title: 'Same', estValue: '20' }).record.id;
  vm.runInContext('sheet_("history"); sheet_("values");', ctx);
  const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const H = ctx.ss.getSheetByName('History')._data, V = ctx.ss.getSheetByName('Values')._data;
  H.push([day(60), 'Mat', 'vinyl', 3, 90], [day(30), 'Mat', 'vinyl', 3, 100], [day(2), 'Mat', 'vinyl', 3, 115], [day(2), 'Chris', 'vinyl', 1, 5], [day(2), 'Mat', 'movie', 1, 9]);
  V.push([day(60), a, 40], [day(30), a, 50], [day(2), a, 75], [day(30), b, 30], [day(30), c, 20]);
  const out = call(ctx, { code: CODE, action: 'history', owner: 'Mat', media: 'vinyl' });
  assert.ok(out.ok, out.error);
  assert.deepStrictEqual(out.points.map(p => p.value), [90, 100, 115], 'only my vinyl totals, oldest first');
  assert.deepStrictEqual(out.risers.map(r => [r.title, r.from, r.to, r.change]), [['Riser', 50, 80, 30]], 'compared with the snapshot ~a month ago');
  assert.deepStrictEqual(out.fallers.map(r => [r.title, r.change]), [['Faller', -15]]);
  assert.strictEqual(call(ctx, { code: CODE, action: 'history', owner: 'Mat', media: 'movie' }).points.length, 1);
});

test('nightlyJob links unmatched movies to TMDB on a confident match only, once a month', () => {
  const ctx = withMembers(env({ TMDB_TOKEN: 'k' }), 'Chris');
  const search = { 'the burbs': [{ media_type: 'movie', id: 11974, title: "The 'Burbs", release_date: '1989-02-17', poster_path: '/b.jpg' }],
    'halloween ii': [{ media_type: 'movie', id: 1, title: 'Halloween II', release_date: '1981-10-30' }, { media_type: 'movie', id: 24150, title: 'Halloween II', release_date: '2009-08-28' }],
    'mystery': [{ media_type: 'movie', id: 9, title: 'Mystery Men', release_date: '1999-08-06' }] };
  const searches = [];
  ctx.UrlFetchApp._handler = (url) => {
    const q = decodeURIComponent((url.match(/query=([^&]*)/) || [])[1] || '');
    if (/search\/multi/.test(url)) { searches.push(q); return { code: 200, body: { results: search[q.toLowerCase().replace(/'/g, '')] || [] } }; }
    const id = +url.match(/\/movie\/(\d+)/)[1];
    return { code: 200, body: { id, title: id === 11974 ? "The 'Burbs" : 'Halloween II', release_date: id === 11974 ? '1989-02-17' : '2009-08-28', runtime: 101, poster_path: '/p' + id + '.jpg',
      genres: [{ name: 'Comedy' }], production_companies: [{ name: 'Imagine' }], credits: { crew: [{ job: 'Director', name: 'Joe Dante' }] } } };
  };
  const burbs = addRec(ctx, 'Chris', { media: 'movie', title: "The 'Burbs", year: '1989', format: 'Blu-ray', label: 'Shout! Factory' }).record.id;
  const hal = addRec(ctx, 'Chris', { media: 'movie', title: 'Halloween II', year: '2009', format: 'Blu-ray' }).record.id;
  const myst = addRec(ctx, 'Chris', { media: 'movie', title: 'Mystery', year: '2001' }).record.id;
  addRec(ctx, 'Chris', { media: 'movie', title: 'Linked', tmdbId: 'movie:5' });
  const st = vm.runInContext('nightlyJob()', ctx);
  assert.strictEqual(st.moviesMatched, 2); assert.strictEqual(st.moviesUnmatched, 1);
  const recs = call(ctx, { code: CODE, action: 'list' }).records;
  const b = recs.find(r => r.id === burbs), h = recs.find(r => r.id === hal), m = recs.find(r => r.id === myst);
  assert.strictEqual(b.tmdbId, 'movie:11974'); assert.strictEqual(b.coverUrl, 'https://image.tmdb.org/t/p/w780/p11974.jpg');
  assert.strictEqual(b.artist, 'Joe Dante'); assert.strictEqual(b.runtime, '101 min'); assert.strictEqual(b.label, 'Shout! Factory', 'typed studio kept');
  assert.strictEqual(h.tmdbId, 'movie:24150', 'the 2009 remake, not the 1981 film');
  assert.strictEqual(m.tmdbId, '', 'Mystery ≠ Mystery Men: no guess'); assert.ok(m.valueUpdated, 'attempt recorded');
  assert.ok(!searches.some(q => /Linked/.test(q)), 'already-linked movies are skipped');
  const before = searches.length;
  vm.runInContext('nightlyJob()', ctx);
  assert.strictEqual(searches.length, before, 'an unmatched movie is not retried the next night');
});

test('suggestMovieLinks lists candidates (TV shows for series); applyMovieLinks links the picks and removes the tab', () => {
  const ctx = withMembers(env({ TMDB_TOKEN: 'k' }), 'Chris');
  const search = {
    'stranger things': [{ media_type: 'movie', id: 77, title: 'Stranger Things', release_date: '2010-01-01' }, { media_type: 'tv', id: 66732, name: 'Stranger Things', first_air_date: '2016-07-15', poster_path: '/st.jpg' }],
    'x2: x-men united': [{ media_type: 'movie', id: 36658, title: 'X2', release_date: '2003-04-24' }],
    'autómata': [{ media_type: 'movie', id: 1039970, title: 'Autómata', release_date: '2020-01-01' }]
  };
  const queries = [];
  ctx.UrlFetchApp._handler = (url) => {
    const q = decodeURIComponent((url.match(/query=([^&]*)/) || [])[1] || '');
    if (/search\/multi/.test(url)) { queries.push(q); return { code: 200, body: { results: search[q.toLowerCase()] || [] } }; }
    const m = url.match(/\/(movie|tv)\/(\d+)/);
    return { code: 200, body: m[1] === 'tv'
      ? { id: +m[2], name: 'Stranger Things', first_air_date: '2016-07-15', number_of_seasons: 5, poster_path: '/st.jpg', created_by: [{ name: 'The Duffer Brothers' }], genres: [{ name: 'Drama' }], networks: [{ name: 'Netflix' }], credits: {} }
      : { id: +m[2], title: 'X2', release_date: '2003-04-24', runtime: 133, poster_path: '/x2.jpg', genres: [{ name: 'Action' }], production_companies: [{ name: 'Fox' }], credits: { crew: [{ job: 'Director', name: 'Bryan Singer' }] } } };
  };
  const st = addRec(ctx, 'Chris', { media: 'movie', title: 'Stranger Things (TV Series) (2016-2025)', format: 'Blu-ray' }).record.id;
  const x2 = addRec(ctx, 'Chris', { media: 'movie', title: 'X2: X-Men United', format: 'Blu-ray', label: 'Typed Studio' }).record.id;
  const au = addRec(ctx, 'Chris', { media: 'movie', title: 'Autómata', year: '2014', format: 'Blu-ray' }).record.id;
  addRec(ctx, 'Chris', { media: 'movie', title: 'Done', tmdbId: 'movie:1' });
  assert.strictEqual(vm.runInContext('suggestMovieLinks()', ctx), '3 unlinked movies listed in the "Link movies" tab.');
  assert.ok(queries.includes('Stranger Things'), 'TV Series / years stripped from the search');
  const tab = ctx.ss.getSheetByName('Link movies')._data;
  const rowSt = tab.find(r => r[0] === st), rowX2 = tab.find(r => r[0] === x2);
  assert.strictEqual(rowSt[5], 'tv:66732', 'series prefilled with the TV show, not the film');
  assert.strictEqual(rowX2[5], '', 'no exact title match: not prefilled');
  assert.strictEqual(tab.find(r => r[0] === au)[5], '', 'same title but a different year: not prefilled');
  assert.match(rowX2[6], /^movie:36658 · X2 \(2003\)$/);
  rowX2[5] = 'movie:36658';
  assert.strictEqual(vm.runInContext('applyMovieLinks()', ctx), 'Linked 2, left 1 unlinked.');
  assert.strictEqual(ctx.ss.getSheetByName('Link movies'), null, 'tab removed');
  const recs = call(ctx, { code: CODE, action: 'list' }).records;
  const a = recs.find(r => r.id === st), b = recs.find(r => r.id === x2);
  assert.strictEqual(a.tmdbId, 'tv:66732'); assert.ok(a.coverUrl.endsWith('/st.jpg')); assert.strictEqual(a.artist, 'The Duffer Brothers');
  assert.strictEqual(a.title, 'Stranger Things (TV Series) (2016-2025)', 'title left as typed');
  assert.strictEqual(b.tmdbId, 'movie:36658'); assert.strictEqual(b.artist, 'Bryan Singer'); assert.strictEqual(b.label, 'Typed Studio', 'typed studio kept');
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
