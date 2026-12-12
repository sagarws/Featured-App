/**
 * Compares two dotted versions ("2.0.4", "2.1", "3.0.0-beta.1").
 * Returns a positive number when `a` is newer, negative when older, 0 when equal.
 *
 * Missing parts count as 0 ("2.1" === "2.1.0"). A pre-release sorts before its
 * release ("3.0.0-beta" < "3.0.0"), and two pre-releases of the same release
 * compare by their tag as plain text — enough for the tags this app ships.
 *
 * A part that is not a number makes the version unreadable, and an unreadable
 * version is never "newer": a typo on the server must not trigger an update.
 */
export function compareVersions(a: string, b: string): number {
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return 0;

  const length = Math.max(pa.parts.length, pb.parts.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (pa.parts[i] ?? 0) - (pb.parts[i] ?? 0);
    if (diff !== 0) return diff;
  }

  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

/** True only when `candidate` is a readable version strictly newer than `current`. */
export function isNewerVersion(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}

function parse(version: string): { parts: number[]; pre: string } | null {
  const trimmed = version.trim();
  if (!trimmed) return null;
  const dash = trimmed.indexOf('-');
  const core = dash === -1 ? trimmed : trimmed.slice(0, dash);
  const pre = dash === -1 ? '' : trimmed.slice(dash + 1);
  const parts = core.split('.');
  if (parts.some(part => !/^\d+$/.test(part))) return null;
  return { parts: parts.map(Number), pre };
}
