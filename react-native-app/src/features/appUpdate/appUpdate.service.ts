import { Linking } from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { appVersion, logger } from '@/shared/utils';
import { fetchLatestRelease, isAppUpdateConfigured } from './appUpdate.api';
import type { AppUpdateState, AppRelease } from './appUpdate.types';
import { isNewerVersion } from './utils/compareVersions';

/**
 * Self-update for the sideloaded build.
 *
 * Asks the release-check endpoint (APP_UPDATE_URL) for the latest version. A
 * mandatory build is downloaded at once; an optional one waits until the user
 * taps Update. "Download link" instead opens the published link in the browser. The APK is then
 * checked and handed to the Android package installer, which always asks the
 * user to confirm and refuses an APK signed with a different key, so this
 * can update the app but never replace it with something else.
 *
 * A module-level singleton (like the session store): a download outlives the
 * screen that started it, and two screens asking at once share one check.
 */

const APK_MIME = 'application/vnd.android.package-archive';

/** A screen mount re-checks at most this often; `retry()` ignores it. */
export const MIN_CHECK_INTERVAL_MS = 15 * 60 * 1000;

const PROGRESS_INTERVAL_MS = 500;

/** blob-util applies `timeout` to the connect only; file downloads get no read timeout. */
const CONNECT_TIMEOUT_MS = 30_000;

/**
 * A download that receives nothing for this long is cancelled and reported as
 * failed. Without it a stalled connection would leave the updater
 * "downloading" — and every later check waiting on it — until the app restarts.
 */
export const DOWNLOAD_STALL_MS = 2 * 60 * 1000;
const STALL_CHECK_MS = 15_000;

/** An APK is a zip: its first four bytes are "PK\x03\x04", base64 "UEsDBA==". */
const ZIP_MAGIC_BASE64 = 'UEsDBA==';

type Listener = (state: AppUpdateState) => void;

let state: AppUpdateState = { status: 'idle' };
/** The newer build the last check found; what `download()` fetches. */
let pending: AppRelease | null = null;
let lastCheckAt = 0;
let inFlight: Promise<void> | null = null;
let downloading: Promise<void> | null = null;
/** Versions whose installer has already been opened on its own this run. */
const autoInstalled = new Set<string>();
/** Optional versions whose pop-up the user closed with "Later" this run. */
const dismissed = new Set<string>();
const listeners = new Set<Listener>();

function setState(next: AppUpdateState): void {
  state = next;
  for (const l of listeners) l(state);
}

function updateDir(): string {
  return `${ReactNativeBlobUtil.fs.dirs.CacheDir}/app-update`;
}

function apkPathFor(version: string): string {
  return `${updateDir()}/akshar-${version}.apk`;
}

/**
 * Deletes every file in the update folder except `keep`. Stops old APKs piling
 * up in the cache (tens of MB each), including the one just installed.
 */
async function clearUpdateDir(keep?: string): Promise<void> {
  const dir = updateDir();
  if (!(await ReactNativeBlobUtil.fs.exists(dir))) return;
  const names = await ReactNativeBlobUtil.fs.ls(dir);
  await Promise.all(
    names
      .map(name => `${dir}/${name}`)
      .filter(path => path !== keep)
      .map(path => ReactNativeBlobUtil.fs.unlink(path)),
  );
}

/**
 * True when the file starts like an APK. Catches the usual bad downloads: a
 * Drive "quota exceeded" or sign-in page saved as HTML, or a link that points
 * at the wrong file (the Mac .dmg). Reads 4 bytes, not the whole file.
 */
async function looksLikeApk(path: string): Promise<boolean> {
  const headPath = `${path}.head`;
  try {
    await ReactNativeBlobUtil.fs.slice(path, headPath, 0, 4);
    const head: unknown = await ReactNativeBlobUtil.fs.readFile(
      headPath,
      'base64',
    );
    return head === ZIP_MAGIC_BASE64;
  } finally {
    await ReactNativeBlobUtil.fs.unlink(headPath).catch((error: unknown) => {
      // Four bytes in the cache folder; the next clearUpdateDir removes it.
      logger.warn('app-update: could not remove header probe', error);
    });
  }
}

