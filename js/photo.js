/* Vinyl Vault — Cover photos: corner detection, straightening, enhance, and the corner editor.
 * All js/*.js files share one global scope (plain scripts, no build step). index.html loads them in order;
 * see HANDOFF.md "Code layout". Never innerHTML with data. */
'use strict';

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
    preview.appendChild(coverEl(url, 'sm'));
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
