# Releases

Pushing a tag like `v0.2.0` runs `.github/workflows/release.yml`. It checks the tag against
`apps/desktop/package.json`, runs all of CI, creates a draft GitHub release, and builds four
installers into it:

| Runner | Installer |
|---|---|
| `ubuntu-latest` | AppImage and deb |
| `windows-latest` | `LibreResearcher-Setup-<version>.exe` (NSIS) |
| `macos-latest` | `LibreResearcher-<version>-mac-arm64.dmg` (Apple silicon) |
| `macos-15-intel` | `LibreResearcher-<version>-mac-x64.dmg` (Intel) |

The draft stays a draft. A person checks that every file is there, then publishes it.

## Signing

Signing is switched on by adding secrets in the repository settings (Settings, Secrets and
variables, Actions). Without them, every step still runs and the installers are unsigned: Windows
shows a SmartScreen warning and macOS asks the user to open the app from System Settings.

### macOS (Apple Developer Program, paid)

| Secret | What it is |
|---|---|
| `MAC_CERTIFICATE_P12_BASE64` | The "Developer ID Application" certificate with its private key, exported as .p12 and base64-encoded (`base64 -i cert.p12`) |
| `MAC_CERTIFICATE_PASSWORD` | The .p12 file's password |
| `APPLE_ID` | The Apple account's email address, for notarization |
| `APPLE_APP_SPECIFIC_PASSWORD` | An app-specific password for that account (appleid.apple.com) |
| `APPLE_TEAM_ID` | The 10-character team id |

With only the certificate, the app is signed but not notarized, and macOS still warns. With all
five, electron-builder signs with the hardened runtime and `apps/desktop/build/entitlements.mac.plist`,
then notarizes. Auto-update on macOS needs a signed app.

### Windows (SignPath Foundation, free for open source)

Apply at signpath.org. Once the project is accepted, add:

| Kind | Name | What it is |
|---|---|---|
| Secret | `SIGNPATH_API_TOKEN` | The API token of a SignPath CI user |
| Variable | `SIGNPATH_ORGANIZATION_ID` | The organization id |
| Variable | `SIGNPATH_PROJECT_SLUG` | The project's slug |
| Variable | `SIGNPATH_SIGNING_POLICY_SLUG` | `release-signing` or the policy's slug |

The installer is built unsigned, uploaded as a workflow artifact, signed by SignPath, and uploaded
to the draft. `scripts/update-latest-yml.mjs` then writes the signed file's SHA-512 and size into
`latest.yml`, because electron-updater refuses a file whose hash does not match. The block map is
not uploaded for a signed build, so updates download the whole installer.

The SignPath artifact configuration decides what is signed. Sign the installer at least; signing
the app's own `.exe` inside it as well needs SignPath's deep signing of the NSIS package.

## Electron fuses

`electronFuses` in `apps/desktop/electron-builder.yml` switches off what the packaged app never
uses: running as plain Node (`ELECTRON_RUN_AS_NODE`), `NODE_OPTIONS`, and `--inspect`. The app
loads only from `app.asar`, and on macOS and Windows Electron checks that file's integrity. The
background worker is a `utilityProcess`, so none of this affects it. Development (`pnpm dev`) and
the tests run unpackaged Electron, where fuses do not apply.

## Not tested yet

None of this has run on GitHub. Before the first signed release, check on a real Mac and a real
Windows computer that the installers open without warnings and that an update installs.
