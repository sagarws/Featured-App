import { ssh, SshError } from '../ssh';
import { shellQuote } from './paths';

export interface GitFile {
  path: string;
  origPath?: string;
  /** Porcelain status letters: index (staged) and worktree; '.' = unchanged. */
  index: string;
  worktree: string;
  untracked: boolean;
  conflict: boolean;
}

export interface GitStatus {
  isRepo: boolean;
  branch: string | null;
  detached: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: GitFile[];
  merging: boolean;
}

export interface GitBranch {
  name: string;
  current: boolean;
  remote: boolean;
  upstream: string;
}

export interface StashEntry {
  index: number;
  message: string;
  date: string;
}

export interface GitRemote {
  name: string;
  url: string;
}

/**
 * Git on a project's repository. Two implementations, one UI:
 *  - CliGit: the `git` executable on an SSH server;
 *  - LocalGit (services/local/git.ts): JGit inside the app, for local projects.
 */
export interface GitService {
  readonly kind: 'cli' | 'jgit';
  status(): Promise<GitStatus>;
  diff(file: GitFile, staged: boolean): Promise<string>;
  stage(paths: string[]): Promise<unknown>;
  unstage(paths: string[]): Promise<unknown>;
  discard(files: GitFile[]): Promise<unknown>;
  commit(message: string, amend?: boolean): Promise<unknown>;
  pull(): Promise<unknown>;
  fetch(): Promise<unknown>;
  push(setUpstream: boolean): Promise<unknown>;
  branches(): Promise<GitBranch[]>;
  checkout(branch: GitBranch): Promise<unknown>;
  createBranch(name: string): Promise<unknown>;
  merge(branch: string): Promise<unknown>;
  log(limit?: number): Promise<GitCommit[]>;
  show(hash: string): Promise<string>;
  init(): Promise<unknown>;
  stashSave(message?: string): Promise<unknown>;
  stashList(): Promise<StashEntry[]>;
  stashApply(index: number, drop: boolean): Promise<unknown>;
  stashDrop(index: number): Promise<unknown>;
  remotes(): Promise<GitRemote[]>;
  setRemote(url: string, name?: string): Promise<unknown>;
}

export const BRANCH_NAME = /^(?!-)(?!.*\.\.)(?!.*\/$)[\w./-]+$/;

export interface GitCommit {
  hash: string;
  short: string;
  author: string;
  date: string;
  subject: string;
}

/** Parses `git status --porcelain=v2 --branch -z`. */
export function parseStatusV2(out: string): Omit<GitStatus, 'isRepo' | 'merging'> {
  const s: Omit<GitStatus, 'isRepo' | 'merging'> = {
    branch: null,
    detached: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    files: [],
  };
  const fields = out.split('\0');
  for (let i = 0; i < fields.length; i++) {
    const rec = fields[i];
    if (!rec) continue;
    if (rec.startsWith('# ')) {
      const [, key, ...rest] = rec.split(' ');
      const val = rest.join(' ');
      if (key === 'branch.head') {
        s.detached = val === '(detached)';
        s.branch = s.detached ? null : val;
      } else if (key === 'branch.upstream') s.upstream = val;
      else if (key === 'branch.ab') {
        const m = /^\+(\d+) -(\d+)$/.exec(val);
        if (m) {
          s.ahead = Number(m[1]);
          s.behind = Number(m[2]);
        }
      }
      continue;
    }
    const kind = rec[0];
    if (kind === '?') {
      s.files.push({ path: rec.slice(2), index: '.', worktree: '?', untracked: true, conflict: false });
    } else if (kind === '1') {
      const parts = rec.split(' ');
      s.files.push(entry(parts[1], parts.slice(8).join(' ')));
    } else if (kind === '2') {
      const parts = rec.split(' ');
      const f = entry(parts[1], parts.slice(9).join(' '));
      f.origPath = fields[++i];
      s.files.push(f);
    } else if (kind === 'u') {
      const parts = rec.split(' ');
      s.files.push({ ...entry(parts[1], parts.slice(10).join(' ')), conflict: true });
    }
  }
  return s;
}

