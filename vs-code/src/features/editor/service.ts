import { changedPlace, isLocal } from '../../services/host';
import { WorkspaceFs } from '../../services/workspace/fs';
import { basename, isInside, normalize, relative } from '../../services/remote/paths';
import { describeError, SshError, toSshError } from '../../services/ssh';
import { dialog, toast } from '../../shared/components/dialogs';
import { getProject, type Project } from '../projects/store';
import { useSettings } from '../settings/store';
import { editorBridge } from './bridge';
import { languageFor } from './languages';
import { drafts, fileKey, getProjectTabs, useEditor } from './store';

const fsFor = (p: Project) => new WorkspaceFs(p.connectionId, p.root);
const meta = (key: string) => useEditor.getState().meta[key];
const autoSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

const loadingNow = new Set<string>();

/** Pending "go to line" for a file that is still loading. */
const pendingLine = new Map<string, number>();

export async function openFile(pid: string, path: string, opts: { line?: number; preview?: boolean } = {}): Promise<void> {
  const p = getProject(pid);
  if (!p) return;
  const abs = normalize(path);
  const key = fileKey(pid, abs);
  useEditor.getState().setTabs(pid, t => ({
    tabs: t.tabs.includes(abs) ? t.tabs : [...t.tabs, abs],
    active: abs,
    recent: [abs, ...t.recent.filter(r => r !== abs)].slice(0, 30),
  }));
  if (opts.line) pendingLine.set(key, opts.line);
  const m = meta(key);
  if (m?.inPage && m.status === 'ready') {
    editorBridge.post({ type: 'show', id: key });
    flushLine(key);
    void checkExternalChange(pid, abs);
    return;
  }
  if (loadingNow.has(key)) return;
  await loadFile(p, abs);
}

function flushLine(key: string) {
  const line = pendingLine.get(key);
  if (line) {
    pendingLine.delete(key);
    editorBridge.post({ type: 'goto', line });
  }
}

/** Reads the file and hands it to the editor page, restoring a draft if one exists. */
async function loadFile(p: Project, path: string): Promise<void> {
  const key = fileKey(p.id, path);
  loadingNow.add(key);
  try {
    await loadFileInner(p, path, key);
  } finally {
    loadingNow.delete(key);
  }
}

async function loadFileInner(p: Project, path: string, key: string): Promise<void> {
  const { setMeta } = useEditor.getState();
  setMeta(key, { status: 'loading', error: undefined, inPage: false });
  const max = useSettings.getState().maxEditorBytes;
  const draft = drafts.get(key);
  try {
    const r = await fsFor(p).read(path, max);
    if (r.binary) {
      setMeta(key, { status: 'binary', mtime: r.mtime, size: r.size });
      return;
    }
    const restoring = draft && draft.text !== r.content;
    editorBridge.post({
      type: 'open',
      id: key,
      text: restoring ? draft.text : r.content,
      dirtyFrom: restoring ? r.content : undefined,
      lang: languageFor(path),
      readOnly: false,
    });
    if (useEditor.getState().byProject[p.id]?.active === path) editorBridge.post({ type: 'show', id: key });
    setMeta(key, {
      status: 'ready',
      // A draft based on an older server version keeps that base, so saving reports the conflict.
      mtime: restoring ? draft.baseMtime : r.mtime,
      size: r.size,
      dirty: !!restoring,
      restoredDraft: !!restoring,
      externalChange: !!restoring && draft.baseMtime !== r.mtime,
      inPage: true,
    });
    if (!restoring && draft) drafts.delete(key);
    flushLine(key);
  } catch (e) {
    const err = toSshError(e);
    if (err.code === 'TOO_LARGE') setMeta(key, { status: 'tooLarge', error: err.message });
    else if (draft && (err.code === 'NOT_CONNECTED' || err.code === 'DISCONNECTED')) {
      // Offline: still show the unsaved work.
      editorBridge.post({ type: 'open', id: key, text: draft.text, dirtyFrom: '', lang: languageFor(path), readOnly: false });
      editorBridge.post({ type: 'show', id: key });
      setMeta(key, { status: 'ready', mtime: draft.baseMtime, dirty: true, restoredDraft: true, inPage: true });
    } else setMeta(key, { status: 'error', error: describeError(err) });
  }
}

export function retryLoad(pid: string, path: string) {
  const p = getProject(pid);
  if (p) void loadFile(p, path);
}

