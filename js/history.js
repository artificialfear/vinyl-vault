/* Vinyl Vault — Value over time and Recently deleted (1.13.0; needs backend 1.7.0).
 * All js/*.js files share one global scope (plain scripts, no build step). index.html loads them in order;
 * see HANDOFF.md "Code layout". Never innerHTML with data. */
'use strict';

/* ---------------- Recently deleted ---------------- */

function restoreRecord(id) {
  return api('restore', { owner: state.me, id: id }).then(function (out) {
    upsertLocal(out.record);
    render();
    toast('Restored: ' + out.record.title);
    return out.record;
  }).catch(function (err) { toast(err.message, true); throw err; });
}

function openDeleted() {
  var list = h('div', { class: 'deleted-list' }, h('div', { class: 'loading' }, h('span', { class: 'spinner' }), 'Loading…'));
  showModal(h('div', null,
    h('div', { class: 'modal-head' }, h('div', null, h('h2', { text: 'Recently deleted' }), h('div', { class: 'sub', text: 'Kept for 30 days, then removed for good.' })),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
    list));
  api('deleted', { owner: state.me }).then(function (out) {
    clear(list);
    var recs = out.records || [];
    if (!recs.length) { list.appendChild(h('div', { class: 'empty', text: 'Nothing deleted in the last 30 days.' })); return; }
    recs.forEach(function (r) {
      var movie = mediaOf(r) === 'movie';
      var left = Math.max(0, Math.ceil(30 - (Date.now() - Date.parse(r.deletedAt)) / 864e5));
      var btn = h('button', { class: 'btn small', type: 'button', text: 'Restore' });
      btn.addEventListener('click', function () {
        btn.disabled = true; btn.textContent = 'Restoring…';
        restoreRecord(r.id).then(function () { row.remove(); if (!list.children.length) list.appendChild(h('div', { class: 'empty', text: 'All restored.' })); })
          .catch(function () { btn.disabled = false; btn.textContent = 'Restore'; });
      });
      var row = h('div', { class: 'deleted-row' },
        h('div', { class: 'deleted-cover' + (movie ? ' poster' : '') }, coverEl(r.coverUrl, 'xs')),
        h('div', { class: 'deleted-main' },
          h('div', { class: 'r-title', text: (movie ? '🎬 ' : '💿 ') + r.title }),
          h('div', { class: 'r-sub', text: [r.artist, 'deleted ' + niceDate(r.deletedAt), left + ' day' + (left === 1 ? '' : 's') + ' left'].filter(Boolean).join(' · ') })),
        btn);
      list.appendChild(row);
    });
  }).catch(function (err) { clear(list); list.appendChild(h('div', { class: 'empty', text: err.message })); });
}

/* ---------------- Value over time ---------------- */

function openValueHistory() {
  var mine = myRecords();
  var now = mine.reduce(function (n, r) { return n + (Number(r.estValue) || 0); }, 0);
  var body = h('div', { class: 'vh' }, h('div', { class: 'loading' }, h('span', { class: 'spinner' }), 'Loading your history…'));
  showModal(h('div', null,
    h('div', { class: 'modal-head' }, h('div', null, h('h2', { text: 'Value over time' }), h('div', { class: 'sub', text: L('Your crate', 'Your movie shelf') + ' · ' + moneyShort(now) + ' today' })),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '✕', onclick: closeModal })),
    body));
  api('history', { owner: state.me, media: state.media }).then(function (out) {
    clear(body);
    var pts = (out.points || []).slice();
    var today = new Date().toISOString().slice(0, 10);
    if (!pts.length || pts[pts.length - 1].date !== today) pts.push({ date: today, value: Math.round(now * 100) / 100, count: mine.length, live: true });
    if (pts.length < 2) {
      body.appendChild(h('div', { class: 'notice', text: 'The first weekly snapshot hasn’t happened yet. Once it has, this shows how your total value changes week to week.' }));
    } else {
      body.appendChild(valueChart(pts));
      var first = pts[0].value, diff = Math.round((now - first) * 100) / 100;
      body.appendChild(h('p', { class: 'vh-summary', text: (diff >= 0 ? '▲ ' : '▼ ') + money(Math.abs(diff)) + ' since ' + niceDate(pts[0].date + 'T12:00:00Z') }));
    }
    function moves(title, list, up) {
      if (!list || !list.length) return null;
      return h('section', { class: 'vh-moves' }, h('h3', { text: title }), list.map(function (c) {
        var b = h('button', { type: 'button', class: 'vh-move' + (isMovies() ? ' poster' : '') },
          coverEl(c.coverUrl, 'xs'),
          h('span', { class: 'vh-move-main' }, h('span', { class: 'r-title', text: c.title }), h('span', { class: 'r-sub', text: money(c.from) + ' → ' + money(c.to) + ' since ' + niceDate(c.since + 'T12:00:00Z') })),
          h('span', { class: 'vh-delta ' + (up ? 'up' : 'down'), text: (up ? '+' : '−') + money(Math.abs(c.change)) }));
        b.addEventListener('click', function () { openDetail(c.id); });
        return b;
      }));
    }
    append(body, moves('Going up', out.risers, true));
    append(body, moves('Going down', out.fallers, false));
    var n = out.nightly;
    body.appendChild(h('p', { class: 'small muted vh-status', text: isMovies()
      ? 'Movie values are the ones you type in; this tracks your total each week.'
      : n ? 'Discogs values and rarity update automatically every night. Last run ' + niceDate(n.at) + ': ' + n.refreshed + ' updated' + (n.waiting ? ', ' + n.waiting + ' waiting their turn' : '') + '.'
        : 'Automatic nightly updates aren’t switched on yet.' }));
  }).catch(function (err) { clear(body); body.appendChild(h('div', { class: 'empty', text: err.message })); });
}

