import Clipboard from '@react-native-clipboard/clipboard';
import { PermissionsAndroid, Platform } from 'react-native';
import { isLocal, placeOf } from '../../services/host';
import { isDirLike, WorkspaceFs } from '../../services/workspace/fs';
import { basename, dirname, isInside, join, relative, resolveInside, validateName } from '../../services/remote/paths';
import { describeError, ssh, type RemoteEntry } from '../../services/ssh';
import { dialog, toast } from '../../shared/components/dialogs';
import { onPathDeleted, onPathRenamed, openFile } from '../editor/service';
import { getProject } from '../projects/store';
import { useSettings } from '../settings/store';
import { useExplorer } from './store';

const fsOf = (pid: string) => {
  const p = getProject(pid);
  if (!p) throw new Error('Project not found');
  return new WorkspaceFs(p.connectionId, p.root);
};

export async function loadDir(pid: string, path: string): Promise<void> {
  const st = useExplorer.getState();
  st.setDir(pid, path, { loading: true, error: undefined });
  try {
    const entries = await fsOf(pid).list(path, useSettings.getState().showHiddenFiles);
    st.setDir(pid, path, { entries, loading: false });
  } catch (e) {
    st.setDir(pid, path, { loading: false, error: describeError(e) });
  }
}

/** Re-lists the root and every expanded folder. */
export async function refreshTree(pid: string): Promise<void> {
  const p = getProject(pid);
  if (!p) return;
  const expanded = useExplorer.getState().expanded[pid] ?? [];
  await Promise.all([p.root, ...expanded.filter(e => isInside(p.root, e))].map(d => loadDir(pid, d)));
}

export async function toggleDir(pid: string, path: string): Promise<void> {
  const st = useExplorer.getState();
  const open = !(st.expanded[pid] ?? []).includes(path);
  st.toggle(pid, path, open);
  if (open && !st.dirs[pid]?.[path]?.entries) await loadDir(pid, path);
}

/** Expands every ancestor of `path` (loading them) and selects it. */
export async function reveal(pid: string, path: string): Promise<void> {
  const p = getProject(pid);
  if (!p || !isInside(p.root, path)) return;
  const st = useExplorer.getState();
  const parts = relative(p.root, dirname(path)).split('/').filter(Boolean);
  let cur = p.root;
  if (!st.dirs[pid]?.[cur]?.entries) await loadDir(pid, cur);
  for (const part of parts) {
    cur = join(cur, part);
    st.toggle(pid, cur, true);
    if (!useExplorer.getState().dirs[pid]?.[cur]?.entries) await loadDir(pid, cur);
  }
  st.select(pid, path);
}

export async function newFile(pid: string, inDir: string): Promise<void> {
  const p = getProject(pid);
  if (!p) return;
  const name = await dialog.prompt({
    title: 'New file',
    message: `In ${relative(p.root, inDir) || p.name}. Use a/b.ts to create folders too.`,
    placeholder: 'file.ts',
    confirmText: 'Create',
    validate: v => (!v.trim() ? 'Enter a name' : v.split('/').map(validateName).find(Boolean) ?? null),
  });
  if (!name) return;
  try {
    const target = resolveInside(p.root, inDir, name.trim());
    await fsOf(pid).createFile(target);
    await afterChange(pid, dirname(target));
    await reveal(pid, target);
    await openFile(pid, target);
  } catch (e) {
    toast(describeError(e), 'error');
  }
}

export async function newFolder(pid: string, inDir: string): Promise<void> {
  const p = getProject(pid);
  if (!p) return;
  const name = await dialog.prompt({
    title: 'New folder',
    placeholder: 'folder',
    confirmText: 'Create',
    validate: v => (!v.trim() ? 'Enter a name' : v.split('/').map(validateName).find(Boolean) ?? null),
  });
  if (!name) return;
  try {
    const target = resolveInside(p.root, inDir, name.trim());
    await fsOf(pid).createFolder(target);
    await afterChange(pid, dirname(target));
    useExplorer.getState().toggle(pid, target, true);
    await loadDir(pid, target);
  } catch (e) {
    toast(describeError(e), 'error');
  }
}

