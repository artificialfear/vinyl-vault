# Changelog

## 1.13.3 — 2026-11-29 (backend 1.7.3)
- Single adds, edits, deletes and plays can't double up either. When a slow connection resends a save, the server recognises it and saves it once. Adding a real second copy still works.

## 1.13.2 — 2026-11-29 (backend 1.7.2)
- Imports can't double up any more. If the same batch reaches the server twice (a retried connection or a second tap), it's only saved once, and the message says how many were already in your collection.
- Removed duplicates saved twice by mistake: 100 of Chris's movies from his import, plus 1 of his records and 2 of Amanda's that were added twice within a minute. All are in each person's Recently deleted list for 30 days.

## 1.13.1 — 2026-11-29 (backend 1.7.1)
- Movies imported without posters (before movie search was switched on) now get matched to TMDB automatically by the nightly update: poster, director, runtime and genres. It only links a movie when the title matches exactly and the year is within one, so it doesn't guess.
- A movie with no match gets a **🎬 Find on TMDB** button in its details, so you can pick the right movie yourself.

## 1.13.0 — 2026-11-29 (needs backend 1.7.0)
- **In a store? Do we own it?** + Add → 🔍 (or the button in the offline banner). Scan or type a barcode:
  - It tells you if you or someone else owns that exact pressing, owns a different pressing, or nobody has it. Nothing gets added unless you tap Add it.
  - For movies it also says when you'd be upgrading (“Owned as DVD. This one is 4K UHD + Blu-ray: an upgrade.”).
  - You can also type a title to search everyone’s collection.
- **Works with no signal.** The app now keeps a copy of itself on your phone, so it opens in a store with bad reception and shows your saved collection. Barcodes are now saved on records (new adds, and existing records as the nightly update reaches them), so the check can match exact pressings offline.
- **Deleted by mistake?** Deleting now offers Undo, and More… → Recently deleted can bring back anything from the last 30 days.
- **Weekly backups.** A copy of the whole family Sheet is saved to a “Vinyl Vault Backups” folder in Mat’s Google Drive every week. The last 8 are kept.
- **Values update themselves.** Every night, Discogs values and rarity refresh automatically. No more running Update all values.
- **Value over time.** Tap the est. value box (or More… → Value over time) for a chart of your collection’s value week by week, plus which records went up or down the most.
- Faster on phones: lists and grids load smaller poster/cover images. Full-size images load only in a record’s details and full-screen view.
- Fixed: spinning or editing a record whose notes started with “=”, “+”, “-” or “@” could make Google Sheets treat that text as a formula.

## 1.12.0 — 2026-11-29
- **Movies.** A Vinyl | Movies switch at the top of every tab keeps Blu-rays, 4K discs, DVDs and steelbooks on their own shelf. Each device remembers which one you were on.
  - Posters instead of square covers, in every view (Grid sizes, Crate, Flow, Timeline, Spines).
  - Badges for 4K, Blu-ray, DVD, 3D, Steelbook and Sealed. Spines look like the real cases: blue Blu-ray, black 4K, metallic steelbooks.
  - Details: director, format, edition, studio, region, runtime, genres, disc and case condition, sealed, barcode, and a link to TMDB.
  - Add movies by searching The Movie Database (TMDB), scanning the barcode (it fills in 4K / Blu-ray and Steelbook / store exclusives from the product name), or importing a list copied from blu-ray.com or a spreadsheet.
  - Edition chips (Steelbook, Criterion, Best Buy Exclusive…) to tap instead of typing.
  - Case photos straighten to a case shape (4:5) instead of a square.
  - “▶ Watch it” logs a viewing and opens a little cinema with curtains. The Watch tab picks tonight’s movie (by genre too), and has a Year on Screen recap.
  - Sorting is Title A–Z for movies. There’s no price lookup for movies, so values are whatever you type.
- **Records: value and rarity.** Sorting by Value now shows the $ value on each record. A new **Rarest (Discogs)** sort orders records by how few Discogs members own them, with a 💎 Rare badge on records that few own or many want. Run More… → Update all values once to fetch rarity for existing records.

