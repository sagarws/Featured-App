# In-app updater

`src/features/appUpdate/` — self-update for the sideloaded Android build
(ported from TrackVid's updater).

## How it works

1. On launch, and when the app comes back to the foreground (at most every
   15 min), it calls `APP_UPDATE_URL` (`.env`), e.g.
   `GET https://check-otp-khaki.vercel.app/api/software/akshar`:
   ```json
   { "softwareName": "akshar", "version": "0.1.0",
     "link": "https://drive.google.com/file/d/<id>/view?usp=drivesdk",
     "updatedAt": "2026-12-12T08:18:04.987Z" }
   ```
2. If `version` is newer than `package.json`'s version, a pop-up appears:
   - **Update**: downloads the APK in the app (a Drive share link is turned into
     a direct download), checks that it really is an APK, then opens the system
     installer.
   - **Download link**: opens `link` in the browser.
   - **Later**: closes the pop-up for this run.
3. The sidebar's bottom shows the installed version and, when an update is
   out, the same Update button and download link.

If the server sends `"mandatory": true` (or `"isForceFullyUpdate": true`), the
pop-up can't be closed and the download starts right away.

## Releasing a new version

1. Raise `version` in `package.json`, and `versionName` / `versionCode` in
   `android/app/build.gradle`.
2. `npm run apk:release`, upload the APK to Drive (anyone with the link can view).
3. Update the server record's `version` and `link`.

The installer only accepts an APK signed with the same key as the installed app.

## Limits

- `REQUEST_INSTALL_PACKAGES` is forbidden on Google Play: remove the updater
  and the permission from any Play build.
- A blank `APP_UPDATE_URL` turns the updater off.
