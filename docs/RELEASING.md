# Releasing

1. Set the version in `package.json`, `package-lock.json`, `server/package.json` and `server/package-lock.json`, and add a
   section to `CHANGELOG.md`. Merge it to `main`: the workflow refuses a tag whose commit is not there.
2. Tag and push: `git tag v0.2.0 && git push origin v0.2.0`.
3. The **Release** workflow builds macOS (Apple Silicon and Intel), Linux and Windows. It signs each platform it has a certificate for and
   attests the build provenance with Sigstore. Then it opens a **draft** release with the files and `SHA256SUMS.txt`.
4. Read the draft, then publish it. That also moves the server image's `latest` tag to it (`image-latest.yml`). Check that
   workflow passed.

The macOS build runs on an Apple Silicon runner (`macos-15`), which makes both the Intel and Apple Silicon apps; a step checks each app carries its own architecture. If the macOS build does not finish (no runner, or an error), the draft is still made from the Linux and Windows files and says it has no macOS downloads. Read the failed job before publishing such a draft.
Publishing such a release as the latest one breaks that platform's download links and update check until the next full release.

When GitHub has no Mac runner, set the repository variable `MAC_BUILD` to `local`
(`gh variable set MAC_BUILD --body local`; delete it afterwards). The draft is then made at once from Linux and Windows.
Build the Mac files on a Mac in a **new clone** of the tagged commit, never in a folder you work or run a server in, check them, and add them to the draft with their own checksums:

```bash
git clone --branch vX.Y.Z https://github.com/AmitNakash95/agentdeck agentdeck-release && cd agentdeck-release
npm ci && npm run build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac -c.mac.identity=- -c.mac.hardenedRuntime=false --publish never
(cd dist && shasum -a 256 *.dmg *.zip *.blockmap latest-mac.yml > SHA256SUMS-mac.txt)
gh release upload vX.Y.Z dist/*.dmg dist/*.zip dist/*.blockmap dist/latest-mac.yml dist/SHA256SUMS-mac.txt
```

Such Mac files have no build provenance and their checksum file is not signed: say so in the release notes.

A release candidate works the same: set `package.json` to `0.1.0-rc.1`, merge, tag `v0.1.0-rc.1`. A tag with a
suffix also needs its commit on `main`, and makes a draft marked as a pre-release, which the in-app updater offers only to people already on a pre-release (a normal release it offers to everyone).
For the final release set the version back to `0.1.0` and tag `v0.1.0`.

## Signing (optional, set once as repository secrets)

| Platform | Secrets | What you need |
|---|---|---|
| macOS signing | `MAC_CERT_P12_BASE64`, `MAC_CERT_PASSWORD` | A *Developer ID Application* certificate exported as .p12, then `base64 -i cert.p12` |
| macOS notarization | `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | An app-specific password from appleid.apple.com |
| Windows | `WIN_CERT_PFX_BASE64`, `WIN_CERT_PASSWORD` | A code-signing certificate (.pfx), base64 |

Without them, the apps are built unsigned. The checksums and provenance attestation are made either way. On macOS "unsigned" still means *sealed ad hoc* (`-c.mac.identity=-` in `release.yml`): Electron's own bundle is ad-hoc signed for its original files, so renaming the app and flipping fuses would otherwise leave a signature that fails `codesign --verify` (macOS may call the app damaged). Check a release with `codesign --verify --deep --strict AgentDeck.app`. To build the same way on your Mac: `CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --dir -c.mac.identity=- -c.mac.hardenedRuntime=false`. An ad-hoc app is still not trusted by Gatekeeper (the first time: System Settings → Privacy & Security → **Open Anyway**; right-click → Open on macOS 14 and earlier) and cannot update itself in place; only a Developer ID can do both.

## Auto-update

AgentDeck checks the newest **published** release (drafts are never offered) every 6 hours and tells the user; it
downloads only when they click Update, or by itself if they turned that on in Settings (off by default). It reads the
`latest*.yml` files the workflow attaches (`latest-mac.yml`, `latest-linux.yml`, `latest.yml`), so keep them in the
release. The download is checked against the sha512 in those files, and a version that is not newer is ignored.

| Build | Update and restart |
|---|---|
| Windows setup .exe, Linux AppImage, macOS signed with a Developer ID | electron-updater downloads and installs it |
| macOS unsigned | The app downloads the zip, checks its sha512, and a script swaps the app after it quits (`src/main/self-update.ts`) |
| Linux .deb | The .deb is downloaded, checked and opened in the system's installer |
| macOS run from the disk image, or a folder it cannot write | Announced, with a link to the release |

Unsigned builds are verified against the sha512 in the release's `latest*.yml` only: whoever can publish a release can
update every installed copy. Protect the repository accordingly (next section).

The repository must be public for the app to read its releases.

## Who can release

The workflow checks that a tag matches `package.json` and is on `main`, but someone who can push a tag can also push a commit
that changes the workflow. What really decides is set on GitHub, under Settings:

- **Rules → Rulesets:** a tag ruleset for `v*` that restricts creating, updating and deleting, with only the owner on the bypass list.
- **Environments → `release`:** the owner as required reviewer, and only `v*` tags allowed. The draft, image and `latest` jobs use
  this environment, so each waits for that approval.
- **Collaborators:** write access is enough to publish a release or a package by hand, whatever the two settings above say. Give
  it only to people you would trust with every installed copy; for others, pull requests from a fork are enough.

## Withdrawing old versions

For versions that should no longer be downloaded. The order matters: the download links and every app's update check read the
latest release, so there must be a newer one first.

1. Publish the new release. Check that it is marked **Latest**, that the five `releases/latest/download/…` links in the README
   work, and that an installed older app finds and installs the update.
2. Check that `docker buildx imagetools inspect ghcr.io/amitnakash95/agentdeck-server:latest` and the same for `:vX.Y.Z` give one digest.
3. Delete the old releases, but **keep their git tags**: the CHANGELOG, the compare links and anyone who took `server/` from a tag use them
   (`gh release delete vA.B.C --yes`, without `--cleanup-tag`).
4. Delete the old image versions under Packages, with the untagged versions and `sha256-…` tags that belong to them. Never delete
   an untagged version the new release's index names: its Intel and ARM images are untagged too.
5. Delete the old Release runs' `dist-*` artifacts (Actions → the run). New ones go by themselves after 5 days.
6. If a version is withdrawn for a weakness, publish a security advisory with the affected and fixed versions, and credit whoever
   reported it.

Deleting cannot be undone, and does not reach copies people already have.

## Release assets

File names carry no version (`artifactName` in `package.json`), so the README and website link to
`releases/latest/download/…`. Those links work once a release that is not a pre-release is published.

Each release has the installers, `SHA256SUMS.txt` with its Sigstore signature (`SHA256SUMS.txt.sigstore.json`), the build
provenance (`provenance.intoto.jsonl`) and `latest*.yml` for the updater. The same workflow pushes the team server image to
`ghcr.io/amitnakash95/agentdeck-server` (tagged with the version); publishing a full release points `latest` at the same image. The first time, open
the package on GitHub (Packages) and set its visibility to public so anyone can pull it.

## Verifying a download

```bash
gh attestation verify AgentDeck-mac-arm64.dmg --repo AmitNakash95/agentdeck
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
# The checksums themselves are signed with Sigstore (keyless, by this repository's Release workflow):
cosign verify-blob SHA256SUMS.txt --bundle SHA256SUMS.txt.sigstore.json \
  --certificate-identity-regexp '^https://github.com/AmitNakash95/agentdeck/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```
