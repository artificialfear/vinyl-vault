# Vinyl Vault — one-time setup

This takes about 15 minutes. Do it from your **personal** Google account, not your sccpss.com account.

## 1. Make the Google Sheet + script
1. Create a new Google Sheet named **Vinyl Vault**.
2. Open **Extensions → Apps Script**.
3. Delete the starter code in `Code.gs` and paste in all of `apps-script/Code.gs` from this repo. Save.
4. In the function dropdown, pick **setup** and click **Run**. Approve the authorization prompt. You should now see **Records**, **Members** and **Plays** tabs in the Sheet.

## 2. Set the passcode (and Discogs token)
1. In Apps Script, open **Project Settings** (gear icon) → **Script Properties** → **Add script property**.
2. Add `FAMILY_CODE` and give it a passcode the family will use. Pick something longer than a PIN, like `needle-drop-1977`.
3. Get a Discogs token:
   - Sign in at discogs.com (a free account is fine).
   - Go to **Settings → Developers** (discogs.com/settings/developers) → **Generate new token**.
   - Copy the token.
4. Add a second property: `DISCOGS_TOKEN` = that token.

5. Optional, for the Movies side: get a TMDB key so movie search, posters and director/runtime details work.
   - Make a free account at themoviedb.org and confirm your email.
   - Go to **Settings → API** (themoviedb.org/settings/api) → **Create** → choose **Developer**, accept the terms, and fill in the short form (Type: Personal; App name: Vinyl Vault; URL: the GitHub Pages address; a one-line description).
   - Copy the **API Read Access Token** (the long one). The shorter **API Key** works too.
   - Add a property: `TMDB_TOKEN` = that token.
   Barcode scanning of movies uses a free product lookup (about 100 scans a day) and needs no key.

These values stay on Google's side, so they never appear in the public GitHub repo.

## 3. Deploy the web app
1. Click **Deploy → New deployment** → gear → **Web app**.
2. Set **Execute as: Me** and **Who has access: Anyone**. ("Anyone" is required so family members don't need Google sign-in. The passcode is what protects the data.)
3. Click **Deploy** and copy the **Web app URL** (it ends in `/exec`).

Later updates: **Deploy → Manage deployments → pencil → Version: New version → Deploy**. Don't use "New deployment" again, because that changes the URL.

## 4. Connect the site
Paste the URL into `config.js`:
```js
window.VV_CONFIG = { API_URL: 'https://script.google.com/macros/s/…/exec' };
```
Then run `python3 stamp.py`, commit, and push. (Claude does this step if you send the URL.)

## 5. Share with family
Open the site, enter the passcode once, then tap **Invite family** (in My Crate, or on the pick-your-name screen) and copy the link. It looks like `https://artificialfear.github.io/vinyl-vault/?code=…`.

Text that link to family. Opening it signs their device in automatically, so nobody types a passcode. They pick their name or tap **Add me**, and their phone remembers them after that.

The link contains the passcode, so only send it to family.

- **Add to home screen:** in Safari, Share → Add to Home Screen; in Chrome, ⋮ → Add to Home screen.
- **Changing the passcode:** edit `FAMILY_CODE` in Script Properties, then send a fresh invite link. Old links and saved devices stop working on their next action. No redeploy needed.
- **Backups:** the Sheet *is* the database, so Google's version history (File → Version history) covers you. Each person can also use **Export CSV** on their crate.
