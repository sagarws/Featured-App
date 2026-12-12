import React from 'react';
import { Alert } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import '@/i18n';
import type { SessionInfo } from '@/services/remoteTerminal';
import { remoteTerminalStore } from '../store/remoteTerminal.store';
import TerminalSessionScreen from '../screens/TerminalSessionScreen';
import TerminalSessionsScreen from '../screens/TerminalSessionsScreen';

const PC = '01234567';
const mockNavigate = jest.fn();
const mockDispatch = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
    dispatch: mockDispatch,
    goBack: jest.fn(),
    canGoBack: () => true,
  }),
  useRoute: () => ({ params: mockParams }),
  StackActions: {
    push: (name: string, params: unknown) => ({ type: 'PUSH', name, params }),
  },
}));

const session = (over: Partial<SessionInfo>): SessionInfo =>
  ({
    id: 's1',
    name: 'zsh',
    kind: 'shell',
    status: 'running',
    cwd: '/Users/me/site',
    cols: 80,
    rows: 24,
    createdAt: 0,
    ...over,
  } as SessionInfo);

const mockConn = {
  createSession: jest.fn(),
  openTerminal: jest.fn(),
  request: jest.fn().mockResolvedValue(undefined),
  nudge: jest.fn(),
  disableRemoteAccess: jest.fn(),
  uploadImage: jest.fn(),
};
const mockMedia = {
  imagesSupported: () => true,
  copyText: jest.fn().mockResolvedValue(true),
  pickImage: jest.fn(),
  clipboardImage: jest.fn(),
};
jest.mock('../services/media', () => ({
  ...jest.requireActual('../services/media'),
  imagesSupported: () => mockMedia.imagesSupported(),
  copyText: (t: string) => mockMedia.copyText(t),
  pickImage: () => mockMedia.pickImage(),
  clipboardImage: () => mockMedia.clipboardImage(),
}));
let mockSessions: SessionInfo[] = [];
jest.mock('../hooks/useRemoteTerminal', () => ({
  ...jest.requireActual('../hooks/useRemoteTerminal'),
  useConnection: () => ({
    conn: mockConn,
    snapshot: {
      state: 'online',
      error: null,
      server: { claudeAvailable: true, defaultCwd: '~' },
      sessions: mockSessions,
    },
  }),
}));

type Renderer = ReactTestRenderer.ReactTestRenderer;
let r: Renderer | undefined;
async function render(node: React.ReactElement) {
  await ReactTestRenderer.act(async () => {
    r = ReactTestRenderer.create(node);
  });
  return r!;
}
const press = async (id: string) => {
  const n = r!.root.findAll(
    x => x.props.testID === id && typeof x.props.onPress === 'function',
  )[0];
  if (!n) throw new Error(`no ${id}`);
  await ReactTestRenderer.act(async () => n.props.onPress());
};
const webviews = () =>
  r!.root.findAll(
    n => n.props.testID === 'terminal-webview' && !!n.props.onMessage,
  );
const message = async (index: number, m: unknown) =>
  ReactTestRenderer.act(async () =>
    webviews()[index].props.onMessage({
      nativeEvent: { data: JSON.stringify(m) },
    }),
  );

beforeEach(() => {
  remoteTerminalStore.saveComputer({
    id: PC,
    name: 'Mac',
    fingerprint: 'x',
    relay: '89.116.32.17:47900',
  });
  mockConn.openTerminal.mockImplementation(() => ({
    input: jest.fn(() => true),
    resize: jest.fn(),
    close: jest.fn(),
  }));
  mockSessions = [session({})];
});
afterEach(() => {
  if (r) ReactTestRenderer.act(() => r!.unmount());
  r = undefined;
  remoteTerminalStore.removeComputer(PC);
  jest.clearAllMocks();
});

describe('TerminalSessionsScreen cards', () => {
  it('opens a terminal, or a new one in the same folder, from its card', async () => {
    mockParams = { computerId: PC };
    mockConn.createSession.mockResolvedValue(session({ id: 's2' }));
    await render(<TerminalSessionsScreen />);
    await press('session-open-s1');
    expect(mockNavigate).toHaveBeenCalledWith('TerminalSession', {
      computerId: PC,
      sessionId: 's1',
    });
    await press('session-new-here-s1');
    expect(mockConn.createSession).toHaveBeenCalledWith({
      kind: 'shell',
      cwd: '/Users/me/site',
    });
    expect(remoteTerminalStore.folders(PC)[0].path).toBe('/Users/me/site');
    expect(mockNavigate).toHaveBeenLastCalledWith('TerminalSession', {
      computerId: PC,
      sessionId: 's2',
    });
  });
});