export async function renameEntry(pid: string, path: string): Promise<void> {
  const old = basename(path);
  const name = await dialog.prompt({ title: 'Rename', initial: old, selectBase: true, confirmText: 'Rename', validate: validateName });
  if (!name || name === old) return;
  const target = join(dirname(path), name);
  try {
    await fsOf(pid).rename(path, target);
    onPathRenamed(pid, path, target);
    renameExpanded(pid, path, target);
    await afterChange(pid, dirname(path));
  } catch (e) {
    toast(describeError(e), 'error');
  }
}

export async function deleteEntry(pid: string, path: string, isDir: boolean): Promise<void> {
  const where = placeOf(getProject(pid)?.connectionId);
  const ok = await dialog.confirm({
    title: `Delete ${basename(path)}?`,
    message: isDir ? `The folder and everything in it is deleted ${where}. This cannot be undone.` : `The file is deleted ${where}. This cannot be undone.`,
    confirmText: 'Delete',
    destructive: true,
  });
  if (!ok) return;
  try {
    await fsOf(pid).remove(path);
    onPathDeleted(pid, path);
    useExplorer.getState().dropDirs(pid, path);
    await afterChange(pid, dirname(path));
  } catch (e) {
    toast(describeError(e), 'error');
  }
}

export async function paste(pid: string, intoDir: string): Promise<void> {
  const clip = useExplorer.getState().clipboard;
  if (!clip || clip.pid !== pid) return;
  try {
    const fs = fsOf(pid);
    if (clip.op === 'copy') {
      await fs.copy(clip.path, intoDir);
    } else {
      const dest = await fs.move(clip.path, intoDir);
      onPathRenamed(pid, clip.path, dest);
      renameExpanded(pid, clip.path, dest);
      useExplorer.getState().setClipboard(null);
      await afterChange(pid, dirname(clip.path));
    }
    await afterChange(pid, intoDir);
    toast(clip.op === 'copy' ? 'Copied' : 'Moved', 'success');
  } catch (e) {
    toast(describeError(e), 'error');
  }
}

const downloading = new Set<string>();

/** Copies a remote file into the phone's Download folder (streamed natively, any size). */
export async function downloadFile(pid: string, path: string): Promise<void> {
  const p = getProject(pid);
  if (!p || isLocal(p.connectionId)) return;
  if (!isInside(p.root, path)) return;
  const key = `${pid}:${path}`;
  if (downloading.has(key)) return toast(`${basename(path)} is already downloading`);
  // Android 8–9 need the storage permission; 10+ write through MediaStore without one.
  if (Platform.OS === 'android' && (Platform.Version as number) < 29) {
    const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE);
    if (r !== PermissionsAndroid.RESULTS.GRANTED) return toast('Storage permission is needed to save to Downloads', 'error');
  }
  downloading.add(key);
  toast(`Downloading ${basename(path)}…`);
  try {
    const { name, size } = await ssh.download(p.connectionId, path);
    toast(`Saved to Downloads: ${name} (${formatSize(size)})`, 'success');
  } catch (e) {
    toast(`Download failed: ${describeError(e)}`, 'error');
  } finally {
    downloading.delete(key);
  }
}

function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

export function copyPath(path: string) {
  Clipboard.setString(path);
  toast('Path copied');
}

function renameExpanded(pid: string, from: string, to: string) {
  useExplorer.setState(s => ({
    expanded: {
      ...s.expanded,
      [pid]: (s.expanded[pid] ?? []).map(e => (isInside(from, e) ? join(to, relative(from, e)) : e)),
    },
  }));
  useExplorer.getState().dropDirs(pid, from);
}

async function afterChange(pid: string, dir: string) {
  await loadDir(pid, dir);
}

export const isFolder = (e: RemoteEntry) => isDirLike(e);
