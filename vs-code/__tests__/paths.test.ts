import {
  basename,
  dirname,
  extname,
  isInside,
  join,
  normalize,
  relative,
  resolveInside,
  shellQuote,
  validateName,
} from '../src/services/remote/paths';
import { execFileSync } from 'child_process';

describe('shellQuote', () => {
  it('leaves safe words alone', () => {
    expect(shellQuote('src/app.ts')).toBe('src/app.ts');
  });
  it('quotes spaces, quotes and metacharacters', () => {
    expect(shellQuote("it's $(rm -rf /)")).toBe(`'it'\\''s $(rm -rf /)'`);
    expect(shellQuote('')).toBe("''");
  });
  it('round-trips through a real shell', () => {
    const nasty = ["a b", "it's", '$HOME', '`id`', 'x;y|z&', 'new\nline', '-rf', '*', '"q"', '\\'];
    for (const s of nasty) {
      const out = execFileSync('/bin/sh', ['-c', `printf %s ${shellQuote(s)}`]).toString();
      expect(out).toBe(s);
    }
  });
  it('rejects NUL', () => {
    expect(() => shellQuote('a\0b')).toThrow();
  });
});

describe('paths', () => {
  it('normalizes', () => {
    expect(normalize('/a//b/./c/../d/')).toBe('/a/b/d');
    expect(normalize('/../..')).toBe('/');
    expect(join('/home/u', 'p', '../q')).toBe('/home/u/q');
  });
  it('dirname / basename / extname', () => {
    expect(dirname('/a/b/c.ts')).toBe('/a/b');
    expect(dirname('/a')).toBe('/');
    expect(basename('/a/b/c.ts')).toBe('c.ts');
    expect(extname('/a/b/C.TSX')).toBe('tsx');
    expect(extname('/a/.env')).toBe('');
  });
  it('isInside blocks traversal and prefix tricks', () => {
    expect(isInside('/home/u/p', '/home/u/p')).toBe(true);
    expect(isInside('/home/u/p', '/home/u/p/src/x')).toBe(true);
    expect(isInside('/home/u/p', '/home/u/p/../q')).toBe(false);
    expect(isInside('/home/u/p', '/home/u/project2')).toBe(false);
    expect(isInside('/home/u/p', 'relative')).toBe(false);
  });
  it('relative', () => {
    expect(relative('/r', '/r/a/b')).toBe('a/b');
    expect(relative('/r', '/r')).toBe('');
    expect(relative('/', '/etc')).toBe('etc');
  });
  it('resolveInside', () => {
    expect(resolveInside('/r', '/r/src', 'a/b.ts')).toBe('/r/src/a/b.ts');
    expect(() => resolveInside('/r', '/r/src', '../../etc/passwd')).toThrow();
    expect(() => resolveInside('/r', '/r', '/etc/passwd')).toThrow();
  });
  it('validateName', () => {
    expect(validateName('ok.ts')).toBeNull();
    expect(validateName('..')).not.toBeNull();
    expect(validateName('a/b')).not.toBeNull();
    expect(validateName(' ')).not.toBeNull();
    expect(validateName('a\nb')).not.toBeNull();
  });
});
