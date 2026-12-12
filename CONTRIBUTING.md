# Contributing to Tokentank

Thanks for helping. Tokentank is a small Electron app, so most changes are a few files.

## Run it

```
npm install
npm test        # fast, no keys needed
npm run demo    # the widget with made-up numbers
npm start       # the real thing
```

Node.js 22 or newer. Windows and macOS are the main targets; Linux works for development.

## Ground rules

- **Keys stay local.** Never log a key, put it in an error message, send it anywhere but the vendor's own API, or pass it to the UI. Read `src/keystore.js` and `src/preload.js` before touching anything near keys.
- **Read-only.** Tokentank only calls endpoints that read usage, cost or balance. No endpoint that changes anything in someone's account.
- **Official docs only.** Every endpoint, field and unit must come from the vendor's own documentation. Link it in your PR.
- **Plain words in the UI.** Short, friendly, no jargon. Setup steps describe where to click, in 2–4 steps.
- **Tests for parsing.** Every provider has tests with a fake `fetch` (see `test/helpers.js`).

## Add a new platform

This is the most useful contribution. A platform qualifies if a person can paste **one key** (plus at most one ID) and read **spend**, **balance** or **quota** from an official API. OAuth flows and cloud-signed requests (AWS SigV4, Azure AD) are out of scope for now.

1. **Pick the kind.**
   - `spend`: the API reports money spent over time (Claude, OpenAI, Together).
   - `balance`: the API reports money left (OpenRouter, DeepSeek, Kimi).
   - `quota`: the API reports usage against an allowance with a reset date (ElevenLabs).
2. **Write the provider** in `src/providers/` (or add it to `balances.js` / `spendapis.js`). Export `fetchUsage({ key, options, gauge, start, end, fetchImpl })` and return the shape from `aggregate()`:
   ```js
   { spend, items: [{ label, usd }], daily: [{ date, usd }], balance, note }
   // optional: currency: 'CNY'   quota: { used, limit, unit, resetsAt }
   ```
   Use `requestJSON` from `http.js`: it handles timeouts and turns HTTP errors into friendly messages without the key.
3. **Register it** in `src/providers/index.js` under `TYPES` (label, name, kind, key label, key page URL) and add 2–4 setup steps to `GUIDES`. Use the vendor's exact button names only if their docs show them; otherwise describe the section ("Open the API keys section").
4. **Add a colour**: `--c-<type>` in `src/renderer/styles.css` (light and dark) and the type in `COLORED` in `app.js`.
5. **Add tests** in `test/` that check the URL, the auth header and the parsing of the documented example response.
6. **Update the README** platform table, with the docs link.

## Pull requests

- One change per PR. Describe what a user would notice, before and after.
- `npm test` must pass. Add screenshots for UI changes (`npm run demo` helps).
- Be kind in reviews. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Releases (maintainers)

Bump `version` in `package.json`, then push a tag like `v0.3.0`. The Build workflow builds the Windows installer, the portable .exe and the macOS .dmg and publishes them to GitHub Releases; installed copies update themselves from there.

## Making a release (maintainers)

1. Bump `version` in `package.json` and merge to `main`.
2. In **Actions › Build › Run workflow**, tick **Make a draft release** and run it. Windows and macOS builds are added to a draft release for that version.
3. Release notes come from `.github/release-notes/<version>.md` if it exists. Open the draft under **Releases**, check the files and notes, then press **Publish release**. Publishing creates the tag, and installed copies update from it.