describe('TerminalSessionScreen', () => {
  beforeEach(() => {
    mockParams = { computerId: PC, sessionId: 's1' };
  });

  it('splits into a second terminal in the same folder, and closes it', async () => {
    mockConn.createSession.mockResolvedValue(session({ id: 's2' }));
    await render(<TerminalSessionScreen />);
    expect(webviews()).toHaveLength(1);
    await press('terminal-split');
    expect(mockConn.createSession).toHaveBeenCalledWith({
      kind: 'shell',
      cwd: '/Users/me/site',
    });
    mockSessions = [session({}), session({ id: 's2', name: 'zsh 2' })];
    expect(webviews()).toHaveLength(2);
    await message(1, { type: 'ready' });
    expect(mockConn.openTerminal).toHaveBeenCalledWith(
      's2',
      expect.anything(),
      null,
    );
    await press('terminal-pane-1-close');
    expect(webviews()).toHaveLength(1);
  });

  it('sends keys to the selected pane', async () => {
    const inputs: jest.Mock[] = [];
    mockConn.openTerminal.mockImplementation(() => {
      const input = jest.fn(() => true);
      inputs.push(input);
      return { input, resize: jest.fn(), close: jest.fn() };
    });
    mockConn.createSession.mockResolvedValue(session({ id: 's2' }));
    await render(<TerminalSessionScreen />);
    await message(0, { type: 'ready' });
    await press('terminal-split');
    await message(1, { type: 'ready' });
    const keyTab = () =>
      r!.root.findAll(
        n =>
          n.props.accessibilityLabel === 'Tab' &&
          typeof n.props.onPress === 'function',
      )[0];
    await ReactTestRenderer.act(async () => keyTab().props.onPress());
    expect(inputs[1]).toHaveBeenCalledWith('\t');
    await message(0, { type: 'touch' });
    await ReactTestRenderer.act(async () => keyTab().props.onPress());
    expect(inputs[0]).toHaveBeenCalledWith('\t');
  });

  it('opens a new terminal in the same folder on its own screen', async () => {
    mockConn.createSession.mockResolvedValue(session({ id: 's3' }));
    await render(<TerminalSessionScreen />);
    await press('terminal-new-here');
    expect(mockDispatch).toHaveBeenCalledWith({
      type: 'PUSH',
      name: 'TerminalSession',
      params: { computerId: PC, sessionId: 's3' },
    });
  });

  it('copies or reuses selected terminal text', async () => {
    await render(<TerminalSessionScreen />);
    await message(0, { type: 'ready' });
    await message(0, { type: 'selection', text: 'npm run build' });
    expect(
      r!.root.findAll(n => n.props.testID === 'terminal-pane-0-selection')
        .length,
    ).toBeGreaterThan(0);
    await press('terminal-pane-0-copy');
    expect(mockMedia.copyText).toHaveBeenCalledWith('npm run build');
    await press('terminal-pane-0-input');
    const input = r!.root.find(
      n => n.props.testID === 'terminal-input' && n.props.onChangeText,
    );
    expect(input.props.value).toBe('npm run build');
    expect(
      r!.root.findAll(n => n.props.testID === 'terminal-pane-0-selection'),
    ).toHaveLength(0);
  });

  it('sends a chosen image to the computer and puts its path in the input', async () => {
    mockConn.uploadImage.mockResolvedValue('/tmp/up/phone-1.png');
    mockMedia.pickImage.mockResolvedValue({
      bytes: new Uint8Array([1, 2, 3]),
      mime: 'image/png',
    });
    const alert = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_t, _m, buttons) => {
        buttons?.find(b => b.text === 'Choose photo')?.onPress?.();
      });
    await render(<TerminalSessionScreen />);
    await press('terminal-image');
    await ReactTestRenderer.act(async () => undefined);
    expect(mockConn.uploadImage).toHaveBeenCalledWith(
      new Uint8Array([1, 2, 3]),
      'image/png',
    );
    const input = r!.root.find(
      n => n.props.testID === 'terminal-input' && n.props.onChangeText,
    );
    expect(input.props.value).toBe('/tmp/up/phone-1.png ');
    alert.mockRestore();
  });

  it('says so when the clipboard has no image', async () => {
    mockMedia.clipboardImage.mockResolvedValue(null);
    const alert = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_t, _m, buttons) => {
        buttons?.find(b => b.text === 'Paste image')?.onPress?.();
      });
    await render(<TerminalSessionScreen />);
    await press('terminal-image');
    await ReactTestRenderer.act(async () => undefined);
    expect(mockConn.uploadImage).not.toHaveBeenCalled();
    expect(JSON.stringify(r!.toJSON())).toContain('no image on the clipboard');
    alert.mockRestore();
  });
});
