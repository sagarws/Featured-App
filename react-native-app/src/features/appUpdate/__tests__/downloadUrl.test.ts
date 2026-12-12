import { toDirectDownloadUrl } from '../utils/downloadUrl';

const DIRECT = (id: string) =>
  `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;

describe('toDirectDownloadUrl', () => {
  it('turns a Drive share link into a direct download', () => {
    expect(
      toDirectDownloadUrl(
        'https://drive.google.com/file/d/1RxM19RuZJcOAyfT3hbg1MEjVch_mrt5c/view?usp=drivesdk',
      ),
    ).toBe(DIRECT('1RxM19RuZJcOAyfT3hbg1MEjVch_mrt5c'));
  });

  it('reads the id from an open?id= Drive link', () => {
    expect(
      toDirectDownloadUrl('https://drive.google.com/open?id=abc_DEF-1'),
    ).toBe(DIRECT('abc_DEF-1'));
  });

  it('passes any other https link through, trimmed', () => {
    expect(toDirectDownloadUrl('  https://cdn.test/akshar-2.0.4.apk ')).toBe(
      'https://cdn.test/akshar-2.0.4.apk',
    );
  });

  it('refuses http, blank and look-alike hosts are not rewritten', () => {
    expect(toDirectDownloadUrl('http://cdn.test/a.apk')).toBe('');
    expect(toDirectDownloadUrl('')).toBe('');
    // Only drive.google.com itself is rewritten.
    expect(
      toDirectDownloadUrl('https://evil.test/drive.google.com/file/d/x/view'),
    ).toBe('https://evil.test/drive.google.com/file/d/x/view');
  });
});