export async function save(pid: string, path: string, opts: { force?: boolean; quiet?: boolean } = {}): Promise<boolean> {
  const p = getProject(pid);
  const key = fileKey(pid, path);
  const m = meta(key);
  if (!p || !m || m.status !== 'ready' || m.saving) return false;
  const text = await editorBridge.request({ type: 'getContent', id: key });
  if (text === null) return false;
  const { setMeta } = useEditor.getState();
  setMeta(key, { saving: true });
  try {
    const r = await fsFor(p).write(path, text, opts.force ? -1 : m.mtime);
    setMeta(key, { saving: false, mtime: r.mtime, size: r.size, externalChange: false, restoredDraft: false });
    editorBridge.post({ type: 'markSaved', id: key, text });
    drafts.delete(key);
    if (!opts.quiet) toast(`Saved ${basename(path)}`, 'success');
    return true;
  } catch (e) {
    setMeta(key, { saving: false });
    const err = toSshError(e);
    if (err.code === 'CONFLICT') {
      const choice = await dialog.sheet({
        title: `${basename(path)} changed ${changedPlace(p?.connectionId)} since you opened it.`,
        actions: [
          { label: isLocal(p?.connectionId) ? 'Overwrite it with my version' : 'Overwrite the server copy', value: 'overwrite', icon: 'save', destructive: true },
          { label: 'Discard my changes and reload', value: 'reload', icon: 'refresh' },
          { label: 'Cancel (keep editing)', value: 'cancel', icon: 'close' },
        ],
      });
      if (choice === 'overwrite') return save(pid, path, { ...opts, force: true });
      if (choice === 'reload') await reload(pid, path, true);
      return false;
    }
    // The draft keeps the text safe; tell the user what to do.
    drafts.set(key, { text, baseMtime: m.mtime, savedAt: Date.now() });
    toast(`Not saved: ${describeError(err)}`, 'error');
    return false;
  }
}

export async function saveAll(pid: string): Promise<void> {
  const { tabs } = getProjectTabs(pid);
  for (const path of tabs) {
    if (meta(fileKey(pid, path))?.dirty) await save(pid, path, { quiet: true });
  }
}

/** Replaces the buffer with the server copy. */
export async function reload(pid: string, path: string, discard = false): Promise<void> {
  const p = getProject(pid);
  const key = fileKey(pid, path);
  if (!p) return;
  if (!discard && meta(key)?.dirty) {
    const ok = await dialog.confirm({ title: 'Discard unsaved changes?', message: basename(path), confirmText: 'Reload', destructive: true });
    if (!ok) return;
  }
  try {
    const r = await fsFor(p).read(path, useSettings.getState().maxEditorBytes);
    editorBridge.post({ type: 'replace', id: key, text: r.content });
    drafts.delete(key);
    useEditor.getState().setMeta(key, { mtime: r.mtime, size: r.size, dirty: false, externalChange: false, restoredDraft: false });
  } catch (e) {
    toast(describeError(e), 'error');
  }
}

/**
 * Picks up changes made on the server (Claude CLI, git checkout, another
 * editor): reloads a clean buffer silently, flags a dirty one.
 */
export async function checkExternalChange(pid: string, path: string): Promise<void> {
  const p = getProject(pid);
  const key = fileKey(pid, path);
  const m = meta(key);
  if (!p || !m || m.status !== 'ready' || m.saving || m.mtime < 0) return;
  let mtime: number;
  try {
    mtime = (await fsFor(p).stat(path)).mtime;
  } catch (e) {
    if (e instanceof SshError && e.code === 'NOT_FOUND') useEditor.getState().setMeta(key, { externalChange: true });
    return;
  }
  const cur = meta(key);
  if (!cur || mtime === cur.mtime || cur.saving) return;
  if (cur.dirty) {
    if (!cur.externalChange) useEditor.getState().setMeta(key, { externalChange: true });
    return;
  }
  try {
    const r = await fsFor(p).read(path, useSettings.getState().maxEditorBytes);
    if (meta(key)?.dirty) return;
    editorBridge.post({ type: 'replace', id: key, text: r.binary ? '' : r.content });
    useEditor.getState().setMeta(key, { mtime: r.mtime, size: r.size, externalChange: false });
    toast(`${basename(path)} changed ${changedPlace(p?.connectionId)} — reloaded`);
  } catch {
    // Next check retries.
  }
}

export async function closeTab(pid: string, path: string): Promise<boolean> {
  const key = fileKey(pid, path);
  if (meta(key)?.dirty) {
    const choice = await dialog.sheet({
      title: `${basename(path)} has unsaved changes`,
      actions: [
        { label: 'Save and close', value: 'save', icon: 'save' },
        { label: "Don't save", value: 'discard', icon: 'trash', destructive: true },
        { label: 'Cancel', value: 'cancel', icon: 'close' },
      ],
    });
    if (choice === 'save') {
      if (!(await save(pid, path))) return false;
    } else if (choice !== 'discard') return false;
  }
  drafts.delete(key);
  editorBridge.post({ type: 'close', id: key });
  useEditor.getState().dropMeta(key);
  useEditor.getState().setTabs(pid, t => {
    const i = t.tabs.indexOf(path);
    const tabs = t.tabs.filter(x => x !== path);
    const active = t.active === path ? tabs[Math.min(i, tabs.length - 1)] ?? null : t.active;
    return { ...t, tabs, active };
  });
  const next = getProjectTabs(pid).active;
  if (next) await openFile(pid, next);
  return true;
}

