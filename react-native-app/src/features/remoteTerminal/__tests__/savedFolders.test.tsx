import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import '@/i18n';
import { SavedFolders } from '../components/SavedFolders';
import { TERMINAL_HTML } from '../components/terminalHtml.generated';
import {
  MAX_FOLDERS,
  clampFont,
  folderName,
  remoteTerminalStore,
} from '../store/remoteTerminal.store';

const PC = '01234567';

afterEach(() => {
  remoteTerminalStore
    .folders(PC)
    .forEach(f => remoteTerminalStore.removeFolder(PC, f.path));
});

describe('saved folders', () => {
  it('names a folder after its last part by default', () => {
    expect(folderName('/Users/me/Projects/my-app')).toBe('my-app');
    expect(folderName('~/work/api/')).toBe('api');
    expect(folderName('~')).toBe('~');
    expect(folderName('/')).toBe('/');
    expect(folderName('C:\\code\\site')).toBe('site');
  });

  it('keeps the most recent first, once each, and keeps a custom name', () => {
    remoteTerminalStore.recordFolder(PC, '/a/one');
    remoteTerminalStore.recordFolder(PC, '/a/two');
    remoteTerminalStore.renameFolder(PC, '/a/one', 'Main app');
    remoteTerminalStore.recordFolder(PC, '/a/one');
    expect(remoteTerminalStore.folders(PC).map(f => [f.name, f.path])).toEqual([
      ['Main app', '/a/one'],
      ['two', '/a/two'],
    ]);
    remoteTerminalStore.renameFolder(PC, '/a/two', '   ');
    expect(remoteTerminalStore.folders(PC)[1].name).toBe('two');
    remoteTerminalStore.recordFolder(PC, '   ');
    expect(remoteTerminalStore.folders(PC)).toHaveLength(2);
  });

  it('keeps at most a fixed number of folders', () => {
    for (let i = 0; i < MAX_FOLDERS + 5; i++)
      remoteTerminalStore.recordFolder(PC, `/p/${i}`);
    const list = remoteTerminalStore.folders(PC);
    expect(list).toHaveLength(MAX_FOLDERS);
    expect(list[0].path).toBe(`/p/${MAX_FOLDERS + 4}`);
  });

  it('forgets a computer’s folders with the computer', () => {
    remoteTerminalStore.saveComputer({
      id: PC,
      name: 'Mac',
      fingerprint: 'x',
      relay: '89.116.32.17:47900',
    });
    remoteTerminalStore.recordFolder(PC, '/a');
    remoteTerminalStore.removeComputer(PC);
    expect(remoteTerminalStore.folders(PC)).toEqual([]);
  });

  it('starts, renames and removes from the list', async () => {
    remoteTerminalStore.recordFolder(PC, '/Users/me/site');
    const onStart = jest.fn();
    const onRename = jest.fn();
    const onRemove = jest.fn();
    let r: ReactTestRenderer.ReactTestRenderer | undefined;
    await ReactTestRenderer.act(async () => {
      r = ReactTestRenderer.create(
        <SavedFolders
          folders={remoteTerminalStore.folders(PC)}
          disabled={false}
          claudeAvailable
          onStart={onStart}
          onRename={onRename}
          onRemove={onRemove}
        />,
      );
    });
    const byId = (id: string) =>
      r!.root.findAll(
        n => n.props.testID === id && typeof n.props.onPress === 'function',
      )[0];
    await ReactTestRenderer.act(async () =>
      byId('folder-shell-0').props.onPress(),
    );
    await ReactTestRenderer.act(async () =>
      byId('folder-claude-0').props.onPress(),
    );
    expect(onStart.mock.calls).toEqual([
      ['/Users/me/site', 'shell'],
      ['/Users/me/site', 'claude'],
    ]);
    await ReactTestRenderer.act(async () =>
      byId('folder-rename-0').props.onPress(),
    );
    const input = r!.root.find(n => n.props.testID === 'folder-name-0');
    await ReactTestRenderer.act(async () =>
      input.props.onChangeText('Website'),
    );
    await ReactTestRenderer.act(async () => input.props.onSubmitEditing());
    expect(onRename).toHaveBeenCalledWith('/Users/me/site', 'Website');
    await ReactTestRenderer.act(async () =>
      byId('folder-remove-0').props.onPress(),
    );
    expect(onRemove).toHaveBeenCalledWith('/Users/me/site');
    ReactTestRenderer.act(() => r!.unmount());
  });
});

describe('terminal page', () => {
  it('clamps the text size', () => {
    expect(clampFont(4)).toBe(8);
    expect(clampFont(40)).toBe(28);
    expect(clampFont(14.6)).toBe(15);
  });

  it('has valid scripts with touch scrolling and pinch zoom', () => {
    const scripts = [
      ...TERMINAL_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g),
    ];
    const page = scripts[scripts.length - 1][1];
    // eslint-disable-next-line no-new-func -- syntax check only; not run
    expect(() => new Function(page)).not.toThrow();
    expect(page).toContain("type: 'zoom'");
    expect(page).toContain('scrollLines');
    // Escapes survive the template string the page is built from.
    expect(page).toContain('/\\s/.test(ch)');
    expect(page).toContain("type: 'selection'");
    expect(TERMINAL_HTML).toContain("default-src 'none'");
  });
});
