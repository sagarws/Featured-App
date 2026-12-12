/* Native modules are absent under Jest: mock each one the app uses. */
jest.mock('react-native-mmkv', () => ({
  MMKV: class {
    store = new Map();
    getString = k => this.store.get(k);
    set = (k, v) => this.store.set(k, v);
    delete = k => this.store.delete(k);
    contains = k => this.store.has(k);
  },
}));
jest.mock('@react-native-clipboard/clipboard', () => require('@react-native-clipboard/clipboard/jest/clipboard-mock.js'));
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  const WebView = React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({ injectJavaScript: jest.fn(), reload: jest.fn() }));
    return React.createElement(View, props);
  });
  return { __esModule: true, default: WebView, WebView };
});