async function download(release: AppRelease): Promise<void> {
  const { version, mandatory, downloadUrl, pageUrl } = release;
  const apkPath = apkPathFor(version);
  // Written under another name and renamed only once complete and checked,
  // so a download cut short by a killed app is never offered as installable.
  const partPath = `${apkPath}.part`;

  const dir = updateDir();
  if (!(await ReactNativeBlobUtil.fs.exists(dir))) {
    await ReactNativeBlobUtil.fs.mkdir(dir);
  }
  await clearUpdateDir(apkPath);

  // Already fetched and checked by an earlier run.
  if (await ReactNativeBlobUtil.fs.exists(apkPath)) {
    setState({ status: 'ready', version, mandatory, pageUrl, apkPath });
    return;
  }

  setState({ status: 'downloading', version, mandatory, pageUrl, progress: 0 });
  let lastDataAt = Date.now();
  let watchdog: ReturnType<typeof setInterval> | undefined;
  try {
    const task = ReactNativeBlobUtil.config({
      path: partPath,
      fileCache: true,
      timeout: CONNECT_TIMEOUT_MS,
    })
      .fetch('GET', downloadUrl)
      .progress({ interval: PROGRESS_INTERVAL_MS }, (received, total) => {
        lastDataAt = Date.now();
        if (total > 0) {
          setState({
            status: 'downloading',
            version,
            mandatory,
            pageUrl,
            progress: Math.min(received / total, 1),
          });
        }
      });

    watchdog = setInterval(() => {
      if (Date.now() - lastDataAt > DOWNLOAD_STALL_MS) {
        logger.warn(
          `app-update: no data for ${DOWNLOAD_STALL_MS} ms, cancelling`,
        );
        // Rejects `task`, which lands in the catch below as a failed download.
        task.cancel();
      }
    }, STALL_CHECK_MS);
    const response = await task;

    const httpStatus = response.info().status;
    if (httpStatus < 200 || httpStatus >= 300) {
      throw new Error(`APK download answered HTTP ${httpStatus}`);
    }
    if (!(await looksLikeApk(partPath))) {
      throw new Error(
        'downloaded file is not an APK — check the link in the release settings',
      );
    }
    await ReactNativeBlobUtil.fs.mv(partPath, apkPath);
    logger.info(`app-update: ${version} downloaded`);
    setState({ status: 'ready', version, mandatory, pageUrl, apkPath });
  } catch (error) {
    logger.error('app-update: download failed', error);
    await ReactNativeBlobUtil.fs
      .unlink(partPath)
      .catch((cleanupError: unknown) => {
        // The next attempt overwrites the partial file anyway; only worth a note.
        logger.warn(
          'app-update: could not remove partial download',
          cleanupError,
        );
      });
    setState({ status: 'failed', version, mandatory, pageUrl });
  } finally {
    clearInterval(watchdog);
  }
}

async function runCheck(): Promise<void> {
  lastCheckAt = Date.now();
  if (!isAppUpdateConfigured()) return;
  let release: AppRelease;
  try {
    release = await fetchLatestRelease();
  } catch (error) {
    // Offline or server down: stay quiet and keep whatever we already have.
    // The API client has already logged the failure in detail.
    logger.warn('app-update: version check failed', error);
    return;
  }

  if (!isNewerVersion(release.version, appVersion)) {
    pending = null;
    setState({ status: 'idle' });
    // Up to date, so any APK left in the cache (usually the one just
    // installed) is dead weight.
    await clearUpdateDir().catch((error: unknown) =>
      logger.warn('app-update: could not clear old downloads', error),
    );
    return;
  }

  if (!release.downloadUrl) {
    // Nothing the app could install; an admin needs to fix the link.
    logger.warn(
      `app-update: ${release.version} is published without a usable https link`,
    );
    pending = null;
    setState({ status: 'idle' });
    return;
  }

  pending = release;
  if (release.mandatory) {
    await startDownload();
    return;
  }
  // Keep a finished or running download of this same version; otherwise ask.
  const sameVersion =
    state.status !== 'idle' && state.version === release.version;
  if (!sameVersion || state.status === 'failed') {
    setState({
      status: 'available',
      version: release.version,
      mandatory: false,
      pageUrl: release.pageUrl,
    });
  }
}

