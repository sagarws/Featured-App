import ReactNativeBlobUtil from 'react-native-blob-util';
import { appVersion } from '@/shared/utils';
import { fetchLatestRelease } from '../appUpdate.api';
import {
  appUpdateService,
  DOWNLOAD_STALL_MS,
  MIN_CHECK_INTERVAL_MS,
} from '../appUpdate.service';
import type { AppRelease } from '../appUpdate.types';

jest.mock('../appUpdate.api', () => ({
  fetchLatestRelease: jest.fn(),
  isAppUpdateConfigured: () => true,
}));

const fetchRelease = jest.mocked(fetchLatestRelease);
const blob = jest.mocked(ReactNativeBlobUtil);

const NEWER = '99.0.0';
const URL = 'https://cdn.test/akshar.apk';
const PAGE = 'https://drive.google.com/file/d/abc/view';
const APK = `/tmp/cache/app-update/akshar-${NEWER}.apk`;
const PART = `${APK}.part`;
const ZIP_HEAD = 'UEsDBA==';

function release(patch: Partial<AppRelease> = {}): AppRelease {
  return {
    version: NEWER,
    mandatory: true,
    downloadUrl: URL,
    pageUrl: PAGE,
    ...patch,
  };
}

/** Makes `config().fetch().progress()` resolve to a response with `status`. */
function mockDownload(status: number, progress?: [number, number]) {
  const fetch = jest.fn(() => ({
    progress: (
      _opts: unknown,
      cb: (received: number, total: number) => void,
    ) => {
      if (progress) cb(...progress);
      return Object.assign(Promise.resolve({ info: () => ({ status }) }), {
        cancel: jest.fn(),
      });
    },
  }));
  blob.config.mockReturnValue({ fetch } as never);
  return fetch;
}

/** A download that never sends a byte; `cancel()` rejects it like blob-util does. */
function mockStalledDownload() {
  const cancel = jest.fn();
  blob.config.mockReturnValue({
    fetch: () => ({
      progress: () => {
        let reject: (e: Error) => void = () => undefined;
        const task = new Promise((_resolve, rej) => {
          reject = rej;
        });
        cancel.mockImplementation(() => reject(new Error('canceled')));
        return Object.assign(task, { cancel });
      },
    }),
  } as never);
  return cancel;
}

/** The update folder exists; the final APK does not (until a test says so). */
function mockDisk({ apkExists = false }: { apkExists?: boolean } = {}) {
  blob.fs.exists.mockImplementation(async (path: string) =>
    path === APK ? apkExists : true,
  );
}

beforeEach(() => {
  appUpdateService.resetForTests();
  jest.clearAllMocks();
  mockDisk();
  blob.fs.ls.mockResolvedValue([]);
  blob.fs.readFile.mockResolvedValue(ZIP_HEAD);
});

