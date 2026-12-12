import { ssh, SshError } from '../ssh';
import { shellQuote } from './paths';

export interface SearchOptions {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  excludes: string[];
  /** Stop after this many matching lines in total. */
  maxResults: number;
}

export interface SearchMatch {
  line: number;
  text: string;
}

export interface SearchFileResult {
  /** Relative to the project root. */
  path: string;
  matches: SearchMatch[];
}

/** Parses `path\0line:text` records (grep --null -n / rg --null -n). */
export function parseMatches(out: string, maxLineLength = 300): SearchFileResult[] {
  const byFile = new Map<string, SearchMatch[]>();
  for (const rec of out.split('\n')) {
    const nul = rec.indexOf('\0');
    if (nul < 0) continue;
    const path = rec.slice(0, nul).replace(/^\.\//, '');
    const rest = rec.slice(nul + 1);
    const colon = rest.indexOf(':');
    if (colon < 0) continue;
    const line = Number(rest.slice(0, colon));
    if (!Number.isFinite(line)) continue;
    let text = rest.slice(colon + 1).replace(/\r$/, '');
    if (text.length > maxLineLength) text = `${text.slice(0, maxLineLength)}…`;
    const list = byFile.get(path) ?? [];
    list.push({ line, text });
    byFile.set(path, list);
  }
  return [...byFile.entries()].map(([path, matches]) => ({ path, matches }));
}

const SAFE_DIR = /^[\w.@+-]+$/;

/** grep (portable: GNU and BSD) or ripgrep when the server has it. */
export function buildSearchCommand(root: string, o: SearchOptions, useRg: boolean): string {
  const excludes = o.excludes.filter(d => SAFE_DIR.test(d));
  const cap = `| head -n ${Math.max(1, Math.floor(o.maxResults))}`;
  if (useRg) {
    const flags = [
      '--line-number',
      '--no-heading',
      '--with-filename',
      '--null',
      '--color never',
      '--hidden',
      '--max-columns 1000',
      o.caseSensitive ? '--case-sensitive' : '--ignore-case',
      o.wholeWord ? '--word-regexp' : '',
      o.regex ? '' : '--fixed-strings',
      "-g '!.git'",
      ...excludes.map(d => `-g ${shellQuote(`!${d}`)}`),
    ].filter(Boolean);
    return `cd ${shellQuote(root)} && rg ${flags.join(' ')} -e ${shellQuote(o.query)} -- . ${cap}`;
  }
  const flags = [
    '-rnIH',
    '--null',
    o.regex ? '-E' : '-F',
    o.caseSensitive ? '' : '-i',
    o.wholeWord ? '-w' : '',
    ...excludes.map(d => `--exclude-dir=${shellQuote(d)}`),
  ].filter(Boolean);
  return `cd ${shellQuote(root)} && grep ${flags.join(' ')} -e ${shellQuote(o.query)} -- . ${cap}`;
}

export function buildFindCommand(root: string, pattern: string, excludes: string[], max: number): string {
  const glob = /[*?[]/.test(pattern) ? pattern : `*${pattern}*`;
  const prune = excludes
    .filter(d => SAFE_DIR.test(d))
    .map(d => `-name ${shellQuote(d)}`)
    .join(' -o ');
  const pruneExpr = prune ? `\\( ${prune} \\) -prune -o ` : '';
  return `cd ${shellQuote(root)} && find . ${pruneExpr}-type f -iname ${shellQuote(glob)} -print | head -n ${max}`;
}

const rgCache = new Map<string, boolean>();

export async function searchText(connId: string, root: string, o: SearchOptions): Promise<SearchFileResult[]> {
  if (!o.query) return [];
  let useRg = rgCache.get(connId);
  if (useRg === undefined) {
    const r = await ssh.exec(connId, 'command -v rg >/dev/null 2>&1');
    useRg = r.code === 0;
    rgCache.set(connId, useRg);
  }
  const r = await ssh.exec(connId, buildSearchCommand(root, o, useRg), { timeoutMs: 60000, maxBytes: 2 * 1024 * 1024 });
  // grep/rg: 0 = matches, 1 = none, 2 = error (but partial output is still useful).
  if (r.code === 2 && !r.stdout) {
    throw new SshError('COMMAND_FAILED', r.stderr.trim() || 'Search failed (check the regular expression)');
  }
  return parseMatches(r.stdout);
}

export async function searchFiles(connId: string, root: string, pattern: string, excludes: string[], max = 300) {
  if (!pattern.trim()) return [];
  const r = await ssh.exec(connId, buildFindCommand(root, pattern.trim(), excludes, max), { timeoutMs: 60000 });
  return r.stdout
    .split('\n')
    .filter(Boolean)
    .map(p => p.replace(/^\.\//, ''));
}

/** Replaces in one text; returns the new text and the count. Matches the search semantics. */
export function replaceInText(
  text: string,
  o: Pick<SearchOptions, 'query' | 'caseSensitive' | 'wholeWord' | 'regex'>,
  replacement: string,
): { text: string; count: number } {
  const source = o.regex ? o.query : o.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(o.wholeWord ? `\\b(?:${source})\\b` : source, o.caseSensitive ? 'g' : 'gi');
  let count = 0;
  const out = text.replace(re, (...args) => {
    count++;
    if (!o.regex) return replacement;
    // Support $1… in regex mode, as VS Code does.
    const groups = args.slice(1, -2) as string[];
    return replacement.replace(/\$(\d)/g, (_, d: string) => groups[Number(d) - 1] ?? '');
  });
  return { text: out, count };
}
