/**
 * Native modules have no implementation under Jest's Node environment —
 * importing one throws `TurboModuleRegistry.getEnforcing(...) could not be
 * found`. Each mock below is the smallest surface this app actually calls;
 * widen one when a test needs more, and drop it if you remove the dependency.
 */

// Node already has crypto.getRandomValues; the polyfill's native half does not exist here.
jest.mock('react-native-get-random-values', () => ({}));

jest.mock('react-native-localize', () => ({
  getLocales: () => [
    {
      countryCode: 'GB',
      languageTag: 'en-GB',
      languageCode: 'en',
      isRTL: false,
    },
  ],
}));

// In-memory stand-in for MMKV. Instance-scoped so one test's writes can't
// leak into another through a shared module-level map.
jest.mock('react-native-mmkv', () => ({
  MMKV: class {
    constructor() {
      this.store = new Map();
    }
    getString(key) {
      return this.store.get(key);
    }
    getBoolean(key) {
      return this.store.get(key);
    }
    getNumber(key) {
      return this.store.get(key);
    }
    contains(key) {
      return this.store.has(key);
    }
    set(key, value) {
      this.store.set(key, value);
    }
    delete(key) {
      this.store.delete(key);
    }
    clearAll() {
      this.store.clear();
    }
  },
}));

// `config/env.ts` throws on a missing API_BASE_URL / invalid APP_ENV, so these
// two must be present for any module that transitively imports the config.
jest.mock('react-native-config', () => ({
  __esModule: true,
  default: {
    API_BASE_URL: 'https://api.test.local',
    APP_ENV: 'development',
    SENTRY_DSN: '',
    APP_UPDATE_URL: 'https://updates.test.local/api/software/akshar',
  },
}));

// In-app updater (features/appUpdate). Tests never touch a real filesystem:
// every call resolves to an empty success; tests override what they need.
jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    fs: {
      exists: jest.fn().mockResolvedValue(true),
      unlink: jest.fn().mockResolvedValue(undefined),
      mkdir: jest.fn().mockResolvedValue(undefined),
      mv: jest.fn().mockResolvedValue(true),
      ls: jest.fn().mockResolvedValue([]),
      slice: jest.fn().mockResolvedValue(''),
      readFile: jest.fn().mockResolvedValue(''),
      dirs: { DocumentDir: '/tmp/documents', CacheDir: '/tmp/cache' },
    },
    android: {
      actionViewIntent: jest.fn().mockResolvedValue(true),
    },
    config: jest.fn(() => ({ fetch: jest.fn() })),
  },
}));

jest.mock('react-native-permissions', () => ({
  checkNotifications: jest.fn().mockResolvedValue({ status: 'granted' }),
  requestNotifications: jest.fn().mockResolvedValue({ status: 'granted' }),
  check: jest.fn().mockResolvedValue('granted'),
  request: jest.fn().mockResolvedValue('granted'),
  PERMISSIONS: { ANDROID: {}, IOS: {} },
  RESULTS: { GRANTED: 'granted', DENIED: 'denied', BLOCKED: 'blocked' },
}));

// Socket.IO would open a real connection on import of the realtime singleton.
jest.mock('socket.io-client', () => ({
  io: () => ({
    connected: false,
    on: jest.fn(),
    off: jest.fn(),
    emit: jest.fn(),
    disconnect: jest.fn(),
    removeAllListeners: jest.fn(),
  }),
}));

// SafeAreaProvider renders nothing until the native layout reports insets,
// which never happens under Jest — without this the whole navigation tree
// mounts as `null` and screen tests silently assert against an empty render.
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

// File Management: Google Sign-In and the system file picker are native.
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {
    configure: jest.fn(),
    hasPlayServices: jest.fn().mockResolvedValue(true),
    signIn: jest.fn().mockResolvedValue({ type: 'cancelled', data: null }),
    signInSilently: jest
      .fn()
      .mockResolvedValue({ type: 'noSavedCredentialFound', data: null }),
    signOut: jest.fn().mockResolvedValue(null),
    revokeAccess: jest.fn().mockResolvedValue(null),
    hasPreviousSignIn: jest.fn(() => false),
    getCurrentUser: jest.fn(() => null),
    getTokens: jest
      .fn()
      .mockResolvedValue({ accessToken: 'test-token', idToken: null }),
    clearCachedAccessToken: jest.fn().mockResolvedValue(null),
    addScopes: jest.fn().mockResolvedValue(null),
  },
  isSuccessResponse: response => response?.type === 'success',
  isErrorWithCode: error => Boolean(error && typeof error.code === 'string'),
  statusCodes: {
    SIGN_IN_CANCELLED: 'SIGN_IN_CANCELLED',
    IN_PROGRESS: 'IN_PROGRESS',
    PLAY_SERVICES_NOT_AVAILABLE: 'PLAY_SERVICES_NOT_AVAILABLE',
    SIGN_IN_REQUIRED: 'SIGN_IN_REQUIRED',
  },
}));

jest.mock('@react-native-documents/picker', () => ({
  pick: jest.fn().mockResolvedValue([]),
  types: { allFiles: '*/*', images: 'image/*' },
  keepLocalCopy: jest
    .fn()
    .mockResolvedValue([
      { status: 'success', localUri: 'file:///copy.jpg', sourceUri: '' },
    ]),
  errorCodes: { OPERATION_CANCELED: 'OPERATION_CANCELED' },
  isErrorWithCode: error => Boolean(error && typeof error.code === 'string'),
}));

// Network Inspector's in-app browser. Renders a plain View; the imperative
// methods are spies so screens can be driven without a real WebView.
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  const WebView = React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({
      goBack: jest.fn(),
      goForward: jest.fn(),
      reload: jest.fn(),
      stopLoading: jest.fn(),
      injectJavaScript: jest.fn(),
    }));
    return React.createElement(View, { testID: props.testID });
  });
  return { __esModule: true, default: WebView, WebView };
});

// Remote Access. Crypto keys use Node's own crypto.getRandomValues under Jest.
jest.mock('react-native-get-random-values', () => ({}));

// WebRTC: the video view renders a plain View; the rest is never reached in
// screen tests (sessions are driven through the service with fakes).
jest.mock('react-native-webrtc', () => {
  const React = require('react');
  const { View } = require('react-native');
  class RTCPeerConnection {
    addEventListener() {}
    close() {}
  }
  return {
    RTCView: props => React.createElement(View, { testID: props.testID }),
    RTCPeerConnection,
    RTCIceCandidate: class {
      constructor(init) {
        Object.assign(this, init);
      }
    },
    RTCRtpReceiver: { getCapabilities: () => ({ codecs: [] }) },
    RTCRtpSender: { getCapabilities: () => ({ codecs: [] }) },
    mediaDevices: {
      getDisplayMedia: jest
        .fn()
        .mockRejectedValue(new Error('no capture in tests')),
    },
  };
});

// LAN sockets: never opened in tests (the host service needs the Android module).
jest.mock('react-native-tcp-socket', () => ({
  __esModule: true,
  default: {
    createConnection: jest.fn(() => {
      throw new Error('no sockets in tests');
    }),
    createServer: jest.fn(() => {
      throw new Error('no sockets in tests');
    }),
  },
}));

jest.mock('react-native-udp', () => ({
  __esModule: true,
  default: {
    createSocket: jest.fn(() => ({
      on: jest.fn(),
      bind: jest.fn(),
      setBroadcast: jest.fn(),
      send: jest.fn(),
      close: jest.fn(),
    })),
  },
}));