function entry(xy: string, path: string): GitFile {
  return { path, index: xy[0], worktree: xy[1], untracked: false, conflict: false };
}

export const isStaged = (f: GitFile) => !f.untracked && !f.conflict && f.index !== '.';
export const isChanged = (f: GitFile) => f.untracked || f.conflict || f.worktree !== '.';

/** Parses `git log` with \x1f between fields and \x1e between commits. */
export function parseLog(out: string): GitCommit[] {
  return out
    .split('\x1e')
    .map(r => r.replace(/^\n/, ''))
    .filter(Boolean)
    .map(r => {
      const [hash, short, author, date, subject] = r.split('\x1f');
      return { hash, short, author, date, subject: subject ?? '' };
    });
}

export function parseBranches(out: string): GitBranch[] {
  return out
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const [ref, head, upstream] = line.split('\t');
      const remote = ref.startsWith('refs/remotes/');
      const name = ref.replace(/^refs\/(heads|remotes)\//, '');
      return { name, current: head === '*', remote, upstream: upstream ?? '' };
    })
    .filter(b => !(b.remote && b.name.endsWith('/HEAD')));
}

/** git against a project's repository. Non-interactive: never waits for a password prompt. */
export class CliGit implements GitService {
  readonly kind = 'cli' as const;
  constructor(readonly connId: string, readonly root: string) {}

  private async git(args: string, opts: { stdin?: string; ok?: number[]; timeoutMs?: number } = {}) {
    const cmd = `cd ${shellQuote(this.root)} && GIT_TERMINAL_PROMPT=0 GIT_PAGER=cat GIT_EDITOR=true LC_ALL=C git -c core.quotepath=off -c color.ui=false ${args}`;
    const r = await ssh.exec(this.connId, cmd, { stdin: opts.stdin, timeoutMs: opts.timeoutMs ?? 60000 });
    if (!(opts.ok ?? [0]).includes(r.code)) {
      const msg = (r.stderr || r.stdout).trim() || `git exited with ${r.code}`;
      if (/command not found|not found: git/.test(msg)) throw new SshError('COMMAND_FAILED', 'git is not installed on the server');
      if (/terminal prompts disabled|could not read Username|Authentication failed/i.test(msg)) {
        throw new SshError('AUTH_FAILED', 'The remote asked for credentials. Set up an SSH key or credential helper on the server, or run the command in the terminal.');
      }
      throw new SshError('COMMAND_FAILED', msg);
    }
    return r.stdout;
  }

  async status(): Promise<GitStatus> {
    const inside = await ssh.exec(
      this.connId,
      `cd ${shellQuote(this.root)} && git rev-parse --is-inside-work-tree 2>/dev/null && git rev-parse --git-path MERGE_HEAD`,
    );
    if (inside.code !== 0 || !inside.stdout.startsWith('true')) {
      return { isRepo: false, branch: null, detached: false, upstream: null, ahead: 0, behind: 0, files: [], merging: false };
    }
    const mergeHead = inside.stdout.split('\n')[1]?.trim() ?? '';
    const [out, merge] = await Promise.all([
      this.git('status --porcelain=v2 --branch -z --untracked-files=all'),
      mergeHead
        ? ssh.exec(this.connId, `cd ${shellQuote(this.root)} && test -f ${shellQuote(mergeHead)}`)
        : Promise.resolve({ code: 1 }),
    ]);
    return { isRepo: true, merging: merge.code === 0, ...parseStatusV2(out) };
  }

  async diff(file: GitFile, staged: boolean): Promise<string> {
    if (file.untracked) {
      return this.git(`diff --no-index -- /dev/null ${shellQuote(file.path)}`, { ok: [0, 1] });
    }
    return this.git(`diff ${staged ? '--cached ' : ''}-- ${shellQuote(file.path)}`);
  }

  stage(paths: string[]) {
    return this.git(`add -A -- ${paths.map(shellQuote).join(' ')}`);
  }

  async unstage(paths: string[]) {
    const q = paths.map(shellQuote).join(' ');
    try {
      await this.git(`restore --staged -- ${q}`);
    } catch {
      // Repositories without commits (or old git) have no HEAD to restore from.
      await this.git(`rm -q --cached -r -- ${q}`);
    }
  }

