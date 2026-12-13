# Signing and notarizing the macOS build

Until this is set up, the Mac build is **ad-hoc signed**: people open it once through
**System Settings › Privacy & Security › Open Anyway**, and Tokentank offers a download
link for new versions instead of installing them itself.

With an Apple Developer ID, the Build workflow can sign the Mac apps, have Apple
notarize them, and mark the build as signed, so macOS opens Tokentank without a warning
and the app installs its own updates, as on Windows.

## What the maintainer does (once)

1. **Join the Apple Developer Program** at developer.apple.com/programs (US$99 a year,
   renewed yearly). Signing stops working for new builds if the membership lapses;
   copies people already installed keep working.
2. **Make a Developer ID Application certificate.** In Xcode › Settings › Accounts ›
   Manage Certificates, or at developer.apple.com › Certificates, add a
   *Developer ID Application* certificate. Only the Account Holder can create one.
3. **Export it as a .p12** from Keychain Access (the certificate with its private key),
   with a strong password. Keep the file somewhere safe and off the repository.
4. **Make an App Store Connect API key** for notarization: App Store Connect ›
   Users and Access › Integrations › Team Keys, role *Developer*. Download the `.p8`
   file (Apple lets you download it once) and note the **Key ID** and **Issuer ID**.
5. **Add five repository secrets** (Settings › Secrets and variables › Actions):

| Secret | Value |
|---|---|
| `MAC_CERT_P12_BASE64` | the .p12 file as base64: `base64 -i DeveloperID.p12 \| pbcopy` |
| `MAC_CERT_PASSWORD` | the .p12 password |
| `APPLE_API_KEY_P8` | the whole text of the `.p8` file |
| `APPLE_API_KEY_ID` | the Key ID |
| `APPLE_API_ISSUER` | the Issuer ID |

## Making a signed release

Run **Actions › Build › Run workflow** with **Make a draft release** and **Sign and
notarize macOS files** ticked. The Mac job signs both apps (Apple Silicon and Intel) with
the hardened runtime, sends them to Apple for notarization (usually a few minutes),
staples the result, checks each app with `codesign`, `spctl` and `stapler`, and adds the
files to the draft release. If a secret is missing, the job stops and names it.

## What changes for people already using the Mac preview

The first signed version is one more manual download for them (the preview can't
install updates). After that, updates install themselves. macOS may ask once more to let
Tokentank use its Keychain item, since the app's signature changed: **Always Allow**.

## Homebrew

A signed, notarized build passes Gatekeeper, so it can be offered as a Homebrew cask
(`brew install --cask tokentank`). Homebrew's main cask list stops accepting apps that
fail Gatekeeper from September 2026, so the unsigned preview isn't eligible.
