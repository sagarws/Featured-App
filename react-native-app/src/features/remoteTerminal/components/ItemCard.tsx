import React, { type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { IconName } from '@/shared/assets';
import {
  Button,
  Card,
  Icon,
  StatusPill,
  type ButtonVariant,
  type StatusTone,
} from '@/shared/components';
import { useTheme } from '@/theme';

export interface ItemAction {
  label: string;
  onPress: () => void;
  icon?: IconName;
  variant?: ButtonVariant;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}

export interface ItemCardProps {
  icon: IconName;
  title: string;
  /** Under the title, one line each (paths are shortened from the start). */
  lines?: (string | null | undefined | false)[];
  status?: { label: string; tone: StatusTone };
  /** Tapping the card's upper part. */
  onPress?: () => void;
  /** Buttons along the bottom of the card. */
  actions?: ItemAction[];
  /** Replaces the title (for example an inline rename field). */
  titleSlot?: ReactNode;
  testID?: string;
}

/** A list item as a card: what it is on top, its buttons along the bottom. */
export function ItemCard({
  icon,
  title,
  lines = [],
  status,
  onPress,
  actions = [],
  titleSlot,
  testID,
}: ItemCardProps) {
  const { colors, typography, spacing, radius } = useTheme();
  const shown = lines.filter((l): l is string => !!l);

  const head = (
    <View style={[styles.head, { gap: spacing.md }]}>
      <View
        style={[
          styles.badge,
          { borderRadius: radius.lg, backgroundColor: colors.primarySoft },
        ]}
      >
        <Icon name={icon} size={20} color={colors.primary} />
      </View>
      <View style={styles.body}>
        <View style={[styles.titleRow, { gap: spacing.sm }]}>
          <View style={styles.body}>
            {titleSlot ?? (
              <Text
                style={[typography.label, { color: colors.textPrimary }]}
                numberOfLines={1}
              >
                {title}
              </Text>
            )}
          </View>
          {status ? (
            <StatusPill label={status.label} tone={status.tone} />
          ) : null}
        </View>
        {shown.map((line, i) => (
          <Text
            key={i}
            style={[
              typography.caption,
              styles.line,
              { color: colors.textSecondary },
            ]}
            numberOfLines={1}
            ellipsizeMode="head"
          >
            {line}
          </Text>
        ))}
      </View>
    </View>
  );

  return (
    <Card testID={testID}>
      {onPress ? (
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={title}
          testID={testID ? `${testID}-open` : undefined}
        >
          {head}
        </Pressable>
      ) : (
        head
      )}
      {actions.length ? (
        <View
          style={[
            styles.actions,
            {
              gap: spacing.sm,
              marginTop: spacing.md,
              paddingTop: spacing.md,
              borderTopColor: colors.border,
            },
          ]}
        >
          {actions.map(a => (
            <Button
              key={a.label}
              label={a.label}
              iconName={a.icon}
              variant={a.variant ?? 'soft'}
              size="sm"
              onPress={a.onPress}
              disabled={a.disabled}
              accessibilityLabel={a.accessibilityLabel}
              style={actions.length >= 4 ? styles.actionHalf : styles.action}
              testID={a.testID}
            />
          ))}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center' },
  badge: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, minWidth: 0 },
  line: { marginTop: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  action: { flexGrow: 1, flexBasis: 0, minWidth: 92 },
  actionHalf: { flexGrow: 1, flexBasis: '45%' },
});
