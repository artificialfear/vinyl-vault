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

Both values stay on Google's side, so they never appear in the public GitHub repo.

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
Send them **https://artificialfear.github.io/vinyl-vault/** and the passcode. Each person taps **Add me** the first time. Their phone remembers them after that.

- **Add to home screen:** in Safari, Share → Add to Home Screen; in Chrome, ⋮ → Add to Home screen.
- **Changing the passcode:** edit `FAMILY_CODE` in Script Properties. Everyone gets asked for the new one on their next action. No redeploy needed.
- **Backups:** the Sheet *is* the database, so Google's version history (File → Version history) covers you. Each person can also use **Export CSV** on their crate.