describe('appUpdateService.check', () => {
  it('stays idle and clears old downloads when already up to date', async () => {
    fetchRelease.mockResolvedValue(release({ version: appVersion }));
    blob.fs.ls.mockResolvedValue([`akshar-${appVersion}.apk`]);

    await appUpdateService.check();

    expect(appUpdateService.getState()).toEqual({ status: 'idle' });
    expect(blob.fs.unlink).toHaveBeenCalledWith(
      `/tmp/cache/app-update/akshar-${appVersion}.apk`,
    );
    expect(blob.config).not.toHaveBeenCalled();
  });

  it('ignores a newer version published without a usable link', async () => {
    fetchRelease.mockResolvedValue(release({ downloadUrl: '' }));

    await appUpdateService.check();

    expect(appUpdateService.getState()).toEqual({ status: 'idle' });
    expect(blob.config).not.toHaveBeenCalled();
  });

  it('downloads a mandatory build straight away and offers it', async () => {
    fetchRelease.mockResolvedValue(release());
    const fetch = mockDownload(200, [50, 100]);
    const seen: unknown[] = [];
    appUpdateService.subscribe(s => seen.push(s));

    await appUpdateService.check();

    expect(blob.config).toHaveBeenCalledWith({
      path: PART,
      fileCache: true,
      timeout: 30_000,
    });
    expect(fetch).toHaveBeenCalledWith('GET', URL);
    expect(seen).toContainEqual({
      status: 'downloading',
      version: NEWER,
      mandatory: true,
      pageUrl: PAGE,
      progress: 0.5,
    });
    expect(blob.fs.mv).toHaveBeenCalledWith(PART, APK);
    expect(appUpdateService.getState()).toEqual({
      status: 'ready',
      version: NEWER,
      mandatory: true,
      pageUrl: PAGE,
      apkPath: APK,
    });
  });

  it('waits for the operator before downloading an optional build', async () => {
    fetchRelease.mockResolvedValue(release({ mandatory: false }));
    mockDownload(200);

    await appUpdateService.check();

    expect(appUpdateService.getState()).toEqual({
      status: 'available',
      version: NEWER,
      mandatory: false,
      pageUrl: PAGE,
    });
    expect(blob.config).not.toHaveBeenCalled();

    await appUpdateService.startDownload();

    expect(appUpdateService.getState()).toMatchObject({
      status: 'ready',
      mandatory: false,
    });
  });

  it('keeps a finished optional download when re-checked', async () => {
    fetchRelease.mockResolvedValue(release({ mandatory: false }));
    mockDownload(200);
    await appUpdateService.check();
    await appUpdateService.startDownload();

    await appUpdateService.check({ force: true });

    expect(appUpdateService.getState().status).toBe('ready');
  });

  it('rejects a file that is not an APK (an HTML error page, the .dmg)', async () => {
    fetchRelease.mockResolvedValue(release());
    mockDownload(200);
    blob.fs.readFile.mockResolvedValue('PCFET0M='); // "<!DOC"

    await appUpdateService.check();

    expect(blob.fs.mv).not.toHaveBeenCalled();
    expect(blob.fs.unlink).toHaveBeenCalledWith(PART);
    expect(appUpdateService.getState()).toEqual({
      status: 'failed',
      version: NEWER,
      mandatory: true,
      pageUrl: PAGE,
    });
  });

  it('rejects an HTTP error', async () => {
    fetchRelease.mockResolvedValue(release());
    mockDownload(404);

    await appUpdateService.check();

    expect(blob.fs.mv).not.toHaveBeenCalled();
    expect(appUpdateService.getState().status).toBe('failed');
  });

  it('cancels a download that stops receiving data', async () => {
    jest.useFakeTimers();
    try {
      fetchRelease.mockResolvedValue(release());
      const cancel = mockStalledDownload();

      const check = appUpdateService.check();
      await jest.advanceTimersByTimeAsync(DOWNLOAD_STALL_MS + 30_000);
      await check;

      expect(cancel).toHaveBeenCalledTimes(1);
      expect(appUpdateService.getState().status).toBe('failed');
    } finally {
      jest.useRealTimers();
    }
  });

  it('retries a failed download without asking the server again', async () => {
    fetchRelease.mockResolvedValue(release());
    mockDownload(500);
    await appUpdateService.check();
    expect(appUpdateService.getState().status).toBe('failed');

    mockDownload(200);
    await appUpdateService.retry();

    expect(fetchRelease).toHaveBeenCalledTimes(1);
    expect(appUpdateService.getState().status).toBe('ready');
  });

  it('reuses an APK already downloaded by an earlier run', async () => {
    fetchRelease.mockResolvedValue(release());
    mockDisk({ apkExists: true });

    await appUpdateService.check();

    expect(blob.config).not.toHaveBeenCalled();
    expect(appUpdateService.getState()).toMatchObject({
      status: 'ready',
      apkPath: APK,
    });
  });

  it('stays quiet when the server cannot be reached', async () => {
    fetchRelease.mockRejectedValue(new Error('offline'));

    await expect(appUpdateService.check()).resolves.toBeUndefined();

    expect(appUpdateService.getState()).toEqual({ status: 'idle' });
  });

  it('shares one request between concurrent callers', async () => {
    fetchRelease.mockResolvedValue(release({ version: appVersion }));

    await Promise.all([appUpdateService.check(), appUpdateService.check()]);

    expect(fetchRelease).toHaveBeenCalledTimes(1);
  });

  it('skips a re-check inside the interval unless forced', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      fetchRelease.mockResolvedValue(release({ version: appVersion }));
      await appUpdateService.check();

      now.mockReturnValue(1_000_000 + MIN_CHECK_INTERVAL_MS - 1);
      await appUpdateService.check();
      expect(fetchRelease).toHaveBeenCalledTimes(1);

      await appUpdateService.retry();
      expect(fetchRelease).toHaveBeenCalledTimes(2);

      now.mockReturnValue(1_000_000 + 3 * MIN_CHECK_INTERVAL_MS);
      await appUpdateService.check();
      expect(fetchRelease).toHaveBeenCalledTimes(3);
    } finally {
      now.mockRestore();
    }
  });
});

describe('appUpdateService.install', () => {
  it('does nothing until an APK is ready', async () => {
    await expect(appUpdateService.install()).resolves.toBe(false);
    expect(blob.android.actionViewIntent).not.toHaveBeenCalled();
  });

  it('hands the ready APK to the Android installer', async () => {
    fetchRelease.mockResolvedValue(release());
    mockDownload(200);
    await appUpdateService.check();

    await expect(appUpdateService.install()).resolves.toBe(true);
    expect(blob.android.actionViewIntent).toHaveBeenCalledWith(
      APK,
      'application/vnd.android.package-archive',
    );
  });

  it('reports false when the installer cannot be opened', async () => {
    fetchRelease.mockResolvedValue(release());
    mockDownload(200);
    await appUpdateService.check();
    blob.android.actionViewIntent.mockRejectedValueOnce(new Error('ENOAPP'));

    await expect(appUpdateService.install()).resolves.toBe(false);
  });
});

describe('appUpdateService.openDownloadPage', () => {
  it('opens the published link, not the direct download', async () => {
    const { Linking } =
      jest.requireActual<typeof import('react-native')>('react-native');
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    fetchRelease.mockResolvedValue(release({ mandatory: false }));
    await appUpdateService.check();

    await expect(appUpdateService.openDownloadPage()).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith(PAGE);
  });

  it('does nothing while up to date', async () => {
    await expect(appUpdateService.openDownloadPage()).resolves.toBe(false);
  });
});

describe('appUpdateService.dismiss', () => {
  it('remembers a closed pop-up per version', () => {
    appUpdateService.dismiss(NEWER);
    expect(appUpdateService.isDismissed(NEWER)).toBe(true);
    expect(appUpdateService.isDismissed('100.0.0')).toBe(false);
  });
});

describe('appUpdateService.claimAutoInstall', () => {
  it('allows one automatic install per version', () => {
    expect(appUpdateService.claimAutoInstall(NEWER)).toBe(true);
    expect(appUpdateService.claimAutoInstall(NEWER)).toBe(false);
    expect(appUpdateService.claimAutoInstall('100.0.0')).toBe(true);
  });
});
