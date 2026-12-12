import { ssh, SshError, type RemoteEntry } from '../ssh';
import { basename, dirname, isInside, join, normalize, shellQuote } from './paths';

/**
 * File operations on a project. Every path is checked against the project
 * root before anything is sent to the server.
 */
export class RemoteFs {
  constructor(readonly connId: string, readonly root: string) {}

  private check(path: string): string {
    const p = normalize(path);
    if (!isInside(this.root, p)) {
      throw new SshError('INVALID_PATH', 'The path must stay inside the project folder');
    }
    return p;
  }

  /** Folders first, then files, case-insensitive. */
  async list(path: string, showHidden: boolean): Promise<RemoteEntry[]> {
    const entries = await ssh.list(this.connId, this.check(path));
    return entries
      .filter(e => showHidden || !e.name.startsWith('.'))
      .sort((a, b) => {
        const ad = isDirLike(a) ? 0 : 1;
        const bd = isDirLike(b) ? 0 : 1;
        return ad - bd || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      });
  }

  stat(path: string) {
    return ssh.stat(this.connId, this.check(path));
  }

  read(path: string, maxBytes: number) {
    return ssh.read(this.connId, this.check(path), maxBytes);
  }

  write(path: string, content: string, expectedMtime = -1) {
    return ssh.write(this.connId, this.check(path), content, expectedMtime);
  }

  /** Creates an empty file; refuses to overwrite one that exists. */
  async createFile(path: string): Promise<void> {
    const p = this.check(path);
    if (await this.exists(p)) throw new SshError('EXISTS', `${basename(p)} already exists`);
    await this.mkdirp(dirname(p));
    await ssh.write(this.connId, p, '');
  }

  async createFolder(path: string): Promise<void> {
    const p = this.check(path);
    if (await this.exists(p)) throw new SshError('EXISTS', `${basename(p)} already exists`);
    await this.mkdirp(p);
  }

  async exists(path: string): Promise<boolean> {
    try {
      await ssh.stat(this.connId, this.check(path));
      return true;
    } catch (e) {
      if (e instanceof SshError && e.code === 'NOT_FOUND') return false;
      throw e;
    }
  }

  rename(from: string, to: string) {
    return ssh.rename(this.connId, this.check(from), this.check(to));
  }

  /** Recursive delete. Never the project root itself. */
  async remove(path: string): Promise<void> {
    const p = this.check(path);
    if (p === normalize(this.root)) throw new SshError('INVALID_PATH', 'The project folder itself cannot be deleted here');
    await this.run(`rm -rf -- ${shellQuote(p)}`);
  }

  async copy(from: string, toDir: string): Promise<string> {
    const src = this.check(from);
    const dest = await this.freeName(join(this.check(toDir), basename(src)));
    await this.run(`cp -R -- ${shellQuote(src)} ${shellQuote(dest)}`);
    return dest;
  }

  async move(from: string, toDir: string): Promise<string> {
    const src = this.check(from);
    const dest = this.check(join(toDir, basename(src)));
    if (dest === src) return src;
    if (isInside(src, dest)) throw new SshError('INVALID_PATH', 'A folder cannot be moved into itself');
    if (await this.exists(dest)) throw new SshError('EXISTS', `${basename(dest)} already exists there`);
    await ssh.rename(this.connId, src, dest);
    return dest;
  }

  private async mkdirp(path: string): Promise<void> {
    if (await this.exists(path)) return;
    await this.run(`mkdir -p -- ${shellQuote(path)}`);
  }

  /** 'name copy', 'name copy 2', … next to the file, keeping the extension. */
  private async freeName(path: string): Promise<string> {
    if (!(await this.exists(path))) return path;
    const dir = dirname(path);
    const name = basename(path);
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 1; i < 100; i++) {
      const candidate = join(dir, `${stem} copy${i > 1 ? ` ${i}` : ''}${ext}`);
      if (!(await this.exists(candidate))) return candidate;
    }
    throw new SshError('EXISTS', 'Too many copies');
  }

  private async run(command: string): Promise<void> {
    const r = await ssh.exec(this.connId, command, { timeoutMs: 120000 });
    if (r.code !== 0) {
      const msg = r.stderr.trim() || `exit code ${r.code}`;
      throw new SshError(/permission denied/i.test(msg) ? 'PERMISSION_DENIED' : 'COMMAND_FAILED', msg);
    }
  }
}

export function isDirLike(e: RemoteEntry): boolean {
  return e.type === 'dir' || (e.type === 'link' && e.linkType === 'dir');
}