## 1.11.1 — 2026-11-29
- Pop-up messages (like "Added: …  UNDO") now appear at the top of the screen instead of covering the bottom of your list.
- Pop-ups with an Undo button disappear after 6 seconds instead of 10.
- Tap a pop-up's message, or flick it up, to dismiss it early. Its Undo button still works as before.

## 1.11.0 — 2026-11-29
- Tap the cover in a record's details (look for the small ⤢ badge) to see it full screen.
- Pinch or double-tap to zoom in (up to 5×), and drag to look around while zoomed. On a computer, scroll or double-click to zoom.
- Swipe down, tap the dark area, press ✕ or Esc to close. The record stays open underneath.

## 1.10.1 — 2026-11-29
- Big is back to the same card size as before 1.10 (2 per row on a phone). The A–Z rail is slimmer and sits in the page margin instead of narrowing the cards.
- Small shows exactly 3 per row on phones (about 120px covers on bigger screens).
- Fixed: letters with no records showed as tall grey boxes on the A–Z rail.

## 1.10.0 — 2026-11-29
- Grid view has four sizes, picked with the buttons above the records:
  - Big: today's cards.
  - Small: covers only, about 5 per row on a phone.
  - List: one line per record with a tiny cover, title, artist and year.
  - Spines: records standing on shelves with the title running sideways, 40+ on screen. Tap a spine to open it.
- Pinch in on the records to fit more, pinch out to make them bigger. Trackpad pinch works on a computer.
- Your size choice is remembered on each device. Switching size keeps your place.
- A–Z rail down the right edge when sorted by Artist: tap a letter or slide your thumb down it to jump (a big letter shows while you slide). Sorted by Year, it jumps by decade. Letters with no records are dimmed and jump to the next one that has some.
- Works in Family too. Spines there show a coloured dot for whose record it is.

## 1.9.2 — 2026-11-29
- Timeline: decade counts read "1 record" with a proper space (the Synthwave heading font squeezed the space out).
- Flow: covers now follow your finger as you swipe and glide to a stop. A quick flick skips a few records, and a slow drag lands exactly where you let go. Animations are shorter and lighter on phones.
- Crate Flip: swipe up and down beside the crate (left or right of the records) to scroll the page. Swiping on the records still flips them.

## 1.9.1 — 2026-11-29
- On phones, the cover section now has two buttons: 📷 Take photo opens the camera straight away, and 🖼 Choose photo opens your photo library.
- "Add cover photo" on a record without a cover now opens the camera directly on phones.

## 1.9.0 — 2026-11-29
- Cover photos now crop themselves. Snap a picture of a record lying on a table and the app finds the sleeve's four corners, straightens it (even if you shot it at an angle) and crops it to a square.
- Drag any of the four corner dots to fix the crop; a magnifier shows exactly where the corner sits. Buttons to rotate, re-run auto-detect or use the whole photo.
- Enhance (on by default) brightens dim photos, removes the yellow tint from indoor lights and sharpens a little. You can turn it off, and the app remembers your choice.
- If the app can't find the edges (busy patterned backgrounds), it puts a square in the middle for you to drag into place instead of guessing wrong.

## 1.8.0 — 2026-11-29
- Add your own cover photos. Tap 📷 Add photo in the add/edit form, or 📷 Add cover photo on any record without a cover. Take a picture or pick one from your phone, then drag, zoom and rotate it into a square.
- Photos are shrunk on your phone and only uploaded when you save. They live in a "Vinyl Vault Covers" folder in Mat's Google Drive.
- Replacing a photo or deleting the record moves the old photo to the Drive trash.

## 1.7.1 — 2026-11-29
- Synthwave is the default theme for anyone who hasn't picked one. Anyone who already chose a theme keeps it.
- Glitch effects are gone: no more glitching when switching tabs, views or Spin sections, opening Now Playing, or paging through Year in Wax.
- Barcode scanner focus:
  - It picks your phone's main rear lens (not the ultra-wide), with a Switch lens button if you have more than one. Your pick is remembered.
  - It asks for continuous autofocus, and you can tap the picture to refocus.
  - It starts at 2× zoom so you can hold the record farther back, with a zoom slider.
  - It has a Light button on phones with a flashlight.
  - It uses a sharper camera picture.
  - Autofocus, zoom and Light work on Android. On iPhone you get the lens choice and the sharper picture.

