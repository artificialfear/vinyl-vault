# Vinyl Vault — handoff

Family vinyl collection tracker. Static frontend on GitHub Pages (artificialfear/vinyl-vault) with a Google Sheet + Apps Script backend owned by Mat's **personal** Google account.

## Architecture
- `index.html`, `app.js`, `styles.css`, `config.js`, `icon.svg`: vanilla JS, no libraries, no build step except `stamp.py` (content-hash `?v=` query strings). Run `python3 stamp.py` before every commit.
- `apps-script/Code.gs`: the whole backend. Mat pastes it into the Sheet-bound script (no clasp yet). The web app is deployed with Execute as Me / Anyone.
- Requests are `fetch(API_URL, {method:'POST', body: JSON})` with no headers, so they go out as text/plain and skip the CORS preflight. Every request carries `code` (the family passcode), which is checked against Script Property `FAMILY_CODE`.
- Script Properties: `FAMILY_CODE` (required), `DISCOGS_TOKEN` (optional, enables search/release/value).
- Sheet tabs: `Records` (one row per copy, `owner` = member name), `Members` (name, color), `Plays` (spin log). setup() formats all cells as plain text so catalog numbers and ISO dates aren't converted; numbers are coerced on read.

## Decisions (Mat, 2026-11-28)
- Hosting: GitHub Pages + Sheet (no Claude/Google account needed for family).
- Collections: separate per person, everyone can browse everyone's (Family tab + "who has it?" search). Server enforces that only the owner can edit/delete/spin/refresh.
- Adding: Discogs search (vinyl-filtered, specific pressings) → release details autofill (cover, label, cat #, tracklist, lowest listing price). Manual entry always available.
- Fields: condition grades (Goldmine M…P plus Sealed/Generic/No Cover), price paid, est. value (Discogs lowest current listing, editable), listening log (spins + lastPlayed + Plays tab), shelf/crate.
- Access: one family passcode, checked server-side. No per-person PINs, so identity is honor-system (whoever has the code can pick any name).
- Magic link (1.1.0): `?code=` on the URL is saved to localStorage as `vv.code` and removed from the address bar with history.replaceState before anything renders. A bad code falls through to the normal authError, which clears it and shows the gate. The "Invite family" modal builds the link from the saved code (Copy, plus Share on phones). Mat decided to keep the passcode rather than drop it, because the API URL sits in the public repo.

- Undo spin (1.2.0): backend action `unspin` deletes the record's latest Plays row (matching id + owner), decrements spins (floor 0) and restores lastPlayed from the previous play. The toast moves inside the open <dialog>, because the top layer sits above any z-index.

## Security notes
- The repo is public; nothing secret lives in it. The API URL isn't secret.
- Formula injection: text starting with = + - @ is prefixed with ' before writing, and the apostrophe is stripped on read.
- The UI builds all data into the DOM with textContent. Cover URLs must be https.

## Tests
- `node tests/backend.test.js`: 21 tests, Code.gs in a vm with in-memory Sheet/Properties/UrlFetch mocks.
- `python3 tests/ui_test.py`: Playwright (channel="chromium") with a fake API, desktop + mobile flows, screenshots in tests/shots/ (gitignored).

## Open items
- [x] Repo, Pages, Sheet + script, web app deployed (Execute as mathew.t.graham@gmail.com, Anyone). Deployment description "Vinyl Vault 1.0.0". Future code updates: Manage deployments > edit > New version, never New deployment.
- [ ] Ideas not built yet: wishlists, barcode scanning, bulk "refresh all values", Discogs collection import, play-history view per record.
- Discogs rate limit is 60 req/min per token. Bulk value refresh would need throttling.
