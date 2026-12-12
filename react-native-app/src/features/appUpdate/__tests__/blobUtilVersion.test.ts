/**
 * react-native-blob-util 0.24.10 broke every file download larger than 8 KB on
 * Android: its progress source wrote each chunk to disk but never into the
 * Okio buffer, so the new byteStream() drain hit a false end of stream after
 * the first segment and reported "Download interrupted." Every in-app update
 * failed within a second, on any network. Fixed upstream in 0.24.11.
 *
 * Native code can't run under Jest, so this pins the version instead.
 */
// Plain require: the package's own manifest, not part of the app bundle.
const { version } = require('react-native-blob-util/package.json') as {
  version: string;
};

describe('react-native-blob-util', () => {
  it('is not the release that truncated file downloads', () => {
    expect(version).not.toBe('0.24.10');
  });
});
