import React from 'react';
import { Text } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import i18n from '@/i18n';
import { terminalStorage, StorageKeys } from '@/store/mmkv';
import {
  remoteTerminalStore,
  getIdentity,
} from '../store/remoteTerminal.store';
import RemoteTerminalScreen from '../screens/RemoteTerminalScreen';
import TerminalPairScreen from '../screens/TerminalPairScreen';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
    goBack: jest.fn(),
    dispatch: jest.fn(),
    canGoBack: () => true,
  }),
  useRoute: () => ({ params: undefined }),
  useFocusEffect: (fn: () => void) => {
    const { useEffect } = jest.requireActual('react');
    useEffect(fn, [fn]);
  },
  StackActions: { replace: jest.fn() },
}));
jest.mock('@/services/remoteTerminal/relay', () => ({
  ...jest.requireActual('@/services/remoteTerminal/relay'),
  relayLookup: jest.fn().mockResolvedValue(true),
}));
jest.mock('@/features/utility', () => ({
  ensureCamera: jest.fn(),
  openAppSettings: jest.fn(),
  utilityNative: { scanBarcode: jest.fn() },
  UtilityError: class extends Error {},
}));

type Renderer = ReactTestRenderer.ReactTestRenderer;
const mounted: Renderer[] = [];
async function render(node: React.ReactElement) {
  let r: Renderer | undefined;
  await ReactTestRenderer.act(async () => {
    r = ReactTestRenderer.create(node);
  });
  mounted.push(r!);
  return r!;
}
const texts = (r: Renderer) =>
  r.root.findAllByType(Text).map(n => [n.props.children].flat().join(''));
const byId = (r: Renderer, id: string) =>
  r.root.findAll(n => n.props.testID === id && typeof n.type !== 'string')[0];

afterEach(() => {
  mounted.splice(0).forEach(r => ReactTestRenderer.act(() => r.unmount()));
  remoteTerminalStore
    .computers()
    .forEach(c => remoteTerminalStore.removeComputer(c.id));
  mockNavigate.mockReset();
});

describe('RemoteTerminalScreen', () => {
  it('explains how to start when nothing is paired, without any sign-in', async () => {
    const r = await render(<RemoteTerminalScreen />);
    const all = texts(r).join('\n');
    expect(all).toContain(i18n.t('remoteTerminal.noComputers'));
    expect(all).toContain(getIdentity().id);
    expect(all).not.toMatch(/sign in|log in|google/i);
  });

  it('lists paired computers with their online state and opens one', async () => {
    remoteTerminalStore.saveComputer({
      id: '01234567',
      name: 'Studio Mac',
      fingerprint: '0011 2233 4455 6677 8899 AABB CCDD EEFF',
      relay: '89.116.32.17:47900',
    });
    const r = await render(<RemoteTerminalScreen />);
    expect(texts(r)).toContain('Studio Mac');
    expect(texts(r)).toContain(i18n.t('remoteTerminal.online'));
    await ReactTestRenderer.act(async () =>
      byId(r, 'computer-01234567').props.onPress(),
    );
    expect(mockNavigate).toHaveBeenCalledWith('TerminalSessions', {
      computerId: '01234567',
    });
  });

  it('keeps the phone key in its own storage, reused on the next start', () => {
    const id = getIdentity();
    expect(
      terminalStorage.getString(StorageKeys.TerminalIdentity),
    ).toBeTruthy();
    expect(getIdentity()).toBe(id);
  });
});

describe('TerminalPairScreen', () => {
  it('checks the typed ID and code before connecting', async () => {
    const r = await render(<TerminalPairScreen />);
    await ReactTestRenderer.act(async () =>
      byId(r, 'pair-id').props.onChangeText('123'),
    );
    await ReactTestRenderer.act(async () =>
      byId(r, 'pair-submit').props.onPress(),
    );
    expect(texts(r)).toContain(i18n.t('remoteTerminal.pair.badId'));

    await ReactTestRenderer.act(async () =>
      byId(r, 'pair-id').props.onChangeText('01234567'),
    );
    await ReactTestRenderer.act(async () =>
      byId(r, 'pair-code').props.onChangeText('abc'),
    );
    await ReactTestRenderer.act(async () =>
      byId(r, 'pair-submit').props.onPress(),
    );
    expect(texts(r)).toContain(i18n.t('remoteTerminal.pair.badCode'));
  });
});