/** A small line chart of total value per snapshot (SVG built with DOM calls, no innerHTML). */
function valueChart(pts) {
  var NS = 'http://www.w3.org/2000/svg', W = 320, H = 150, P = 8;
  function el(tag, attrs) { var e = document.createElementNS(NS, tag); Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); }); return e; }
  var vals = pts.map(function (p) { return p.value; });
  var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
  if (hi === lo) { hi += 1; lo = Math.max(0, lo - 1); }
  var x = function (i) { return P + i * (W - 2 * P) / (pts.length - 1); };
  var y = function (v) { return H - P - (v - lo) * (H - 2 * P - 14) / (hi - lo); };
  var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.value).toFixed(1); }).join(' ');
  var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'vh-chart', role: 'img', 'aria-label': 'Total value from ' + money(vals[0]) + ' to ' + money(vals[vals.length - 1]) });
  svg.appendChild(el('path', { d: d + ' L' + x(pts.length - 1).toFixed(1) + ' ' + (H - P) + ' L' + P + ' ' + (H - P) + ' Z', class: 'vh-area' }));
  svg.appendChild(el('path', { d: d, class: 'vh-line' }));
  pts.forEach(function (p, i) {
    var c = el('circle', { cx: x(i).toFixed(1), cy: y(p.value).toFixed(1), r: i === pts.length - 1 ? 4.5 : 3, class: 'vh-dot' + (p.live ? ' live' : '') });
    var t = document.createElementNS(NS, 'title'); t.textContent = niceDate(p.date + 'T12:00:00Z') + ': ' + money(p.value) + (p.live ? ' (today)' : '');
    c.appendChild(t); svg.appendChild(c);
  });
  var lab = el('text', { x: W - P, y: 12, class: 'vh-label', 'text-anchor': 'end' }); lab.textContent = moneyShort(hi);
  var lab2 = el('text', { x: W - P, y: H - P - 2, class: 'vh-label', 'text-anchor': 'end' }); lab2.textContent = moneyShort(lo);
  svg.appendChild(lab); svg.appendChild(lab2);
  return h('div', { class: 'vh-chart-wrap' }, svg);
}
