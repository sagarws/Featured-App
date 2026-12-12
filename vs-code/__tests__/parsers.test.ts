import { execFileSync } from 'child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { isChanged, isStaged, parseBranches, parseLog, parseStatusV2 } from '../src/services/remote/git';
import { buildFindCommand, buildSearchCommand, parseMatches, replaceInText } from '../src/services/remote/search';

const sh = (cmd: string, cwd?: string) => execFileSync('/bin/sh', ['-c', cmd], { cwd }).toString();

describe('git porcelain v2 against a real repository', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mc-git-'));
  beforeAll(() => {
    sh('git init -q -b main . && git config user.email t@t && git config user.name t', dir);
    writeFileSync(join(dir, 'a.txt'), 'one\n');
    writeFileSync(join(dir, 'b file.txt'), 'b\n');
    sh('git add . && git commit -qm init', dir);
    writeFileSync(join(dir, 'a.txt'), 'two\n');
    sh('git mv "b file.txt" "c file.txt"', dir);
    writeFileSync(join(dir, 'new.ts'), 'x');
  });

  it('parses branch, staged rename, modified and untracked', () => {
    const out = sh('git status --porcelain=v2 --branch -z --untracked-files=all', dir);
    const s = parseStatusV2(out);
    expect(s.branch).toBe('main');
    const byPath = Object.fromEntries(s.files.map(f => [f.path, f]));
    expect(byPath['a.txt']).toMatchObject({ index: '.', worktree: 'M' });
    expect(isChanged(byPath['a.txt'])).toBe(true);
    expect(byPath['c file.txt']).toMatchObject({ index: 'R', origPath: 'b file.txt' });
    expect(isStaged(byPath['c file.txt'])).toBe(true);
    expect(byPath['new.ts']).toMatchObject({ untracked: true });
  });

  it('parses log and branches', () => {
    const log = parseLog(sh('git log -n 5 --pretty=format:%H%x1f%h%x1f%an%x1f%ar%x1f%s%x1e', dir));
    expect(log).toHaveLength(1);
    expect(log[0].subject).toBe('init');
    const branches = parseBranches(
      sh(`git for-each-ref --format='%(refname)\t%(HEAD)\t%(upstream:short)' refs/heads refs/remotes`, dir),
    );
    expect(branches).toEqual([{ name: 'main', current: true, remote: false, upstream: '' }]);
  });
});

describe('search', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mc-search-'));
  beforeAll(() => {
    mkdirSync(join(dir, 'src'));
    mkdirSync(join(dir, 'node_modules'));
    writeFileSync(join(dir, 'src', 'app.ts'), 'const Foo = 1;\nfoo();\nfood\n');
    writeFileSync(join(dir, 'node_modules', 'x.js'), 'foo\n');
    writeFileSync(join(dir, "it's.md"), 'Foo bar\n');
  });

  const opts = { query: 'foo', caseSensitive: false, wholeWord: true, regex: false, excludes: ['node_modules'], maxResults: 100 };

  it('grep command finds whole-word matches and honours excludes', () => {
    const out = sh(buildSearchCommand(dir, opts, false));
    const res = parseMatches(out);
    const paths = res.map(r => r.path).sort();
    expect(paths).toEqual(["it's.md", 'src/app.ts']);
    const app = res.find(r => r.path === 'src/app.ts')!;
    expect(app.matches.map(m => m.line)).toEqual([1, 2]);
  });

  it('find command lists files by name', () => {
    const out = sh(buildFindCommand(dir, 'app', ['node_modules'], 10));
    expect(out.trim()).toBe('./src/app.ts');
  });

  it('replaceInText mirrors search semantics', () => {
    expect(replaceInText('Foo foo food', opts, 'bar')).toEqual({ text: 'bar bar food', count: 2 });
    expect(
      replaceInText('a1 b2', { query: '([a-z])(\\d)', caseSensitive: true, wholeWord: false, regex: true }, '$2$1'),
    ).toEqual({ text: '1a 2b', count: 2 });
  });
});
