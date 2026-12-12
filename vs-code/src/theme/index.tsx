import React, { createContext, useContext, useMemo } from 'react';
import { useColorScheme, useWindowDimensions } from 'react-native';
import { useSettings } from '../features/settings/store';
import { dark, light, type Palette, WIDE_BREAKPOINT } from './tokens';

export * from './tokens';

export interface Theme {
  dark: boolean;
  c: Palette;
}

const ThemeContext = createContext<Theme>({ dark: true, c: dark });

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const mode = useSettings(s => s.theme);
  const system = useColorScheme();
  const isDark = mode === 'system' ? system !== 'light' : mode === 'dark';
  const value = useMemo<Theme>(() => ({ dark: isDark, c: isDark ? dark : light }), [isDark]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);

/** Styles derived from the palette, recomputed only when the theme changes. */
export function useStyles<T>(factory: (t: Theme) => T): T {
  const theme = useTheme();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => factory(theme), [theme]);
}

/** True on tablets / landscape: side activity bar instead of bottom navigation. */
export function useIsWide(): boolean {
  const { width } = useWindowDimensions();
  return width >= WIDE_BREAKPOINT;
}
