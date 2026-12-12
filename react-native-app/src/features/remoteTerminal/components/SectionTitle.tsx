import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { IconName } from '@/shared/assets';
import { Icon } from '@/shared/components';
import { useTheme } from '@/theme';

/** A list heading: icon, title and how many items follow. */
export function SectionTitle({
  icon,
  title,
  count,
}: {
  icon: IconName;
  title: string;
  count?: number;
}) {
  const { colors, typography, spacing, radius } = useTheme();
  return (
    <View style={[styles.row, { gap: spacing.sm }]} accessibilityRole="header">
      <Icon name={icon} size={18} color={colors.textSecondary} />
      <Text style={[typography.label, { color: colors.textPrimary }]}>
        {title}
      </Text>
      {count !== undefined ? (
        <View
          style={[
            styles.count,
            {
              borderRadius: radius.pill,
              backgroundColor: colors.surfaceMuted,
              paddingHorizontal: spacing.sm,
            },
          ]}
        >
          <Text style={[typography.caption, { color: colors.textSecondary }]}>
            {count}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  count: {
    minWidth: 22,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
