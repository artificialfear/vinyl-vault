# Vinyl Vault — handoff

Family vinyl collection tracker. Static frontend on GitHub Pages (artificialfear/vinyl-vault) with a Google Sheet + Apps Script backend owned by Mat's **personal** Google account.

## Architecture
- `index.html`, `app.js`, `styles.css`, `config.js`, `icon.svg`: vanilla JS, no libraries, no build step except `stamp.py` (content-hash `?v=` query strings). Run `python3 stamp.py` before every commit.
- `apps-script/Code.gs`: the whole backend. Mat pastes it into the Sheet-bound script (no clasp yet). The web app is deployed with Execute as Me / Anyone.
- Requests are `fetch(API_URL, {method:'POST', body: JSON})` with no headers, so they go out as text/plain and skip the CORS preflight. Every request carries `code` (the family passcode), which is checked against Script Property `FAMILY_CODE`.
- Script Properties: `FAMILY_CODE` (required), `DISCOGS_TOKEN` (optional, enables search/release/value), `TMDB_TOKEN` (optional, enables movie search/details; v4 read token → Bearer, short v3 key → api_key param).
- Sheet tabs: `Records` (one row per copy, `owner` = member name), `Members` (name, color), `Plays` (spin log). setup() formats all cells as plain text so catalog numbers and ISO dates aren't converted; numbers are coerced on read.

