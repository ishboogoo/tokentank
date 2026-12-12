# Security policy

Tokentank handles admin and management API keys, which can do more than read costs. Security reports are very welcome.

## Report a problem privately

Please **don't open a public issue** for security problems. Use GitHub's private reporting instead: on the repository page, open **Security › Report a vulnerability**. If that isn't available, contact the maintainer (@ishboogoo) on GitHub and ask for a private channel.

Include what you found, how to reproduce it, and what an attacker could do with it. You'll get a reply as soon as possible, and credit in the release notes if you want it.

## What counts

- A key being logged, shown, written in plain text, sent to anyone but the vendor's own API, or reachable from the UI.
- A way for web content, a page or a vendor response to run code in the app or reach the main process.
- Anything that lets the app change something in a user's vendor account (Tokentank should only read).
- Problems in the update path (GitHub Releases) or the build workflow.

## How keys are handled

- Encrypted with Electron `safeStorage` (Windows DPAPI, macOS Keychain) in `keys.json` in the app's data folder; saving is refused if secure storage isn't available.
- Decrypted only in the main process, right before a request to the vendor.
- The UI is sandboxed (`contextIsolation`, `sandbox`, strict CSP, no navigation, no new windows) and can only hand a key over, never read it back.
