import { newId } from '../../shared/utils/id';
import {
  BRANCH_NAME,
  type GitBranch,
  type GitCommit,
  type GitFile,
  type GitRemote,
  type GitService,
  type GitStatus,
  type StashEntry,
} from '../remote/git';
import { SshError } from '../ssh';
import { local } from '.';

export interface LocalGitContext {
  /** Commit author for this device. */
  identity: () => { authorName: string; authorEmail: string };
  /** Secret reference for the remote URL (GitHub token), or {}. */
  auth: (url?: string) => { secretId?: string; username?: string };
}

const EMPTY: GitStatus = { isRepo: false, branch: null, detached: false, upstream: null, ahead: 0, behind: 0, files: [], merging: false };

/** Git for local projects: JGit in the app (Android has no git executable). */
export class LocalGit implements GitService {
  readonly kind = 'jgit' as const;
  constructor(readonly root: string, private readonly ctx: LocalGitContext) {}

  private run<T = string>(op: string, args: object = {}, taskId = newId('g')): Promise<T> {
    return local.git(taskId, this.root, op, args) as Promise<T>;
  }

  private async json<T>(op: string, args: object = {}): Promise<T> {
    return JSON.parse(await this.run(op, args)) as T;
  }

  private async network(op: string, extra: object = {}) {
    const remotes = await this.remotes().catch(() => []);
    const url = remotes.find(r => r.name === 'origin')?.url ?? remotes[0]?.url;
    return this.run(op, { ...extra, ...this.ctx.auth(url) });
  }

  async status(): Promise<GitStatus> {
    try {
      return await this.json<GitStatus>('status');
    } catch (e) {
      if (e instanceof SshError && e.code === 'NOT_A_REPO') return EMPTY;
      throw e;
    }
  }
  diff(file: GitFile, staged: boolean) {
    return this.run('diff', { path: file.path, staged, untracked: file.untracked });
  }
  stage(paths: string[]) {
    return this.run('stage', { paths });
  }
  unstage(paths: string[]) {
    return this.run('unstage', { paths });
  }
  discard(files: GitFile[]) {
    return this.run('discard', {
      tracked: files.filter(f => !f.untracked).map(f => f.path),
      untracked: files.filter(f => f.untracked).map(f => f.path),
    });
  }
  commit(message: string, amend = false) {
    return this.run('commit', { message, amend, ...this.ctx.identity() });
  }
  pull() {
    return this.network('pull');
  }
  fetch() {
    return this.network('fetch');
  }
  push(setUpstream: boolean) {
    return this.network('push', { setUpstream });
  }
  branches() {
    return this.json<GitBranch[]>('branches');
  }
  checkout(branch: GitBranch) {
    return this.run('checkout', { name: branch.name, remote: branch.remote });
  }
  createBranch(name: string) {
    if (!BRANCH_NAME.test(name)) throw new SshError('FAILED', 'Invalid branch name');
    return this.run('createBranch', { name });
  }
  merge(branch: string) {
    return this.run('merge', { name: branch });
  }
  log(limit = 100) {
    return this.json<GitCommit[]>('log', { limit });
  }
  show(hash: string) {
    return this.run('show', { hash });
  }
  init() {
    return this.run('init');
  }
  stashSave(message = '') {
    return this.run('stashSave', { message, untracked: true, ...this.ctx.identity() });
  }
  stashList() {
    return this.json<StashEntry[]>('stashList');
  }
  stashApply(index: number, drop: boolean) {
    return this.run('stashApply', { index, drop });
  }
  stashDrop(index: number) {
    return this.run('stashDrop', { index });
  }
  remotes() {
    return this.json<GitRemote[]>('remotes');
  }
  setRemote(url: string, name = 'origin') {
    return this.run('setRemote', { url, name });
  }
}