function startDownload(): Promise<void> {
  if (downloading) return downloading;
  const release = pending;
  if (!release) return Promise.resolve();
  downloading = download(release)
    .catch((error: unknown) => {
      // download() handles its own failures; this guards a bug in it from
      // becoming an unhandled rejection on an user's device.
      logger.error('app-update: download crashed', error);
    })
    .finally(() => {
      downloading = null;
    });
  return downloading;
}

export const appUpdateService = {
  getState(): AppUpdateState {
    return state;
  },

  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /**
   * Checks for a newer build. A mandatory one starts downloading straight away;
   * an optional one becomes `available` and waits for `startDownload()`.
   * Concurrent calls share one run; calls within MIN_CHECK_INTERVAL_MS of the
   * last check are skipped unless `force` is set. Never throws.
   */
  check(options: { force?: boolean } = {}): Promise<void> {
    if (inFlight) return inFlight;
    if (!options.force && Date.now() - lastCheckAt < MIN_CHECK_INTERVAL_MS) {
      return Promise.resolve();
    }
    inFlight = runCheck()
      .catch((error: unknown) => {
        // runCheck handles its own failures; this guards a bug in it.
        logger.error('app-update: check crashed', error);
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  },

  /** The user tapped Update on an optional build. Never throws. */
  startDownload,

  /** Restart after a failed download (or a failed check). Never throws. */
  retry(): Promise<void> {
    if (state.status === 'failed' && pending) return startDownload();
    return appUpdateService.check({ force: true });
  },

  /**
   * Opens the Android installer for the downloaded APK. Resolves false when
   * there is nothing ready or the installer could not be opened.
   */
  async install(): Promise<boolean> {
    if (state.status !== 'ready') return false;
    try {
      await ReactNativeBlobUtil.android.actionViewIntent(
        state.apkPath,
        APK_MIME,
      );
      return true;
    } catch (error) {
      logger.error('app-update: could not open the installer', error);
      return false;
    }
  },

  /**
   * True the first time it is called for `version` in this run of the app.
   * Lets a screen open the installer on its own once, without reopening it
   * every time the user comes back to that screen after declining.
   */
  claimAutoInstall(version: string): boolean {
    if (autoInstalled.has(version)) return false;
    autoInstalled.add(version);
    return true;
  },

  /**
   * Opens the published link (the Drive page) in the browser, for users who
   * prefer to download and install the APK themselves. Resolves false when
   * there is no link or nothing could open it.
   */
  async openDownloadPage(): Promise<boolean> {
    if (state.status === 'idle' || !state.pageUrl) return false;
    try {
      await Linking.openURL(state.pageUrl);
      return true;
    } catch (error) {
      logger.error('app-update: could not open the download link', error);
      return false;
    }
  },

  /** The user closed the optional-update pop-up; it stays closed this run. */
  dismiss(version: string): void {
    dismissed.add(version);
  },

  isDismissed(version: string): boolean {
    return dismissed.has(version);
  },

  /** Test-only: forget all state between cases. */
  resetForTests(): void {
    state = { status: 'idle' };
    pending = null;
    lastCheckAt = 0;
    inFlight = null;
    downloading = null;
    autoInstalled.clear();
    dismissed.clear();
    listeners.clear();
  },
};
