/**
 * POSIX path helpers for remote paths, and the single quoting function every
 * remote command goes through.
 */

/** Quotes one argument for a POSIX shell: 'it'\''s' — safe for any byte except NUL. */
export function shellQuote(arg: string): string {
  if (arg.includes('\0')) throw new Error('NUL byte in shell argument');
  if (arg !== '' && /^[A-Za-z0-9_@%+=:,./-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** Normalises '/a//b/./c/../d/' → '/a/b/d'. Relative inputs stay relative. */
export function normalize(path: string): string {
  const abs = path.startsWith('/');
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop();
      else if (!abs) out.push('..');
      continue;
    }
    out.push(part);
  }
  const joined = out.join('/');
  return abs ? `/${joined}` : joined || '.';
}

export function join(...parts: string[]): string {
  return normalize(parts.filter(Boolean).join('/'));
}

export function dirname(path: string): string {
  const n = normalize(path);
  if (n === '/') return '/';
  const i = n.lastIndexOf('/');
  if (i < 0) return '.';
  return i === 0 ? '/' : n.slice(0, i);
}

export function basename(path: string): string {
  const n = normalize(path);
  if (n === '/') return '/';
  return n.slice(n.lastIndexOf('/') + 1);
}

export function extname(path: string): string {
  const b = basename(path);
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(i + 1).toLowerCase() : '';
}

/** True when `path` is `root` or inside it (both absolute, after normalising). */
export function isInside(root: string, path: string): boolean {
  const r = normalize(root);
  const p = normalize(path);
  if (!r.startsWith('/') || !p.startsWith('/')) return false;
  return r === '/' || p === r || p.startsWith(`${r}/`);
}

/** Path relative to root ('' for the root itself). */
export function relative(root: string, path: string): string {
  const r = normalize(root);
  const p = normalize(path);
  if (p === r) return '';
  return r === '/' ? p.slice(1) : p.slice(r.length + 1);
}

/**
 * A single file or folder name typed by the user: no separators, no '.' / '..',
 * no control characters. Returns an error message, or null when valid.
 */
export function validateName(name: string): string | null {
  if (!name.trim()) return 'Enter a name';
  if (name === '.' || name === '..') return '"." and ".." are not allowed: files stay inside the project folder';
  if (name.includes('/')) return 'A name cannot contain "/"';
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(name)) return 'A name cannot contain control characters';
  if (name.length > 255) return 'That name is too long';
  return null;
}

/**
 * Resolves a user-typed relative path ('src/new/file.ts') under `base`, and
 * guarantees the result stays inside `root`. Throws on traversal.
 */
export function resolveInside(root: string, base: string, typed: string): string {
  if (typed.includes('\0')) throw new Error('Invalid path');
  const target = typed.startsWith('/') ? normalize(typed) : join(base, typed);
  if (!isInside(root, target)) throw new Error('The path must stay inside the project folder');
  return target;
}
