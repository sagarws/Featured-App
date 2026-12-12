import React, { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/theme';
import type { SessionKind } from '@/services/remoteTerminal';
import type { SavedFolder } from '../store/remoteTerminal.store';
import { ItemCard, type ItemAction } from './ItemCard';
import { SectionTitle } from './SectionTitle';

export interface SavedFoldersProps {
  folders: SavedFolder[];
  disabled: boolean;
  claudeAvailable: boolean;
  onStart: (path: string, kind: SessionKind) => void;
  onRename: (path: string, name: string) => void;
  onRemove: (path: string) => void;
}

/** Folders terminals were started in: one tap starts a terminal or Claude there again. */
export function SavedFolders({
  folders,
  disabled,
  claudeAvailable,
  onStart,
  onRename,
  onRemove,
}: SavedFoldersProps) {
  const { t } = useTranslation();
  const { colors, typography, spacing, radius } = useTheme();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  if (!folders.length) return null;

  const save = (path: string) => {
    onRename(path, draft);
    setEditing(null);
  };

  const actionsFor = (f: SavedFolder, i: number): ItemAction[] => [
    {
      label: t('remoteTerminal.folders.terminal'),
      icon: 'monitor',
      variant: 'primary',
      onPress: () => onStart(f.path, 'shell'),
      disabled,
      accessibilityLabel: t('remoteTerminal.folders.startTerminal', {
        name: f.name,
      }),
      testID: `folder-shell-${i}`,
    },
    ...(claudeAvailable
      ? [
          {
            label: t('remoteTerminal.folders.claude'),
            icon: 'sparkles',
            onPress: () => onStart(f.path, 'claude'),
            disabled,
            accessibilityLabel: t('remoteTerminal.folders.startClaude', {
              name: f.name,
            }),
            testID: `folder-claude-${i}`,
          } satisfies ItemAction,
        ]
      : []),
    {
      label: t('remoteTerminal.folders.renameShort'),
      icon: 'pencil',
      variant: 'ghost',
      onPress: () => {
        setDraft(f.name);
        setEditing(f.path);
      },
      accessibilityLabel: t('remoteTerminal.folders.rename', { name: f.name }),
      testID: `folder-rename-${i}`,
    },
    {
      label: t('remoteTerminal.remove'),
      icon: 'trash2',
      variant: 'ghost',
      onPress: () => onRemove(f.path),
      accessibilityLabel: t('remoteTerminal.folders.remove', { name: f.name }),
      testID: `folder-remove-${i}`,
    },
  ];

  return (
    <View style={{ gap: spacing.md }}>
      <SectionTitle
        icon="history"
        title={t('remoteTerminal.folders.title')}
        count={folders.length}
      />
      {folders.map((f, i) => (
        <ItemCard
          key={f.path}
          icon="folder"
          title={f.name}
          lines={[f.path]}
          titleSlot={
            editing === f.path ? (
              <TextInput
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={() => save(f.path)}
                onBlur={() => save(f.path)}
                autoFocus
                maxLength={40}
                returnKeyType="done"
                accessibilityLabel={t('remoteTerminal.folders.name')}
                style={[
                  typography.body,
                  styles.input,
                  {
                    color: colors.textPrimary,
                    borderColor: colors.primary,
                    borderRadius: radius.sm,
                    paddingHorizontal: spacing.sm,
                  },
                ]}
                testID={`folder-name-${i}`}
              />
            ) : undefined
          }
          actions={actionsFor(f, i)}
          testID={`folder-${i}`}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, minHeight: 36, paddingVertical: 4 },
});
