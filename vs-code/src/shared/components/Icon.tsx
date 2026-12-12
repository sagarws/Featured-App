import React, { memo } from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';
import { useTheme } from '../../theme';
import { GLYPHS, type IconName } from './icons.generated';

export type { IconName };

interface Props {
  name: IconName;
  size?: number;
  color?: string;
  style?: StyleProp<TextStyle>;
}

/** A Codicon glyph (VS Code's icon font, bundled in assets/fonts/codicon.ttf). */
export const Icon = memo(function Icon({ name, size = 18, color, style }: Props) {
  const { c } = useTheme();
  return (
    <Text
      allowFontScaling={false}
      style={[{ fontFamily: 'codicon', fontSize: size, color: color ?? c.text, lineHeight: size + 2 }, style]}
      accessibilityElementsHidden
      importantForAccessibility="no">
      {String.fromCharCode(GLYPHS[name])}
    </Text>
  );
});
