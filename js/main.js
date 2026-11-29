/* Vinyl Vault — Startup wiring. Loads last: everything it calls is defined in the files before it.
 * All js/*.js files share one global scope (plain scripts, no build step). index.html loads them in order;
 * see HANDOFF.md "Code layout". Never innerHTML with data. */
'use strict';

/* ---------------- Wiring ---------------- */

applyTheme(store.get('theme', DEFAULT_THEME));
document.getElementById('themeBtn').addEventListener('click', openThemePicker);
document.getElementById('meChip').addEventListener('click', function () { state.me = ''; store.del('me'); render(); });
Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (b) {
  b.addEventListener('click', function () { setView(b.getAttribute('data-view')); });
});

var resizeT = null;
window.addEventListener('resize', function () { clearTimeout(resizeT); resizeT = setTimeout(function () { if (state.relayout && document.body.contains(document.querySelector('.flow-stage'))) state.relayout(); }, 120); });

window.VinylVault = { version: APP_VERSION };

// Boot: show cached data instantly, then refresh from the Sheet.
if (API_URL && state.code) {
  var cache = store.get('cache', null);
  if (cache && cache.records) {
    state.members = cache.members || []; state.records = cache.records; state.discogs = !!cache.discogs; state.tmdb = !!cache.tmdb; state.loaded = true;
  }
  render();
  loadAll(!!cache);
} else {
  render();
}
