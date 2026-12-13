import { useNavigation } from '@react-navigation/native';
import React, { useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  isChanged,
  isStaged,
  type GitFile,
} from '../../../services/remote/git';
import { basename, dirname, join } from '../../../services/remote/paths';
import {
  Banner,
  Button,
  EmptyState,
  IconButton,
} from '../../../shared/components/controls';
import { dialog, toast } from '../../../shared/components/dialogs';
import { Icon } from '../../../shared/components/Icon';
import { font, spacing, useStyles, useTheme, type Theme } from '../../../theme';
import { openFile } from '../../editor/service';
import { useWorkspace } from '../../workspace/store';
import { useGit } from '../useGit';

type Section = {
  key: 'conflicts' | 'staged' | 'changes';
  title: string;
  data: GitFile[];
};

export function GitPanel({ pid, visible }: { pid: string; visible: boolean }) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const navigation = useNavigation();
  const { status, loading, busy, error, refresh, run, project, git } = useGit(
    pid,
    visible,
  );
  const [message, setMessage] = useState('');

  const sections = useMemo<Section[]>(() => {
    if (!status) return [];
    const conflicts = status.files.filter(f => f.conflict);
    const staged = status.files.filter(isStaged);
    const changes = status.files.filter(f => !f.conflict && isChanged(f));
    return [
      ...(conflicts.length
        ? [
            {
              key: 'conflicts' as const,
              title: 'Merge conflicts',
              data: conflicts,
            },
          ]
        : []),
      ...(staged.length
        ? [{ key: 'staged' as const, title: 'Staged changes', data: staged }]
        : []),
      { key: 'changes' as const, title: 'Changes', data: changes },
    ];
  }, [status]);

  if (!project) return null;
  const staged = sections.find(x => x.key === 'staged')?.data ?? [];
  const changes = sections.find(x => x.key === 'changes')?.data ?? [];

  const commit = async () => {
    const msg = message.trim();
    if (!msg)
      return dialog.confirm({
        title: 'Enter a commit message',
        confirmText: 'OK',
      });
    if (!staged.length) {
      if (!changes.length) return;
      const ok = await dialog.confirm({
        title: 'No staged changes',
        message: 'Stage all changes and commit them?',
        confirmText: 'Stage all & commit',
      });
      if (!ok) return;
      if (!(await run('Staging', g => g.stage(changes.map(f => f.path)))))
        return;
    }
    if (await run('Committing', g => g.commit(msg), 'Committed'))
      setMessage('');
  };

  const push = () => run('Pushing', g => g.push(!status?.upstream), 'Pushed');

  const branchMenu = async () => {
    if (!git) return;
    const branches = await git.branches().catch(() => []);
    const choice = await dialog.sheet({
      title: `Current: ${status?.branch ?? 'detached HEAD'}`,
      actions: [
        { label: 'Create branch…', value: '__new', icon: 'git-branch-create' },
        ...branches
          .filter(b => !b.current)
          .map(b => ({
            label: b.name,
            value: b.name,
            icon: (b.remote ? 'cloud' : 'git-branch') as 'cloud' | 'git-branch',
            hint: b.remote ? 'remote' : b.upstream,
          })),
      ],
    });
    if (!choice) return;
    if (choice === '__new') {
      const name = await dialog.prompt({
        title: 'New branch',
        placeholder: 'feature/x',
        confirmText: 'Create & switch',
      });
      if (name?.trim())
        await run(
          'Creating branch',
          g => g.createBranch(name.trim()),
          `Switched to ${name.trim()}`,
        );
      return;
    }
    const b = branches.find(x => x.name === choice);
    if (b) await run('Switching', g => g.checkout(b), `Switched to ${b.name}`);
  };

  const more = async () => {
    const choice = await dialog.sheet({
      title: 'Source control',
      actions: [
        { label: 'Pull', value: 'pull', icon: 'cloud-download' },
        { label: 'Push', value: 'push', icon: 'cloud-upload' },
        { label: 'Fetch', value: 'fetch', icon: 'repo-sync' },
        { label: 'Commit history', value: 'log', icon: 'history' },
        { label: 'Branches…', value: 'branch', icon: 'git-branch' },
        {
          label: 'Merge branch into current…',
          value: 'merge',
          icon: 'git-merge',
        },
        { label: 'Stash changes', value: 'stash', icon: 'git-stash' },
        { label: 'Stashes…', value: 'stashes', icon: 'git-stash-apply' },
        { label: 'Remote…', value: 'remote', icon: 'remote' },
        { label: 'Amend last commit', value: 'amend', icon: 'edit' },
      ],
    });
    if (choice === 'merge') await mergeMenu();
    if (choice === 'stash') {
      const msg = await dialog.prompt({
        title: 'Stash changes',
        message:
          'Saves all changes, including new files, and cleans the working tree.',
        placeholder: 'Message (optional)',
        confirmText: 'Stash',
      });
      if (msg !== null)
        await run('Stashing', g => g.stashSave(msg.trim()), 'Changes stashed');
    }
    if (choice === 'stashes') await stashMenu();
    if (choice === 'remote') await remoteMenu();
    if (choice === 'pull') await run('Pulling', g => g.pull(), 'Pulled');
    if (choice === 'push') await push();
    if (choice === 'fetch') await run('Fetching', g => g.fetch(), 'Fetched');
    if (choice === 'branch') await branchMenu();
    if (choice === 'log') await history();
    if (choice === 'amend') {
      const msg =
        message.trim() ||
        (await dialog.prompt({
          title: 'Amend commit message',
          multiline: true,
        }));
      if (msg) await run('Amending', g => g.commit(msg, true), 'Amended');
    }
  };

  const mergeMenu = async () => {
    if (!git) return;
    const branches = (await git.branches().catch(() => [])).filter(
      b => !b.current,
    );
    if (!branches.length) return toast('No other branches to merge');
    const name = await dialog.sheet({
      title: `Merge into ${status?.branch ?? 'HEAD'}`,
      actions: branches.map(b => ({
        label: b.name,
        value: b.name,
        icon: (b.remote ? 'cloud' : 'git-branch') as 'cloud' | 'git-branch',
        hint: b.remote ? 'remote' : undefined,
      })),
    });
    if (name) await run('Merging', g => g.merge(name), `Merged ${name}`);
  };

  const stashMenu = async () => {
    if (!git) return;
    const list = await git.stashList().catch(() => []);
    if (!list.length) return toast('No stashes');
    const idx = await dialog.sheet({
      title: 'Stashes',
      actions: list.map((e, i) => ({
        label: e.message || `stash@{${i}}`,
        hint: e.date,
        value: i,
        icon: 'git-stash' as const,
      })),
    });
    if (idx === null) return;
    const act = await dialog.sheet({
      title: list[idx].message || `stash@{${idx}}`,
      actions: [
        {
          label: 'Pop (apply and delete)',
          value: 'pop',
          icon: 'git-stash-pop',
        },
        {
          label: 'Apply (keep stash)',
          value: 'apply',
          icon: 'git-stash-apply',
        },
        { label: 'Delete', value: 'drop', icon: 'trash', destructive: true },
      ],
    });
    if (act === 'pop')
      await run(
        'Applying stash',
        g => g.stashApply(idx, true),
        'Stash applied',
      );
    if (act === 'apply')
      await run(
        'Applying stash',
        g => g.stashApply(idx, false),
        'Stash applied',
      );
    if (
      act === 'drop' &&
      (await dialog.confirm({
        title: 'Delete stash?',
        message: 'The stashed changes are lost.',
        confirmText: 'Delete',
        destructive: true,
      }))
    )
      await run('Deleting stash', g => g.stashDrop(idx), 'Stash deleted');
  };

  const remoteMenu = async () => {
    if (!git) return;
    const remotes = await git.remotes().catch(() => []);
    const origin = remotes.find(r => r.name === 'origin');
    const url = await dialog.prompt({
      title: origin ? 'Change remote origin' : 'Add remote origin',
      message:
        remotes.map(r => `${r.name}: ${r.url}`).join('\n') ||
        'This repository has no remote yet.',
      initial: origin?.url ?? '',
      placeholder: 'https://github.com/owner/repo.git',
      confirmText: 'Save',
    });
    if (url?.trim())
      await run(
        'Saving remote',
        g => g.setRemote(url.trim(), 'origin'),
        'Remote saved',
      );
  };

  const history = async () => {
    if (!git) return;
    const log = await git.log(50).catch(() => []);
    const pick = await dialog.sheet({
      title: 'Commit history',
      actions: log.map(l => ({
        label: l.subject,
        hint: `${l.short} · ${l.author} · ${l.date}`,
        value: l.hash,
        icon: 'git-commit' as const,
      })),
    });
    const commitInfo = log.find(l => l.hash === pick);
    if (commitInfo)
      navigation.navigate('Commit', {
        projectId: pid,
        hash: commitInfo.hash,
        subject: commitInfo.subject,
      });
  };

  const fileActions = async (f: GitFile, section: Section['key']) => {
    const choice = await dialog.sheet({
      title: f.path,
      actions: [
        { label: 'Open changes', value: 'diff', icon: 'diff' },
        { label: 'Open file', value: 'open', icon: 'go-to-file' },
        section === 'staged'
          ? { label: 'Unstage', value: 'unstage', icon: 'remove' }
          : { label: 'Stage', value: 'stage', icon: 'add' },
        ...(section !== 'staged'
          ? [
              {
                label: f.untracked ? 'Delete file' : 'Discard changes',
                value: 'discard',
                icon: 'discard' as const,
                destructive: true,
              },
            ]
          : []),
      ],
    });
    if (choice === 'diff')
      navigation.navigate('Diff', {
        projectId: pid,
        path: f.path,
        staged: section === 'staged',
      });
    if (choice === 'open') openInEditor(f);
    if (choice === 'stage') await run('Staging', g => g.stage([f.path]));
    if (choice === 'unstage') await run('Unstaging', g => g.unstage([f.path]));
    if (choice === 'discard') await discard([f]);
  };

  const discard = async (files: GitFile[]) => {
    const ok = await dialog.confirm({
      title:
        files.length === 1
          ? `Discard changes in ${basename(files[0].path)}?`
          : `Discard ${files.length} changes?`,
      message: 'This cannot be undone. Untracked files are deleted.',
      confirmText: 'Discard',
      destructive: true,
    });
    if (ok) await run('Discarding', g => g.discard(files));
  };

  const openInEditor = (f: GitFile) => {
    void openFile(pid, join(project.root, f.path));
    useWorkspace.getState().setView('editor');
  };

  if (status && !status.isRepo) {
    return (
      <EmptyState
        icon="source-control"
        title="Not a git repository"
        body={project.root}
        action={
          <Button
            title="Initialize repository"
            icon="add"
            onPress={() =>
              run('Initializing', g => g.init(), 'Repository initialized')
            }
          />
        }
      />
    );
  }

  return (
    <View style={s.flex}>
      <View style={s.header}>
        <Pressable
          style={s.branch}
          onPress={branchMenu}
          accessibilityRole="button"
          accessibilityLabel="Switch branch"
        >
          <Icon name="git-branch" size={16} color={c.text} />
          <Text style={s.branchText} numberOfLines={1}>
            {status?.branch ?? (status?.detached ? 'detached HEAD' : '…')}
          </Text>
          {status && (status.ahead || status.behind) ? (
            <Text style={s.ab}>
              {status.behind ? `↓${status.behind} ` : ''}
              {status.ahead ? `↑${status.ahead}` : ''}
            </Text>
          ) : null}
        </Pressable>
        <IconButton icon="refresh" label="Refresh" onPress={refresh} />
        <IconButton
          icon="cloud-download"
          label="Pull"
          onPress={() => run('Pulling', g => g.pull(), 'Pulled')}
        />
        <IconButton icon="cloud-upload" label="Push" onPress={push} />
        <IconButton icon="ellipsis" label="More git actions" onPress={more} />
      </View>
      {busy ? <Banner kind="info" text={`${busy}…`} /> : null}
      {error ? <Banner kind="error" text={error} /> : null}
      {status?.merging ? (
        <Banner
          kind="warning"
          text="Merge in progress: resolve conflicts, stage the files and commit."
        />
      ) : null}
      <View style={s.commitBox}>
        <TextInput
          value={message}
          onChangeText={setMessage}
          placeholder={`Message (commit on ${status?.branch ?? 'HEAD'})`}
          placeholderTextColor={c.textFaint}
          style={s.commitInput}
          multiline
          // Commit messages name files, symbols and products: keyboard autocorrect mangles them.
          autoCorrect={false}
          spellCheck={false}
        />
        <Button
          title={staged.length ? `Commit (${staged.length})` : 'Commit'}
          icon="check"
          busy={busy === 'Committing'}
          disabled={!status || (!staged.length && !changes.length)}
          onPress={commit}
        />
      </View>
      <SectionList
        sections={sections}
        keyExtractor={(f, i) => `${f.path}-${i}`}
        stickySectionHeadersEnabled={false}
        refreshControl={
          <RefreshControl
            refreshing={loading && !status}
            onRefresh={refresh}
            colors={[c.accent]}
          />
        }
        renderSectionHeader={({ section }) => (
          <View style={s.sectionHeader}>
            <Text style={s.sectionTitle}>
              {section.title.toUpperCase()}{' '}
              {section.data.length ? `(${section.data.length})` : ''}
            </Text>
            {section.key === 'staged' ? (
              <IconButton
                icon="remove"
                label="Unstage all"
                size={16}
                onPress={() =>
                  run('Unstaging', g =>
                    g.unstage(section.data.map(f => f.path)),
                  )
                }
              />
            ) : null}
            {section.key === 'changes' && section.data.length ? (
              <>
                <IconButton
                  icon="discard"
                  label="Discard all changes"
                  size={16}
                  onPress={() => discard(section.data)}
                />
                <IconButton
                  icon="add"
                  label="Stage all changes"
                  size={16}
                  onPress={() =>
                    run('Staging', g => g.stage(section.data.map(f => f.path)))
                  }
                />
              </>
            ) : null}
          </View>
        )}
        renderItem={({ item, section }) => {
          const letter = item.conflict
            ? 'C'
            : item.untracked
            ? 'U'
            : section.key === 'staged'
            ? item.index
            : item.worktree;
          const color = item.conflict
            ? c.gitConflict
            : item.untracked
            ? c.gitUntracked
            : letter === 'D'
            ? c.gitDeleted
            : letter === 'A'
            ? c.gitAdded
            : c.gitModified;
          return (
            <Pressable
              style={({ pressed }) => [
                s.row,
                pressed && { backgroundColor: c.surfaceAlt },
              ]}
              onPress={() =>
                navigation.navigate('Diff', {
                  projectId: pid,
                  path: item.path,
                  staged: section.key === 'staged',
                })
              }
              onLongPress={() => fileActions(item, section.key)}
              accessibilityRole="button"
              accessibilityLabel={`${item.path}, ${letter}`}
            >
              <View style={s.rowText}>
                <Text
                  style={[s.name, letter === 'D' && s.strike]}
                  numberOfLines={1}
                >
                  {basename(item.path)}
                </Text>
                <Text style={s.dir} numberOfLines={1}>
                  {item.origPath
                    ? `← ${item.origPath}`
                    : dirname(item.path) === '.'
                    ? ''
                    : dirname(item.path)}
                </Text>
              </View>
              {section.key === 'staged' ? (
                <IconButton
                  icon="remove"
                  label="Unstage"
                  size={16}
                  onPress={() => run('Unstaging', g => g.unstage([item.path]))}
                />
              ) : (
                <>
                  <IconButton
                    icon="go-to-file"
                    label="Open file"
                    size={16}
                    onPress={() => openInEditor(item)}
                  />
                  <IconButton
                    icon="add"
                    label="Stage"
                    size={16}
                    onPress={() => run('Staging', g => g.stage([item.path]))}
                  />
                </>
              )}
              <Text style={[s.letter, { color }]}>{letter}</Text>
            </Pressable>
          );
        }}
        ListEmptyComponent={
          loading ? null : <Text style={s.empty}>No changes</Text>
        }
        renderSectionFooter={({ section }) =>
          section.key === 'changes' && !section.data.length && status ? (
            <Text style={s.empty}>Working tree clean</Text>
          ) : null
        }
      />
    </View>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: c.sidebar,
      paddingLeft: spacing.sm,
    },
    branch: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 44,
    },
    branchText: {
      color: c.text,
      fontSize: font.md,
      fontWeight: '600',
      flexShrink: 1,
    },
    ab: { color: c.textMuted, fontSize: font.sm },
    commitBox: {
      padding: spacing.sm,
      gap: spacing.sm,
      backgroundColor: c.sidebar,
    },
    commitInput: {
      color: c.text,
      backgroundColor: c.bg,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 6,
      minHeight: 44,
      maxHeight: 120,
      paddingHorizontal: spacing.sm,
      fontSize: font.md,
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 40,
      marginTop: spacing.sm,
      paddingLeft: spacing.md,
      backgroundColor: c.bg,
    },
    sectionTitle: {
      flex: 1,
      color: c.textMuted,
      fontSize: font.xs,
      fontWeight: '700',
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: spacing.md,
      paddingRight: spacing.sm,
      minHeight: 48,
    },
    rowText: { flex: 1 },
    name: { color: c.text, fontSize: font.md },
    strike: { textDecorationLine: 'line-through' },
    dir: { color: c.textMuted, fontSize: font.xs },
    letter: {
      width: 18,
      textAlign: 'center',
      fontWeight: '700',
      fontFamily: font.mono,
    },
    empty: { color: c.textMuted, padding: spacing.lg, textAlign: 'center' },
  });
