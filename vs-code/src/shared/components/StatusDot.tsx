import React from 'react';
import { View } from 'react-native';
import { useTheme } from '../../theme';

export type DotStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error' | 'running' | 'exited';

/** Small colored status indicator with an accessible label. */
export function StatusDot({ status, size = 8 }: { status: DotStatus; size?: number }) {
  const { c } = useTheme();
  const color = {
    idle: c.textFaint,
    connecting: c.warning,
    reconnecting: c.warning,
    connected: c.success,
    running: c.success,
    error: c.danger,
    exited: c.textFaint,
  }[status];
  return (
    <View
      accessibilityLabel={status}
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, marginHorizontal: 4 }}
    />
  );
}