## Decisions (Mat, 2026-11-28)
- Hosting: GitHub Pages + Sheet (no Claude/Google account needed for family).
- Collections: separate per person, everyone can browse everyone's (Family tab + "who has it?" search). Server enforces that only the owner can edit/delete/spin/refresh.
- Adding: Discogs search (vinyl-filtered, specific pressings) → release details autofill (cover, label, cat #, tracklist, lowest listing price). Manual entry always available.
- Fields: condition grades (Goldmine M…P plus Sealed/Generic/No Cover), price paid, est. value (Discogs lowest current listing, editable), listening log (spins + lastPlayed + Plays tab), shelf/crate.
- Access: one family passcode, checked server-side. No per-person PINs, so identity is honor-system (whoever has the code can pick any name).
- Magic link (1.1.0): `?code=` on the URL is saved to localStorage as `vv.code` and removed from the address bar with history.replaceState before anything renders. A bad code falls through to the normal authError, which clears it and shows the gate. The "Invite family" modal builds the link from the saved code (Copy, plus Share on phones). Mat decided to keep the passcode rather than drop it, because the API URL sits in the public repo.

- Undo spin (1.2.0): backend action `unspin` deletes the record's latest Plays row (matching id + owner), decrements spins (floor 0) and restores lastPlayed from the previous play. The toast moves inside the open <dialog>, because the top layer sits above any z-index.

- Add methods (1.3.0), decided with Mat 2026-11-29: barcode scan, catalog # search, Discogs collection import, CSV/list import, quick-add mode. Photo-of-cover identification was considered and rejected (no vision API on a static Pages site).
- Barcode scanner: `vendor/zxing.min.js` (@zxing/library 0.21.3, MIT, see vendor/zxing-LICENSE), lazy-loaded on first scan. Do NOT use ZXing's BrowserMultiFormatReader video helpers (decodeFromConstraints / decode(video)): in 0.21.x they invert every video frame, so normal barcodes never decode, and the continuous loop dies on the first non-NotFound error. app.js runs its own getUserMedia + requestAnimation-style loop: draw the frame to our canvas, then `decodeBitmap(new BinaryBitmap(new HybridBinarizer(new HTMLCanvasElementLuminanceSource(canvas, invert))))`, with invert on alternate frames. A code needs 2 matching reads, and the just-scanned code is ignored for 4 s after the scanner reopens.
- Backend 1.3.0 actions: `discogsSearch` with `mode` 'q' | 'barcode' (retries the UPC-A/EAN-13 variant when empty) | 'catno' | 'fields' ({artist,title,catno}); `discogsCollection` (100/page, vinyl only, maps notes field_id 1/2/3 to media/sleeve/notes); `bulkAdd` (≤200, one setValues). `refreshValue` now also fills empty cover/tracklist/year/label/catno/country/format, never overwriting typed values.
- Client throttles Discogs calls to ~1/sec (limit 60/min per token) and waits 30 s and retries once on "busy". Collection import caps at 30 pages (3,000 records).
- Toasts move inside the open <dialog> (showModal/closeModal/'close' event), so Undo stays tappable over the scanner.

- Themes (1.4.0), decided with Mat 2026-11-29: a picker with all five new themes (VHS Rental, 70s Hi-Fi, Crate Digger, Mixtape, Synthwave), added alongside Classic dark/light, at full intensity. Per device in localStorage `vv.theme`. An inline script in <head> sets data-theme before CSS paints (no flash).
  - `themes.css` holds everything theme-specific; styles.css has the Classic look plus hooks (--font-body/--font-display/--font-ui/--font-num, .price-sticker, .rec-badge, .fx layers). THEMES in app.js sets the copy per theme (T(key)), counter padding, glitch, REC, and Now Playing kind (vhs | hifi | turntable | cassette | synth).
  - Fonts are bundled in /fonts (OFL/Apache, licenses in fonts/licenses): VT323, Bungee, Monoton, Righteous, Permanent Marker, Special Elite, Caveat 700, DSEG7/DSEG14.
  - Hi-Fi gotcha: light aluminum panels sit on dark wood, so the root --text/--muted are light, and every panel selector resets them to dark. Add new panel-like components to that list.
  - Contrast-checked to 4.5:1 for body text in every theme (script in session history; the only exception is the Crate wordmark, which is large text at 3.4:1).
  - Gemini art (1.5.0): Mat made 5 pieces but preferred the CSS themes without art inside the app (decided 2026-11-29). Only two uses shipped: the clamshell+record icon (img/favicon-32/48, apple-touch-icon, icon-192/512, icon-maskable-512, all on navy #120B2E) and img/og.jpg (synthwave banner + Bungee/VT323 title, 1200x630) for link previews. The unused originals (cassette mark, CRT TV, blank VHS sleeve) are not in the repo. Don't re-add art inside themes without asking.
  - manifest.webmanifest has display: standalone. On iOS the home-screen app has its own localStorage, separate from Safari, so the gate accepts a pasted invite link (codeFromInput parses ?code=); the Invite modal tells people this.
  - Link previews are cached per URL by iMessage and others; changing og.jpg may not show on links that were already shared.
- `tests/ui_theme_test.py`: picker, every theme × desktop/mobile (crate, detail, Now Playing, family, add, empty), reduced motion, and a guard that themes.css actually loads (it once silently didn't).

- Views + Spin tab (1.6.0), decided with Mat 2026-11-29: views Crate Flip, Cover Wall, Coverflow, Timeline (plus Grid) in a switcher in My Crate and Family, remembered per device (vv.view.mine / vv.view.family). Mat chose to put search inside Filter & sort, so My Crate's toolbar is one row. Fourth tab "Spin" holds all three extras.
  - Carousel views render a window of records only (crate -3..+9, flow ±8) and remember the record they're on in state.viewPos, so re-renders don't reset them. Shared input handling: attachNav (wheel, swipe, arrow keys) + navBar (arrows + range slider).
  - Picker weight: never played = 10; otherwise 1 + days since last play / 14 (cap 12); played within a day = 0.05. It avoids repeating the last pick.
  - Year in Wax uses a new backend action `myPlays` (Plays rows for the owner, latest 5,000). The story uses #modal with .wax-modal.
  - Family overlap matches albums by normalized artist + title (not Discogs id), so different pressings count as "both".
- 1.6.1/1.6.2 (Mat's phone feedback, 2026-11-29):
  - Cover Wall removed; validView() maps a saved 'wall' to grid. The .wall-owner badge class is still used by Timeline and Family.
  - Crate Flip swipe: down = next (attachNav opts.swipeDownIsNext); wheel and keys unchanged.
  - Crate Flip taps: sleeves are pointer-events:none pictures, and a click anywhere on .flip-bin opens list[idx]. Root cause (verified): in the ~100 ms after a flip, hit-testing during the 3D transition landed on empty space or on the record falling away, so taps were lost or flipped back (the "flash"). Click suppression after a swipe now expires after 400 ms, so it can never eat a later real tap.
  - Global: html -webkit-tap-highlight-color transparent; buttons/cards/views user-select:none (Android's blue tap box and accidental double-tap selection). :active press effect instead.
  - Synthwave: iOS ignores background-attachment: fixed, so the sky gradient is on the fixed .fx layer (inset -30vh 0), html background is #0d0221, and body is transparent.
- 1.7.0/1.7.1 (Mat, 2026-11-29):
  - DEFAULT_THEME = 'synthwave' (html data-theme, theme-color and manifest colors match). The default is never written to localStorage, so changing DEFAULT_THEME again reaches everyone who hasn't picked a theme; explicit picks (vv.theme) are kept.
  - Glitch transitions removed entirely (glitch(), body.glitching, @keyframes vhs-glitch). VHS keeps its ambient scanlines, noise and tracking line. Don't re-add click-triggered glitches.
  - Scanner camera: startCamera(deviceId) asks for 1920x1080; rankCams prefers the main rear lens (penalizes ultra/tele/depth/macro/front; boosts iOS "Triple"/"Dual Wide" and Android "camera2 0"); chosen lens saved in vv.scanCam. It applies focusMode continuous + zoom (default 2x, vv.scanZoom, max 4) through getCapabilities/applyConstraints where supported (Android Chrome); iOS Safari ignores them. Tap the video = pointsOfInterest + single-shot, then continuous. Light button when caps.torch. Decoding reads a center crop (x 4–96%, y 15–85%) of the frame. .scan-guide is pointer-events:none (it was swallowing tap-to-focus).
  - Tests: ui_add_test simulates a 3-camera phone (stubbed enumerateDevices/getUserMedia/getCapabilities/applyConstraints).
- Cover photos (1.8.0, Mat 2026-11-29: for records Discogs doesn't have):
  - The client crops a square on a canvas (drag/zoom/rotate), then exports a 900×900 JPEG at q≈0.86 (steps down if >1.4 MB of data URL). It uploads only on Save (cover.commit()), so Cancel never leaves files.
  - Backend `uploadCover` {owner, mime, data}: JPEG/PNG/WebP only, ≤1.5 MB. Saved in the Drive folder "Vinyl Vault Covers" (id in Script Property COVERS_FOLDER_ID, recreated if deleted), shared ANYONE_WITH_LINK:VIEW. The URL is https://drive.google.com/thumbnail?id=FILE&sz=w1000.
  - update/delete call trashOwnCover_(oldUrl), which only trashes files whose parent is the covers folder.
  - Needs the Drive OAuth scope. Google only asks for it when Drive is actually used, so running setup() didn't prompt and saves failed with "You do not have permission to call DriveApp…". 1.5.1 adds authorizeDrive() (run once from the editor) to trigger the consent screen and create the folder.
  - Tests: backend (fake DriveApp), ui_cover_test.py (checks the real uploaded JPEG's size, crop, rotation and drag; cancel/remove; shortcut).
- Auto-crop + enhance (1.9.0, Mat 2026-11-29: built-in detector, Enhance on by default). All client-side; no backend change.
  - detectCover(canvas): downscale to ≤440px, per-channel blur (keeps border values), strongest-channel Sobel with angle (4px border band ignored), gradient-directed Hough (±4°), 48 lines with NMS ±5°/±4 rho. Pairs near-parallel line families, crosses them (≥55°), keeps convex quads with area 10–97%, aspect ≥0.6, not the photo's own frame. Scores oriented edge support (min/mean), penalizes edges that continue past the corners (extSupport, 18% extension; >0.55 rejects — this is what stops stripes/bedspread grids from winning). Returns null rather than a weak guess.
  - Two file inputs (1.9.1, Mat found Add photo went straight to Files on his phone): .cam-input has capture=environment (opens the rear camera directly), the other has no capture (library/files). Take photo shows only on touch devices (pointer: coarse); there the shortcut's pick() opens the camera. Desktop keeps one "Add photo" button.
  - coverPicker is a corner editor: 4 draggable handles + loupe, live 240px preview, Rotate (cycles corner order), Auto-detect, Whole photo. Null detection → centered 80% square + "Couldn't spot the edges" message. Source capped at 2000px.
  - warpToSquare: homography (squareToQuad) + bilinear sampling to 900×900. enhanceImage: per-channel levels (percentile stretch, removes color casts) + light unsharp mask. Enhance switch stored in vv.enhance (default on).
  - Tests: ui_cover_test.py uses synthetic photos (cover on wood, dim/yellow-cast version, busy fallback) plus tests/hard_photos.py (tilted on a checkered bedspread → must return null, frame-filling striped cover, dark-on-dark). window.__vvDetect is exposed while the form is open for these tests. Not yet tried against Mat's real phone photos — glare isn't handled.
- 1.9.2 (Mat 2026-11-29):
  - Crate Flip: attachNav/click/focus moved from .flip-bin to .flip-grab, a strip the width of the sleeves (+20px, touch-action pan-x). The bin itself is touch-action pan-y, so the margins scroll the page.
  - Flow: own pointer drag (attachNav gets opts.noSwipe; wheel/keys still from attachNav). pos is fractional while dragging; place() interpolates x/z/rotateY smoothly between the centre and side poses. Release: speed over the last 100ms (0 on pointercancel) → fling up to ±12 covers. Native image drag blocked (dragstart preventDefault, img -webkit-user-drag:none), since it was firing pointercancel. Transition .3s; -webkit-box-reflect only on .near (|d|<2.5); window ±7.
  - Timeline: .tl-decade-head small uses --font-ui (Monoton's space is nearly zero-width).
- Grid sizes (1.10.0, Mat 2026-11-29 picked: size steps + pinch, A–Z rail, spines; not "fold by artist"):
  - renderCollection's grid branch is gridView(list, opts). opts.sort is passed from My Crate (M.sort) and Family (state.family.sort). DENSITIES big/small/list/spines, stored per device in vv.density (default big). Each item has data-id. setDensity() re-renders and scrolls the first visible record back to the top.
  - Pinch: two touch pointers on .grid-view (touch-action pan-y); ratio <0.72 = one step denser, >1.38 = one step bigger, once per gesture. ctrl+wheel = trackpad pinch.
  - Spines: deterministic hue/width/height from a hash of id+title+artist; shelf planks are a repeating background (150px row + 12px plank = row-gap 12). Text is writing-mode vertical-rl.
  - 1.10.1 (Mat): Big must stay the pre-1.10 size (no right margin; 172px cards at 390px). Small = repeat(3,1fr) under 600px, minmax(120px) above. Rail 18px wide at right:0, in main's 16px padding. Don't name classes `.empty` (clashes with the empty-state box; empty rail letters are .rail-none).
  - Rail: only for Artist (letters #, A–Z) or Year (decades) sorts with ≥12 records; position:fixed, its top follows the list's top on scroll (never over the stats/toolbar) and freezes while dragging. Jump measures from the record, not the sticky .list-head. .rec-list uses overflow: clip (hidden broke sticky headers).
  - Tests: tests/ui_density_test.py (120-record crate, pinch via CDP touch events, rail tap/drag/empty letter, anchor on resize, year/added sorts, desktop, Family, theme screenshots).
- Toasts (1.11.1, Mat 2026-11-29: the bottom toast hid newly added records): #toast is now top-centred, max-width min(560px, 100vw-130px) to clear dialog ✕ buttons; action toasts 6s (were 10s), errors 4.5s, others 2.5s; tap the message or flick up to dismiss (wired once in toast()).
- Full-screen cover (1.11.0, Mat 2026-11-29): openDetail uses zoomableCover(r) (only when the image loaded). openZoom() makes a temporary <dialog class="zoom-view"> stacked over #modal (top layer), removed on close; its cancel event is prevented so Escape closes only the viewer. State S/X/Y = scale/pan around the image centre; zoomAt keeps the pinch/tap/cursor point still; pan clamped to the image edges; S 1–5. Not zoomed: a vertical drag >110px closes (shorter springs back). Single tap outside the image closes after a 300ms double-tap window. Themes restyle `dialog`, so themes.css ends with an html[data-theme] dialog.zoom-view override. window.__vvZoom only when window.__vvTest. Tests: tests/ui_zoom_test.py (CDP touch pinch/drag/taps on phone, wheel/drag/dblclick/Esc/Enter on desktop, four themes). Covers are ~600px (Discogs images[0].uri) or 900px (uploads), so >2× gets soft.
- `tests/ui_views_test.py` covers all of the above (seeded Math.random for the picker, mobile + desktop, theme screenshots, reduced motion).

## Movies (1.12.0 app / 1.6.0 backend, Mat 2026-11-29)
- Mat chose: one app with a Vinyl | Movies switch (not a separate app), his brother Chris joins as a family member; TMDB key; all fields (format+edition, condition+sealed, value/paid/shelf, watch log).
- Records sheet gained columns at the END: media, sealed, tmdbId, barcode, runtime, genres, have, want. ensureHeaders_() appends missing header cells the first time a request touches the tab (rows are written by position, so this must run before any write) and refuses to run if existing headers were edited by hand. Old rows read media '' → 'vinyl'.
- Field reuse for movies: artist = director, label = studio/distributor, country = region, variant = edition, mediaGrade = disc condition, sleeveGrade = case condition, spins/lastPlayed/Plays = watches. Movies need only a title. MOVIE_GRADES New…Poor. refreshValue refuses movies (Discogs is vinyl only).
- Backend actions: tmdbSearch (search/multi, movies + TV, "Title 1979" year hint), tmdbDetails ("movie:ID"/"tv:ID", append credits), upcLookup (UPCitemdb trial endpoint, ~100/day, no key; parseDiscTitle_ pulls format/edition/clean title; then tmdbSearch).
- Frontend: state.media (vv.media per device) + html[data-media]; mediaRecords()/myRecords() filter everything; L(vinyl, movie) for wording; T() swaps in MOVIE_COPY for default or vinyl-only theme copy (VHS "PLAY" stays). Tabs relabel My Shelf / Watch. Sort 'artist' = title A–Z for movies; 'rare' hidden for movies. CSS makes .cover 2:3 under [data-media=movie]; crate/flow/timeline/reel/wax sizes adjusted; Flow S ×0.72. coverPicker(url, aspect) → 0.8 for movies (720×900 output via warpToRect). Cinema Now Playing stage (VHS theme keeps its VCR).
- blu-ray.com has no API or real export. Its own forum's method: collection settings → movie list layout "Simple", select the list, copy, paste. The import accepts that, spreadsheets with headers (MOVIE_CSV_FIELDS), or one title per line; parseMovieText pulls 4K/Blu-ray/DVD, Steelbook/Criterion/exclusives, (year), $price, 12–13 digit UPC. Match with TMDB (150ms apart; same title+year preferred), then a background fillMovieDetails pass adds director/runtime/genres. Exact blu-ray.com paste format not verified with a real account: ask Chris for a sample if parsing misses things.
- Rarity (vinyl): have/want from Discogs release community stats, saved by refreshValue (and passed through on add). isRare = have < 250, or want/have ≥ 3 with have < 1500. Sort 'rare' = fewest owners first; unrated last. Value/Rarest sorts show the figure on cards (sortFigure).
- Tests: tests/ui_movies_test.py (full movie flow + rarity), backend movie tests (migration, validation, TMDB, UPC, parsing, have/want).

## Security notes
- The repo is public; nothing secret lives in it. The API URL isn't secret.
- Formula injection: text starting with = + - @ is prefixed with ' before writing, and the apostrophe is stripped on read.
- The UI builds all data into the DOM with textContent. Cover URLs must be https.

## Tests
- `node tests/backend.test.js`: 44 tests, Code.gs in a vm with in-memory Sheet/Properties/UrlFetch mocks.
- `python3 tests/ui_test.py`: Playwright (channel="chromium") with a fake API, desktop + mobile flows, screenshots in tests/shots/ (gitignored).
- `python3 tests/ui_add_test.py`: the 1.3.0 add methods. Generates a real EAN-13 image and feeds it to Chromium as a fake camera (--use-file-for-fake-video-capture), so the scanner is tested end to end. Needs `pip install python-barcode pillow` and ffmpeg.

## Open items
- [x] Repo, Pages, Sheet + script, web app deployed (Execute as mathew.t.graham@gmail.com, Anyone). Deployment description "Vinyl Vault 1.0.0". Future code updates: Manage deployments > edit > New version, never New deployment.
- [x] Backend 1.5.0 deployed 2026-11-29 as Version 5 of the existing deployment ("Vinyl Vault 1.5.0 backend (cover photo uploads)"). Live code matched 1.4.0 in the repo before replacing. Drive consent was still missing (granular OAuth only asks when Drive is used); 1.5.1 deployed as Version 6, authorizeDrive run from the editor after Mat granted Drive access: "Drive access OK", covers folder created.
- [x] Backend 1.6.0 deployed 2026-11-29 as Version 7 ("Vinyl Vault 1.6.0 backend (movies, TMDB, rarity)") after Mat's OK. Live code matched 1.5.1 in the repo before replacing. The Records header columns are appended on the first request after deploy.
- [ ] Mat: add TMDB_TOKEN in Script Properties (he has the v4 read token; he enters it himself; I never type secrets). Movie search shows a 'not turned on' notice until then.
- [ ] Invite Chris (More… → Invite family) once movies work.
- [ ] Ideas not built yet: fold by artist (offered 2026-11-29, not picked), wishlists, play-history view per record, family "what's spinning" feed.