## 1.6.2 — 2026-11-29
- Crate Flip: swipe down to pull the front record toward you and reveal the next one (swipe up goes back).
- Crate Flip: one tap always opens the front record, even right after flipping. It no longer needs a second tap or flips back with a flash.
- Cover Wall removed, so the four views (Grid, Crate, Flow, Timeline) fit in one row.
- No more blue or gray box where you tap, and tapping records no longer selects text.
- Synthwave: the background stays put while scrolling, with no dark gaps on iPhone.

## 1.6.0 — 2026-11-29
- New ways to see your collection (switcher above the records, in My Crate and Family): Grid, Crate Flip (flip through a 3D bin), Cover Wall (edge-to-edge covers, three tile sizes), Flow (an iPod-style carousel) and Timeline (by decade and year, with a chart to jump around).
- My Crate's toolbar is one row now: search, shelf and sort live in "Filter & sort", with chips showing any active filters. Refresh moved to More….
- New Spin tab:
  - What should I spin? picks a record for you, leaning toward ones you haven't played in a while. It spins a reel and lands on one, ready to play.
  - Year in Wax: a story-style recap of your year (spins by month, most played, top artist, decade and label, oldest record, collection value).
  - Family overlap: compare crates with anyone in the family. See what you both have and what only one of you has.

## 1.5.1 — 2026-11-29
- My Crate shows just two stats, record count and estimated value, in one row. Spin counts are still on each record, and price paid is in each record's details.

## 1.5.0 — 2026-11-29
- New app icon (VHS case with a record) for the browser tab and the phone home screen.
- Texting the invite link now shows a synthwave "Vinyl Vault" preview picture.
- You can paste a whole invite link into the passcode box. This fixes iPhones, where the home-screen app doesn't share Safari's saved sign-in.

## 1.4.0 — 2026-11-29
- Theme picker (palette button, top right): VHS Rental, 70s Hi-Fi, Crate Digger, Mixtape, Synthwave, plus Classic Dark and Light. Each device remembers its own pick.
- Now Playing screen when you play a record, different for each theme: a paused VHS tape with on-screen display, bouncing VU meters, a spinning turntable, cassette reels, or a synthwave sunset. It has a running timer and an undo button.
- Rolling tape counter for your record count, a blinking REC badge while adding, glitch transitions, price stickers and themed empty screens.
- If your phone is set to reduce motion, flicker and glitch effects switch off.

## 1.3.0 — 2026-11-29
- Scan a barcode with your phone camera to find the exact pressing.
- Catalog # search for older records with no barcode (use the number on the spine or label).
- Quick-add mode for cataloging a stack: set a default shelf and grades once, tap a result to add it instantly. A unique barcode match adds itself, and the scanner reopens for the next record. Every add has an Undo.
- Import a whole Discogs collection by username (public collections), with condition grades and notes.
- Import a list or CSV (paste or upload), including Discogs collection exports. Rows are matched to Discogs, and you review and pick before importing.
- After an import, covers, tracklists and values fill in automatically in the background with a progress bar.
- New "More…" menu in My Crate: fill in missing details, update all values, export CSV, invite family.

## 1.2.0 — 2026-11-28
- Undo a spin: after tapping "Spin it," an Undo button appears for 10 seconds.
- Fixed: messages (including errors) were hidden behind an open record.

## 1.1.0 — 2026-11-28
- Invite links: tap "Invite family" to copy a link that signs family members in automatically, so nobody types the passcode.

## 1.0.0 — 2026-11-28
- First release: family passcode, pick-your-name, My Crate with stats, search, shelf filter and sorting.
- Family tab: browse anyone's crate, plus "who has it?" search across everyone.
- Add records by searching Discogs (cover art, label, catalog #, tracklist and value fill in automatically) or by hand.
- Condition grades, price paid, estimated value with Discogs refresh, shelf/crate, notes.
- "Spin it" button keeps a play count and last-played date.
- CSV export, light/dark theme, works on phones.
