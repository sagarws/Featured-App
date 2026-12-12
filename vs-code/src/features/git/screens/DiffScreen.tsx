import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import type { ScreenProps } from '../../../navigation/types';
import { Git } from '../../../services/remote/git';
import { basename, join } from '../../../services/remote/paths';
import { describeError } from '../../../services/ssh';
import { Banner, IconButton } from '../../../shared/components/controls';
import { toast } from '../../../shared/components/dialogs';
import { useStyles, useTheme, type Theme } from '../../../theme';
import { openFile } from '../../editor/service';
import { useProject } from '../../projects/store';
import { useWorkspace } from '../../workspace/store';
import { DiffView } from '../components/DiffView';

export function DiffScreen({ navigation, route }: ScreenProps<'Diff'>) {
  const { projectId, path, staged } = route.params;
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const project = useProject(projectId);
  const git = useMemo(() => (project ? new Git(project.connectionId, project.root) : null), [project]);
  const [diff, setDiff] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isStaged, setStaged] = useState(staged);

  const load = useCallback(async () => {
    if (!git) return;
    setDiff(null);
    try {
      const st = await git.status();
      const file = st.files.find(f => f.path === path) ?? { path, index: '.', worktree: 'M', untracked: false, conflict: false };
      setDiff(await git.diff(file, isStaged));
      setError(null);
    } catch (e) {
      setError(describeError(e));
      setDiff('');
    }
  }, [git, path, isStaged]);

  useEffect(() => {
    void load();
  }, [load]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: `${basename(path)} (${isStaged ? 'staged' : 'working tree'})`,
      headerRight: () => (
        <View style={s.row}>
          <IconButton icon="arrow-swap" label={isStaged ? 'Show working tree changes' : 'Show staged changes'} onPress={() => setStaged(v => !v)} />
          <IconButton
            icon="go-to-file"
            label="Open file"
            onPress={() => {
              if (!project) return;
              void openFile(projectId, join(project.root, path));
              useWorkspace.getState().setView('editor');
              navigation.goBack();
            }}
          />
          <IconButton
            icon="add"
            label="Stage file"
            onPress={async () => {
              try {
                await git?.stage([path]);
                toast('Staged', 'success');
                setStaged(true);
              } catch (e) {
                toast(describeError(e), 'error');
              }
            }}
          />
        </View>
      ),
    });
  });

  return (
    <View style={s.screen}>
      {error ? <Banner kind="error" text={error} /> : null}
      {diff === null ? <ActivityIndicator style={s.spin} color={c.accent} /> : <DiffView diff={diff} />}
    </View>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    row: { flexDirection: 'row' },
    spin: { marginTop: 40 },
  });
