/**
 * The latest Android build, read from the release-check endpoint
 * (`APP_UPDATE_URL`, e.g. GET /api/software/akshar):
 *
 *   { "softwareName": "akshar", "version": "0.1.0",
 *     "link": "https://drive.google.com/file/d/<id>/view?usp=drivesdk",
 *     "updatedAt": "2026-12-12T08:18:04.987Z" }
 *
 * `mandatory` / `isForceFullyUpdate` are not sent today; when the server
 * starts sending either as true, older installs are blocked until they update.
 */
export interface AppRelease {
  /** Latest published build, e.g. "0.2.0". "" when none is set. */
  version: string;
  /** True: every older install must update before it can be used again. */
  mandatory: boolean;
  /** Direct https URL of the APK (a Drive share link is already converted). "" when unusable. */
  downloadUrl: string;
  /** The link as published (the Drive page), opened in the browser by "Download link". "" when not https. */
  pageUrl: string;
}

/** Fields carried by every state that concerns a specific newer build. */
interface ReleaseInfo {
  version: string;
  mandatory: boolean;
  pageUrl: string;
}

/**
 * Where the updater is. One value for the whole app: the download keeps going
 * when the screen that started it unmounts.
 *
 * - `idle`        — up to date, never checked, updater off, or the check failed
 *                   (silently; an unreachable server must not nag the user).
 * - `available`   — a newer optional build exists; waiting for the user.
 * - `downloading` — fetching the APK; `progress` is 0..1.
 * - `ready`       — the checked APK is on disk; `install()` opens it.
 * - `failed`      — the download failed or was not an APK; `retry()` restarts.
 */
export type AppUpdateState =
  | { status: 'idle' }
  | ({ status: 'available' } & ReleaseInfo)
  | ({ status: 'downloading'; progress: number } & ReleaseInfo)
  | ({ status: 'ready'; apkPath: string } & ReleaseInfo)
  | ({ status: 'failed' } & ReleaseInfo);

export type ActiveAppUpdateState = Exclude<AppUpdateState, { status: 'idle' }>;
