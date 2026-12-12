module.exports = {
  root: true,
  extends: '@react-native',
  rules: {
    // `void somePromise()` is the explicit marker for a deliberately
    // unawaited call — the form @typescript-eslint/no-floating-promises
    // itself recommends. Only the statement position is allowed; `void` in an
    // expression is still flagged.
    'no-void': ['warn', { allowAsStatement: true }],
  },
  settings: {
    'import/resolver': {
      'babel-module': {},
    },
  },
  overrides: [
    {
      // Build-time helpers run under Node, not the RN runtime, so they need
      // the Node globals (Buffer, process, __dirname) the RN config omits.
      files: ['scripts/**/*.js'],
      env: { node: true },
    },
    {
      // Jest globals aren't in scope for the RN eslint config outside of
      // files it recognises as tests; the setup file uses them at module top
      // level to register native-module mocks.
      files: ['jest.setup.js', 'jest.config.js'],
      env: { node: true, jest: true },
    },
    {
      // The Chrome extension is plain browser JS (service worker, offscreen
      // document, AudioWorklet), not React Native.
      files: ['public/crome-extension/**/*.js', 'public/crome-extension/**/*.mjs'],
      env: { browser: true, webextensions: true, es2022: true, worker: true },
      parserOptions: { sourceType: 'module', ecmaVersion: 2022 },
      globals: { sampleRate: 'readonly', AudioWorkletProcessor: 'readonly', registerProcessor: 'readonly' },
      // Byte-level crypto framing and PCM conversion need bitwise operators.
      rules: { 'no-bitwise': 'off' },
    },
    {
      // Remote Terminal's wire encoding and crypto glue: byte-level work.
      files: ['src/services/remoteTerminal/bytes.ts', 'src/services/remoteTerminal/crypto.ts'],
      rules: { 'no-bitwise': 'off' },
    },
    {
      files: ['public/crome-extension/test/**/*.mjs', 'public/crome-extension/scripts/**/*.mjs'],
      env: { node: true },
    },
  ],
  ignorePatterns: [
    'node_modules/',
    'ios/Pods/',
    'android/build/',
    'android/app/build/',
    'public/crome-extension-dist/',
    // xterm.js inlined by scripts/build-terminal-html.mjs.
    'src/features/remoteTerminal/components/terminalHtml.generated.ts',
    // Live camera server: its own package (server/live-camera).
    'server/',
  ],
};
