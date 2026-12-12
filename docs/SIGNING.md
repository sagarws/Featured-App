# macOS code signing

The Mac builds are signed with a **stable self-signed certificate** so that
macOS keeps Screen Recording, Accessibility and other TCC permissions across
auto-updates.

## Why this exists

macOS ties a permission (e.g. Screen Recording, which Remote Desktop needs to
share this Mac's screen) to the app's *designated requirement* (DR). For an
ad-hoc–signed app the DR is the build's `cdhash`, which changes on **every
build** — so each auto-update looked like a brand-new app and the permission
was silently turned off, breaking incoming remote connections until someone at
the Mac re-granted it.

Signing every build with the *same* certificate makes the DR

```
identifier "com.featured.app" and certificate root = H"<cert sha-1>"
```

which never changes, so the permission survives updates.

This certificate is **not** Apple-notarized. On a Mac that has never run the
app, Gatekeeper still shows a warning on first launch (right-click → **Open**
once). That is expected. To remove that warning too, switch to an Apple
Developer ID (see the bottom of this file).

## Where the certificate lives

- **Login Keychain** of the build machine — `security find-identity -v -p
  codesigning` lists `Featured App Self-Signed`.
- **Backup**, outside the repo: `~/.featured-app-signing/`
  - `FeaturedApp-Signing.p12` — the cert + private key.
  - `p12-password.txt` — the password for that `.p12`.

The `.p12` and its password are **secrets**. They are never committed. Anyone
with them can sign builds that macOS treats as this app. Keep the backup safe
(a password manager is ideal).

## Building

Nothing special — the identity name is set in `electron-builder.yml`
(`mac.identity: Featured App Self-Signed`):

```
npm run build:mac         # both arches, signed
npm run build:mac:local   # arm64 dmg, signed, hardened-runtime off
```

Confirm a build is signed with the right cert:

```
codesign -d -r- "release/<version>/mac-arm64/Featured App.app" | grep designated
# → ... certificate root = H"0897246dad738a46f635679dbe9bceebbe55893d"
```

## On a new / rebuilt build machine

The cert must be in that machine's login Keychain first, or signing fails with
"no identity found". Restore it from the backup:

```
scripts/import-signing-cert.sh
```

(or copy `~/.featured-app-signing/` from the old machine first). The script
imports the `.p12` and trusts it for code signing.

## First update after this change — IMPORTANT

The currently-installed copies on your Macs are the OLD ad-hoc builds. The very
first update to a signed build is still a "new app" to macOS, so the permission
has to be granted **one last time** on each Mac. After that first signed update,
every later update keeps it automatically.

## Switching to an Apple Developer ID later

1. Enrol in the Apple Developer Program, create a "Developer ID Application"
   certificate, install it in the login Keychain.
2. Change the one line in `electron-builder.yml`:
   `identity: Developer ID Application: Your Name (TEAMID)`
3. Add notarization (electron-builder `afterSign` / `notarize`) to drop the
   Gatekeeper warning entirely.

Because that changes the certificate, permissions get re-prompted once on the
switch, then stay stable again.
