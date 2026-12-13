# SignPath setup for Tokentank

Windows releases are signed through [SignPath Foundation](https://signpath.org)'s free
programme for open-source projects. See [CODE_SIGNING_POLICY.md](../CODE_SIGNING_POLICY.md).

These files are copies of what is set up in the SignPath web app, kept here so
changes are reviewed like code:

- `artifact-configurations/app.xml`: signs `Tokentank.exe` in the app folder.
- `artifact-configurations/installers.xml`: signs the installer and the portable build.

The Build workflow (`.github/workflows/build.yml`) signs only when it's run with
**Sign Windows files** ticked. It needs these repository settings:

| Kind | Name | What |
|---|---|---|
| Secret | `SIGNPATH_API_TOKEN` | API token of the SignPath CI user (submitter only) |
| Variable | `SIGNPATH_ORGANIZATION_ID` | SignPath organization ID |
| Variable | `SIGNPATH_PROJECT_SLUG` | `tokentank` |
| Variable | `SIGNPATH_SIGNING_POLICY_SLUG` | `release-signing` (or `test-signing` while testing) |

Every signing request waits for a maintainer to approve it in SignPath.