export async function closeAll(pid: string, opts: { keep?: string } = {}): Promise<void> {
  const { tabs } = getProjectTabs(pid);
  const dirty = tabs.filter(t => t !== opts.keep && meta(fileKey(pid, t))?.dirty);
  if (dirty.length) {
    const choice = await dialog.sheet({
      title: dirty.length === 1 ? '1 file has unsaved changes' : `${dirty.length} files have unsaved changes`,
      actions: [
        { label: 'Save all and close', value: 'save', icon: 'save' },
        { label: "Close without saving", value: 'discard', icon: 'trash', destructive: true },
        { label: 'Cancel', value: 'cancel', icon: 'close' },
      ],
    });
    if (choice === 'cancel' || choice === null) return;
    if (choice === 'save') {
      for (const path of dirty) if (!(await save(pid, path, { quiet: true }))) return;
    }
  }
  for (const path of tabs) {
    if (path === opts.keep) continue;
    const key = fileKey(pid, path);
    drafts.delete(key);
    editorBridge.post({ type: 'close', id: key });
    useEditor.getState().dropMeta(key);
  }
  useEditor.getState().setTabs(pid, t => ({ ...t, tabs: opts.keep ? [opts.keep] : [], active: opts.keep ?? null }));
}

/** Page events. */
export function onDirty(key: string, dirty: boolean) {
  const m = meta(key);
  if (!m) return;
  useEditor.getState().setMeta(key, { dirty });
  if (!dirty) drafts.delete(key);
}

export function onDraft(key: string, text: string) {
  const m = meta(key);
  if (!m) return;
  drafts.set(key, { text, baseMtime: m.mtime, savedAt: Date.now() });
  const { autoSave, autoSaveDelayMs } = useSettings.getState();
  if (autoSave === 'afterDelay') {
    const old = autoSaveTimers.get(key);
    if (old) clearTimeout(old);
    autoSaveTimers.set(
      key,
      setTimeout(() => {
        autoSaveTimers.delete(key);
        const [pid, ...rest] = key.split(':');
        void save(pid, rest.join(':'), { quiet: true });
      }, autoSaveDelayMs),
    );
  }
}

/** Auto-save "on focus change": called when leaving a tab, the editor, or the app. */
export function onFocusChange(pid: string) {
  if (useSettings.getState().autoSave !== 'onFocusChange') return;
  void saveAll(pid);
}

/** Keeps tabs and drafts in step with renames/moves done in the explorer. */
export function onPathRenamed(pid: string, from: string, to: string) {
  const rename = (p: string) => (isInside(from, p) ? normalize(`${to}/${relative(from, p)}`) : p);
  const { tabs } = getProjectTabs(pid);
  for (const old of tabs) {
    if (!isInside(from, old)) continue;
    const oldKey = fileKey(pid, old);
    const newKey = fileKey(pid, rename(old));
    const d = drafts.get(oldKey);
    if (d) {
      drafts.set(newKey, d);
      drafts.delete(oldKey);
    }
    editorBridge.post({ type: 'close', id: oldKey });
    useEditor.getState().dropMeta(oldKey);
    useEditor.getState().dropMeta(newKey);
  }
  useEditor.getState().setTabs(pid, t => ({
    tabs: t.tabs.map(rename),
    active: t.active ? rename(t.active) : null,
    recent: t.recent.map(rename),
  }));
  const active = getProjectTabs(pid).active;
  if (active && isInside(to, active)) void openFile(pid, active);
}

/** Closes tabs of deleted files (their drafts go too: the user confirmed the delete). */
export function onPathDeleted(pid: string, path: string) {
  const { tabs } = getProjectTabs(pid);
  for (const t of tabs) {
    if (!isInside(path, t)) continue;
    const key = fileKey(pid, t);
    drafts.delete(key);
    editorBridge.post({ type: 'close', id: key });
    useEditor.getState().dropMeta(key);
  }
  useEditor.getState().setTabs(pid, t => {
    const left = t.tabs.filter(x => !isInside(path, x));
    return { ...t, tabs: left, active: t.active && !isInside(path, t.active) ? t.active : left[left.length - 1] ?? null, recent: t.recent.filter(x => !isInside(path, x)) };
  });
}

/** After the editor page (re)loads, every buffer must be sent again. */
export function onPageReset() {
  const { meta: all } = useEditor.getState();
  for (const key of Object.keys(all)) {
    if (all[key].inPage) useEditor.getState().setMeta(key, { inPage: false, status: 'loading' });
  }
}

export function restoreTabs(pid: string) {
  const { active } = getProjectTabs(pid);
  if (active) void openFile(pid, active);
}
