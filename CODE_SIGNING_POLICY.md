# Code signing policy

**Status:** Windows releases up to 0.3.x are not signed yet. Tokentank is applying to SignPath Foundation's free code signing programme for open-source projects. Once it is approved, Windows releases are signed as described below, and this line changes to say from which version.

Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).

## What gets signed

- `Tokentank.exe`, the app itself, as installed.
- `Tokentank-Setup-x.y.z.exe`, the installer.
- `Tokentank-x.y.z-portable.exe`, the portable build.

Only files built from this repository's own source are signed. Electron's own runtime files that ship inside the app (for example its DLLs) are upstream code and are left as they are.

**macOS:** Mac builds are ad-hoc signed for now (no Apple Developer ID), so they are not covered by this policy. The workflow is ready to sign and notarize them with an Apple Developer ID once one is set up: see [docs/macos-signing.md](docs/macos-signing.md).

## How signed files are made

- Every signed file is built from the source in this repository by the [Build workflow](.github/workflows/build.yml), on GitHub-hosted runners. Nothing built on a personal computer is ever signed.
- The workflow sends the files to SignPath, which checks that they came from that workflow run on this repository.
- Each signing request is approved by hand, by an approver listed below, before anything is signed.
- Signed files are attached to a draft GitHub Release, checked, and then published. Installed copies update only from published GitHub Releases.
- The SignPath artifact configurations are kept in [`.signpath/`](.signpath/), so changes to what is signed are reviewed like code.

## Team roles

| Role | Who |
|---|---|
| Committers and reviewers | [Alex Ishiguro (@ishboogoo)](https://github.com/ishboogoo) |
| Approvers | [Alex Ishiguro (@ishboogoo)](https://github.com/ishboogoo) |

Pull requests from anyone else are reviewed by a reviewer before they are merged. Changes are sometimes drafted with AI coding assistants under the maintainer's direction; the maintainer reviews each one and is responsible for everything that is merged.

All team members use multi-factor authentication for GitHub and for SignPath.

## Privacy policy

Tokentank does not send information to any networked system unless the user asks it to, with two exceptions that the user controls:

- **The AI services you connect.** Tokentank sends each API key you enter only to that service's own API, to read your spend and credits. It sends nothing to services you haven't connected.
- **Update checks.** Tokentank asks GitHub Releases whether a new version is out. You can turn this off in Settings › Updates.

There are no accounts, no analytics and no servers of ours. Keys are encrypted on your computer. The full list of calls is in the [README](README.md#privacy). Your use of each AI service and of GitHub is covered by that company's own privacy policy.

## Reporting a problem

If you think a signed Tokentank file was misused, or something signed shouldn't have been, report it privately as described in [SECURITY.md](SECURITY.md).
