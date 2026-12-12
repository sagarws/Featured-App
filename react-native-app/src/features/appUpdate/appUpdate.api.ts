import { env } from '@/config';
import { apiClient } from '@/services/api';
import type { AppRelease } from './appUpdate.types';
import { toDirectDownloadUrl } from './utils/downloadUrl';

/** The check is a nicety: a slow server must give up long before anyone notices. */
const TIMEOUT_MS = 10_000;

/** Raw body of the release-check endpoint; every field is read defensively. */
interface SoftwareVersionResponse {
  softwareName?: unknown;
  version?: unknown;
  link?: unknown;
  mandatory?: unknown;
  isForceFullyUpdate?: unknown;
}

/** False when `APP_UPDATE_URL` is blank: the updater then stays idle. */
export function isAppUpdateConfigured(): boolean {
  return env.appUpdateUrl !== undefined;
}

/**
 * Reads the latest published build. A value of the wrong type is treated as
 * unset; an empty body throws so the caller treats it like any failed check
 * (stay quiet, try again later).
 */
export async function fetchLatestRelease(): Promise<AppRelease> {
  const url = env.appUpdateUrl;
  if (!url) throw new Error('APP_UPDATE_URL is not configured');
  const body = await apiClient.get<SoftwareVersionResponse | null>(url, {
    timeoutMs: TIMEOUT_MS,
  });
  if (!body || typeof body !== 'object') {
    throw new Error('release check returned no body');
  }
  const link = asString(body.link);
  return {
    version: asString(body.version),
    mandatory: body.mandatory === true || body.isForceFullyUpdate === true,
    downloadUrl: toDirectDownloadUrl(link),
    pageUrl: /^https:\/\/\S+$/i.test(link) ? link : '',
  };
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
