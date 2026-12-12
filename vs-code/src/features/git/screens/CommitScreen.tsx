import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import type { ScreenProps } from '../../../navigation/types';
import { Git } from '../../../services/remote/git';
import { describeError } from '../../../services/ssh';
import { Banner } from '../../../shared/components/controls';
import { useStyles, useTheme, type Theme } from '../../../theme';
import { useProject } from '../../projects/store';
import { DiffView } from '../components/DiffView';

/** One commit: stat + patch. */
export function CommitScreen({ navigation, route }: ScreenProps<'Commit'>) {
  const { projectId, hash, subject } = route.params;
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const project = useProject(projectId);
  const git = useMemo(() => (project ? new Git(project.connectionId, project.root) : null), [project]);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: subject });
  }, [navigation, subject]);

  useEffect(() => {
    git
      ?.show(hash)
      .then(setText)
      .catch(e => {
        setError(describeError(e));
        setText('');
      });
  }, [git, hash]);

  return (
    <View style={s.screen}>
      {error ? <Banner kind="error" text={error} /> : null}
      {text === null ? <ActivityIndicator style={s.spin} color={c.accent} /> : <DiffView diff={text} />}
    </View>
  );
}

const makeStyles = ({ c }: Theme) => StyleSheet.create({ screen: { flex: 1, backgroundColor: c.bg }, spin: { marginTop: 40 } });
