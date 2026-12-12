import { basename, extname } from '../../services/remote/paths';
import type { IconName } from '../../shared/components/Icon';

const BY_EXT: Record<string, string> = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx',
  json: 'json', jsonc: 'json', json5: 'json', html: 'html', htm: 'html', vue: 'html', svelte: 'html',
  css: 'css', scss: 'scss', sass: 'sass', less: 'css', py: 'py', pyw: 'py', java: 'java', kt: 'kt', kts: 'kt',
  php: 'php', go: 'go', rs: 'rs', md: 'md', markdown: 'md', mdx: 'md', yaml: 'yaml', yml: 'yaml',
  xml: 'xml', svg: 'xml', plist: 'xml', sql: 'sql', sh: 'sh', bash: 'sh', zsh: 'sh', fish: 'sh',
  env: 'env', properties: 'properties', ini: 'properties', conf: 'properties', cfg: 'properties',
  toml: 'toml', rb: 'rb', swift: 'swift', lua: 'lua', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp',
  cs: 'cs', dart: 'dart', diff: 'diff', patch: 'diff', gradle: 'kt',
};

/** Editor language id for a path (see LANGS in scripts/editor/page.js), or '' for plain text. */
export function languageFor(path: string): string {
  const name = basename(path);
  if (name === 'Dockerfile' || name.startsWith('Dockerfile.')) return 'dockerfile';
  if (name === '.env' || name.startsWith('.env.')) return 'env';
  if (name === 'Makefile' || name === '.bashrc' || name === '.zshrc' || name === '.profile') return 'sh';
  return BY_EXT[extname(path)] ?? '';
}

const ICON_BY_LANG: Record<string, IconName> = {
  json: 'json',
  md: 'markdown',
  sh: 'terminal',
  env: 'gear',
  properties: 'gear',
  toml: 'gear',
  yaml: 'gear',
  dockerfile: 'package',
  diff: 'diff',
};

const MEDIA = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'mp4', 'mov', 'mp3', 'wav', 'pdf', 'ttf', 'otf', 'woff', 'woff2']);
const ARCHIVE = new Set(['zip', 'gz', 'tgz', 'tar', 'jar', 'apk', 'aab', '7z', 'rar']);

export function iconFor(path: string): { icon: IconName; tint: 'accent' | 'warning' | 'success' | 'info' | 'muted' } {
  const ext = extname(path);
  if (MEDIA.has(ext)) return { icon: 'file-media', tint: 'info' };
  if (ARCHIVE.has(ext)) return { icon: 'file-zip', tint: 'muted' };
  if (basename(path).startsWith('.git')) return { icon: 'git-commit', tint: 'muted' };
  const lang = languageFor(path);
  if (ICON_BY_LANG[lang]) return { icon: ICON_BY_LANG[lang], tint: lang === 'json' ? 'warning' : 'muted' };
  if (['js', 'jsx'].includes(lang)) return { icon: 'file-code', tint: 'warning' };
  if (['ts', 'tsx'].includes(lang)) return { icon: 'file-code', tint: 'info' };
  if (['py', 'go', 'rs', 'java', 'kt', 'php', 'rb', 'swift', 'c', 'cpp', 'cs', 'dart', 'lua'].includes(lang)) {
    return { icon: 'file-code', tint: 'success' };
  }
  if (['html', 'xml', 'css', 'scss', 'sass', 'sql'].includes(lang)) return { icon: 'file-code', tint: 'accent' };
  return { icon: 'file', tint: 'muted' };
}
