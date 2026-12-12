import { apiClient } from '@/services/api';
import { fetchLatestRelease, isAppUpdateConfigured } from '../appUpdate.api';

jest.mock('@/services/api', () => ({ apiClient: { get: jest.fn() } }));

const get = jest.mocked(apiClient.get);

// The exact body check-otp-khaki.vercel.app served on 2026-12-12.
const LIVE = {
  softwareName: 'akshar',
  version: '0.1.0',
  link: 'https://drive.google.com/file/d/1gRUfRMlYA1hcwHxLC8WDmxULelw47Q8K/view?usp=drivesdk',
  updatedAt: '2026-12-12T08:18:04.987Z',
};

describe('fetchLatestRelease', () => {
  it('reads the release from APP_UPDATE_URL', async () => {
    get.mockResolvedValue(LIVE);

    expect(isAppUpdateConfigured()).toBe(true);
    await expect(fetchLatestRelease()).resolves.toEqual({
      version: '0.1.0',
      mandatory: false,
      downloadUrl:
        'https://drive.usercontent.google.com/download?id=1gRUfRMlYA1hcwHxLC8WDmxULelw47Q8K&export=download&confirm=t',
      pageUrl: LIVE.link,
    });
    expect(get).toHaveBeenCalledWith(
      'https://updates.test.local/api/software/akshar',
      { timeoutMs: 10_000 },
    );
  });

  it('is mandatory when the server sends either flag', async () => {
    get.mockResolvedValue({ ...LIVE, mandatory: true });
    await expect(fetchLatestRelease()).resolves.toMatchObject({
      mandatory: true,
    });
    get.mockResolvedValue({ ...LIVE, isForceFullyUpdate: true });
    await expect(fetchLatestRelease()).resolves.toMatchObject({
      mandatory: true,
    });
  });

  it('treats wrong types and non-https links as unset', async () => {
    get.mockResolvedValue({
      version: 2,
      mandatory: 'yes',
      link: 'http://x/a.apk',
    });
    await expect(fetchLatestRelease()).resolves.toEqual({
      version: '',
      mandatory: false,
      downloadUrl: '',
      pageUrl: '',
    });
  });

  it('throws on an empty body', async () => {
    get.mockResolvedValue(null);
    await expect(fetchLatestRelease()).rejects.toThrow();
  });
});
