import { execFileSync } from 'child_process';
import { applyMods, arrowKey, pasteInput, promptInput } from '../src/features/terminal/keys';
import { termOutput } from '../src/features/terminal/output';

jest.mock('../src/specs/NativeSsh', () => null);

import { buildCommand } from '../src/features/terminal/service';

describe('key sequences', () => {
  it('ctrl and alt', () => {
    expect(applyMods('c', { ctrl: true, alt: false })).toBe('\x03');
    expect(applyMods('x', { ctrl: false, alt: true })).toBe('\x1bx');
    expect(arrowKey('up', { ctrl: false, alt: false })).toBe('\x1b[A');
    expect(arrowKey('left', { ctrl: true, alt: false })).toBe('\x1b[1;5D');
  });
  it('bracketed paste', () => {
    expect(promptInput('a\nb', true)).toEqual({ body: '\x1b[200~a\nb\x1b[201~', enter: true });
    expect(promptInput('a\nb', false)).toEqual({ body: 'a\rb\r', enter: false });
    expect(pasteInput('x\ny', false)).toBe('x\ry');
  });
});

describe('output buffer', () => {
  it('caps and notifies', () => {
    const seen: string[] = [];
    const off = termOutput.subscribe('s', c => seen.push(c));
    termOutput.append('s', 'hello\n');
    expect(termOutput.get('s')).toBe('hello\n');
    termOutput.append('s', `${'x'.repeat(399_990)}\nend`);
    expect(termOutput.get('s').length).toBeLessThanOrEqual(400_000);
    expect(termOutput.get('s').endsWith('end')).toBe(true);
    off();
    expect(seen).toHaveLength(2);
  });
});

describe('buildCommand', () => {
  it('is valid sh syntax with hostile folder names', () => {
    const cwd = "/tmp/it's $(id) `x`";
    for (const tmux of [undefined, 'mc-t1']) {
      for (const kind of ['shell', 'claude'] as const) {
        const cmd = buildCommand({ kind, cwd, tmux }, '');
        // -n: parse only, never execute.
        execFileSync('/bin/sh', ['-n', '-c', cmd]);
        expect(cmd).toContain("'/tmp/it'\\''s $(id) `x`'");
      }
    }
  });
  it('passes the inner command to tmux as one argument', () => {
    const cmd = buildCommand({ kind: 'claude', cwd: '/srv/app', tmux: 'mc-1' }, '');
    expect(cmd).toContain(`'"\${SHELL:-/bin/sh}" -lic claude'`);
    expect(cmd).toContain('\\; set-option -q status off');
  });
});