  async discard(files: GitFile[]) {
    const untracked = files.filter(f => f.untracked).map(f => shellQuote(f.path));
    const tracked = files.filter(f => !f.untracked).map(f => shellQuote(f.path));
    if (tracked.length) await this.git(`checkout -- ${tracked.join(' ')}`);
    if (untracked.length) await this.git(`clean -f -- ${untracked.join(' ')}`);
  }

  commit(message: string, amend = false) {
    return this.git(`commit ${amend ? '--amend ' : ''}-F -`, { stdin: message });
  }

  pull() {
    return this.git('pull --no-edit', { timeoutMs: 180000 });
  }

  fetch() {
    return this.git('fetch --all --prune', { timeoutMs: 180000 });
  }

  async push(setUpstream: boolean) {
    return this.git(setUpstream ? 'push -u origin HEAD' : 'push', { timeoutMs: 180000 });
  }

  async branches(): Promise<GitBranch[]> {
    return parseBranches(
      await this.git(`for-each-ref --format=${shellQuote('%(refname)\t%(HEAD)\t%(upstream:short)')} refs/heads refs/remotes`),
    );
  }

  async checkout(branch: GitBranch) {
    if (branch.remote) {
      const local = branch.name.replace(/^[^/]+\//, '');
      return this.git(`checkout -b ${shellQuote(local)} --track ${shellQuote(branch.name)}`);
    }
    return this.git(`checkout ${shellQuote(branch.name)}`);
  }

  createBranch(name: string) {
    if (!BRANCH_NAME.test(name)) throw new SshError('FAILED', 'Invalid branch name');
    return this.git(`checkout -b ${shellQuote(name)}`);
  }

  merge(branch: string) {
    return this.git(`merge --no-edit -- ${shellQuote(branch)}`, { timeoutMs: 120000 });
  }

  init() {
    return this.git('init');
  }

  stashSave(message = '') {
    return this.git(`stash push --include-untracked${message ? ` -m ${shellQuote(message)}` : ''}`);
  }

  async stashList(): Promise<StashEntry[]> {
    const out = await this.git('stash list --format=%gd%x1f%s%x1f%cr');
    return out
      .split('\n')
      .filter(Boolean)
      .map(line => {
        const [ref, message, date] = line.split('\x1f');
        return { index: Number(/\{(\d+)\}/.exec(ref)?.[1] ?? 0), message: message ?? '', date: date ?? '' };
      });
  }

  stashApply(index: number, drop: boolean) {
    return this.git(`stash ${drop ? 'pop' : 'apply'} ${shellQuote(`stash@{${Math.floor(index)}}`)}`);
  }

  stashDrop(index: number) {
    return this.git(`stash drop ${shellQuote(`stash@{${Math.floor(index)}}`)}`);
  }

  async remotes(): Promise<GitRemote[]> {
    const out = await this.git('remote -v');
    const seen = new Map<string, string>();
    for (const line of out.split('\n')) {
      const m = /^(\S+)\s+(\S+)\s+\(fetch\)$/.exec(line.trim());
      if (m) seen.set(m[1], m[2]);
    }
    return [...seen.entries()].map(([name, url]) => ({ name, url }));
  }

  async setRemote(url: string, name = 'origin') {
    const exists = (await this.remotes()).some(r => r.name === name);
    return this.git(`remote ${exists ? 'set-url' : 'add'} ${shellQuote(name)} ${shellQuote(url)}`);
  }

  async log(limit = 100): Promise<GitCommit[]> {
    try {
      return parseLog(await this.git(`log -n ${limit} --pretty=format:%H%x1f%h%x1f%an%x1f%ar%x1f%s%x1e`));
    } catch (e) {
      if (e instanceof SshError && /does not have any commits/.test(e.message)) return [];
      throw e;
    }
  }

  show(hash: string) {
    if (!/^[0-9a-f]{4,64}$/.test(hash)) throw new SshError('FAILED', 'Invalid commit');
    return this.git(`show --stat --patch ${hash}`, { timeoutMs: 60000 });
  }
}
