/**
 * Turns the link an admin pastes into one that answers with the file itself.
 *
 * A Google Drive share link (`drive.google.com/file/d/<id>/view`) opens a web
 * page, not the APK, so it is rewritten to Drive's direct-download URL.
 * `confirm=t` skips the "can't scan this file for viruses" page Drive puts in
 * front of anything over ~100 MB, so large builds download too.
 *
 * Any other https URL (S3, a CDN, a file server) is used as-is. Anything that
 * is not https returns "": the app installs what this points at, so a plain
 * http link is refused rather than downloaded.
 */
export function toDirectDownloadUrl(link: string): string {
  const trimmed = link.trim();
  if (!/^https:\/\/\S+$/i.test(trimmed)) return '';

  const driveId = googleDriveFileId(trimmed);
  if (driveId) {
    return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
      driveId,
    )}&export=download&confirm=t`;
  }
  return trimmed;
}

/** The file id from a drive.google.com share or open link, or undefined. */
function googleDriveFileId(url: string): string | undefined {
  const host = /^https:\/\/([^/?#]+)/i.exec(url)?.[1]?.toLowerCase();
  if (host !== 'drive.google.com') return undefined;
  const fromPath = /\/file\/d\/([A-Za-z0-9_-]+)/.exec(url)?.[1];
  if (fromPath) return fromPath;
  return /[?&]id=([A-Za-z0-9_-]+)/.exec(url)?.[1];
}
