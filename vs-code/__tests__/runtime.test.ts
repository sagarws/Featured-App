import { PACKAGE_NAME, parseInstalled, rankSearch, splitPackage } from '../src/services/runtime';
import { repoName, validateRepoUrl } from '../src/features/projects/screens/CloneScreen';

jest.mock('../src/specs/NativeLocalDev', () => ({ __esModule: true, default: null }));

describe('runtime packages', () => {
  it('splits apk name-version strings', () => {
    expect(splitPackage('nodejs-26.15.0-r1')).toEqual({ name: 'nodejs', version: '26.15.0-r1' });
    expect(splitPackage('py3-pip-26.2.1-r1')).toEqual({ name: 'py3-pip', version: '26.2.1-r1' });
    expect(splitPackage('libstdc++-15.2.0-r3')).toEqual({ name: 'libstdc++', version: '15.2.0-r3' });
    expect(splitPackage('python3-pycache-pyc0-3.14.11-r0')).toEqual({ name: 'python3-pycache-pyc0', version: '3.14.11-r0' });
  });
  it('parses apk-tools 3 installed list with descriptions', () => {
    const out = [
      'git-2.56.1-r0 aarch64 {git} (GPL-2.0-only) [installed]',
      'nodejs-26.15.0-r1 aarch64 {nodejs} (MIT) [installed]',
      'libcurl-8.17.0-r0 aarch64 {curl} (curl) [installed]',
      '@@INFO@@',
      'git-2.56.1-r0 description:',
      'Distributed version control system',
      '',
      'nodejs-26.15.0-r1 description:',
      'JavaScript runtime built on V8 engine - LTS version',
      '',
      'nodejs-current-26.15.0-r0 description:',
      'JavaScript runtime - current',
      '',
    ].join('\n');
    expect(parseInstalled(['nodejs', 'git', 'missing'], out)).toEqual([
      { name: 'git', version: '2.56.1-r0', description: 'Distributed version control system' },
      { name: 'nodejs', version: '26.15.0-r1', description: 'JavaScript runtime built on V8 engine - LTS version' },
    ]);
  });
  it('ranks search results by name relevance', () => {
    const pk = (name: string) => ({ name, version: '1-r0', description: '' });
    const out = rankSearch('tree', [pk('abseil-cpp-dev'), pk('tree-doc'), pk('ostree'), pk('tree'), pk('treesheets')]);
    expect(out.map(p => p.name)).toEqual(['tree', 'tree-doc', 'treesheets', 'ostree', 'abseil-cpp-dev']);
  });
  it('accepts only apk package names (no shell syntax)', () => {
    for (const ok of ['git', 'nodejs', 'py3-pip', 'libstdc++', 'openjdk21-jdk', 'build-base']) expect(PACKAGE_NAME.test(ok)).toBe(true);
    for (const bad of ['', 'git;rm -rf /', '$(id)', 'a b', '-f', 'Git', '../x']) expect(PACKAGE_NAME.test(bad)).toBe(false);
  });
});

describe('clone url', () => {
  it('derives the folder name', () => {
    expect(repoName('https://github.com/owner/my-app.git')).toBe('my-app');
    expect(repoName('https://github.com/owner/my-app/')).toBe('my-app');
    expect(repoName('git@github.com:owner/repo.git')).toBe('repo');
  });
  it('allows https on the phone and ssh urls only on servers', () => {
    expect(validateRepoUrl('https://github.com/a/b.git', true)).toBeNull();
    expect(validateRepoUrl('git@github.com:a/b.git', true)).not.toBeNull();
    expect(validateRepoUrl('git@github.com:a/b.git', false)).toBeNull();
    expect(validateRepoUrl('not a url', false)).not.toBeNull();
  });
});
