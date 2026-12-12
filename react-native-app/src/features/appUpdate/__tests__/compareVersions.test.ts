import { compareVersions, isNewerVersion } from '../utils/compareVersions';

describe('compareVersions', () => {
  it('orders by each numeric part, not as text', () => {
    expect(compareVersions('2.0.10', '2.0.9')).toBeGreaterThan(0);
    expect(compareVersions('2.1.0', '2.0.99')).toBeGreaterThan(0);
    expect(compareVersions('1.9.9', '2.0.0')).toBeLessThan(0);
  });

  it('treats missing parts as zero', () => {
    expect(compareVersions('2.1', '2.1.0')).toBe(0);
    expect(compareVersions(' 2.0.3 ', '2.0.3')).toBe(0);
  });

  it('puts a pre-release before its release', () => {
    expect(compareVersions('3.0.0-beta.1', '3.0.0')).toBeLessThan(0);
    expect(compareVersions('3.0.0', '3.0.0-beta.1')).toBeGreaterThan(0);
    expect(compareVersions('3.0.0-beta.2', '3.0.0-beta.1')).toBeGreaterThan(0);
  });
});

describe('isNewerVersion', () => {
  it('is true only for a strictly newer version', () => {
    expect(isNewerVersion('2.0.4', '2.0.3')).toBe(true);
    expect(isNewerVersion('2.0.3', '2.0.3')).toBe(false);
    expect(isNewerVersion('2.0.2', '2.0.3')).toBe(false);
  });

  it('never calls an unreadable version newer', () => {
    // A typo on the server must not start a download.
    expect(isNewerVersion('', '2.0.3')).toBe(false);
    expect(isNewerVersion('v9.0.0', '2.0.3')).toBe(false);
    expect(isNewerVersion('latest', '2.0.3')).toBe(false);
    expect(isNewerVersion('9..0', '2.0.3')).toBe(false);
  });
});
