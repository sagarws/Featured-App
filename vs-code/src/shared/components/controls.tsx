import React, { forwardRef } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { font, radius, spacing, touch, useStyles, useTheme, type Theme } from '../../theme';
import { Icon, type IconName } from './Icon';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';

interface ButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  title: string;
  icon?: IconName;
  variant?: Variant;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}

export function Button({ title, icon, variant = 'primary', busy, disabled, style, compact, ...rest }: ButtonProps) {
  const { c } = useTheme();
  const s = useStyles(makeStyles);
  const bg = { primary: c.accent, secondary: c.surfaceAlt, danger: c.danger, ghost: 'transparent' }[variant];
  const fg = variant === 'primary' || variant === 'danger' ? c.accentText : c.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={disabled || busy}
      style={({ pressed }) => [
        s.button,
        compact && s.compact,
        { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.75 : 1 },
        variant === 'ghost' && s.ghost,
        style,
      ]}
      {...rest}>
      {busy ? <ActivityIndicator size="small" color={fg} /> : icon ? <Icon name={icon} size={16} color={fg} /> : null}
      <Text style={[s.buttonText, { color: fg }]} numberOfLines={1}>
        {title}
      </Text>
    </Pressable>
  );
}

interface IconButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  icon: IconName;
  label: string;
  size?: number;
  color?: string;
  active?: boolean;
  badge?: number | boolean;
  style?: StyleProp<ViewStyle>;
}

/** 44dp touch target around a glyph; `label` is announced and used as the long-press hint. */
export function IconButton({ icon, label, size = 20, color, active, badge, disabled, style, ...rest }: IconButtonProps) {
  const { c } = useTheme();
  const s = useStyles(makeStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      disabled={disabled}
      style={({ pressed }) => [s.iconButton, pressed && { backgroundColor: c.surfaceAlt }, disabled && { opacity: 0.35 }, style]}
      {...rest}>
      <Icon name={icon} size={size} color={color ?? (active ? c.text : c.textMuted)} />
      {badge ? (
        <View style={s.badge}>
          {typeof badge === 'number' ? <Text style={s.badgeText}>{badge > 99 ? '99+' : badge}</Text> : null}
        </View>
      ) : null}
    </Pressable>
  );
}

interface FieldProps extends TextInputProps {
  label?: string;
  error?: string | null;
  hint?: string;
  right?: React.ReactNode;
}

export const TextField = forwardRef<TextInput, FieldProps>(function TextField(
  { label, error, hint, right, style, multiline, ...rest },
  ref,
) {
  const { c } = useTheme();
  const s = useStyles(makeStyles);
  return (
    <View style={s.field}>
      {label ? <Text style={s.label}>{label}</Text> : null}
      <View style={[s.inputWrap, error ? { borderColor: c.danger } : null]}>
        <TextInput
          ref={ref}
          placeholderTextColor={c.textFaint}
          style={[s.input, multiline && s.multiline, style]}
          autoCorrect={false}
          autoCapitalize="none"
          multiline={multiline}
          selectionColor={c.accent}
          {...rest}
        />
        {right}
      </View>
      {error ? <Text style={s.error}>{error}</Text> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
});

export function ToggleRow({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  const { c } = useTheme();
  const s = useStyles(makeStyles);
  return (
    <Pressable style={s.row} onPress={() => onChange(!value)} accessibilityRole="switch" accessibilityState={{ checked: value }}>
      <View style={s.rowText}>
        <Text style={s.rowTitle}>{label}</Text>
        {hint ? <Text style={s.hint}>{hint}</Text> : null}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: c.accent, false: c.border }} thumbColor={c.accentText} />
    </Pressable>
  );
}

/** Segmented choice (e.g. theme). */
export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const { c } = useTheme();
  const s = useStyles(makeStyles);
  return (
    <View style={s.segmented}>
      {options.map(o => (
        <Pressable
          key={o.value}
          onPress={() => onChange(o.value)}
          accessibilityRole="button"
          accessibilityState={{ selected: o.value === value }}
          style={[s.segment, o.value === value && { backgroundColor: c.accent }]}>
          <Text style={[s.segmentText, o.value === value && { color: c.accentText }]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function SectionHeader({ title, right }: { title: string; right?: React.ReactNode }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.section}>
      <Text style={s.sectionText}>{title.toUpperCase()}</Text>
      {right}
    </View>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: IconName; title: string; body?: string; action?: React.ReactNode }) {
  const { c } = useTheme();
  const s = useStyles(makeStyles);
  return (
    <View style={s.empty}>
      <Icon name={icon} size={40} color={c.textFaint} />
      <Text style={s.emptyTitle}>{title}</Text>
      {body ? <Text style={s.emptyBody}>{body}</Text> : null}
      {action}
    </View>
  );
}

export function Banner({ kind, text, action }: { kind: 'error' | 'warning' | 'info'; text: string; action?: React.ReactNode }) {
  const { c } = useTheme();
  const s = useStyles(makeStyles);
  const color = kind === 'error' ? c.danger : kind === 'warning' ? c.warning : c.info;
  return (
    <View style={[s.banner, { borderLeftColor: color }]}>
      <Icon name={kind === 'error' ? 'error' : kind === 'warning' ? 'warning' : 'info'} size={16} color={color} />
      <Text style={s.bannerText}>{text}</Text>
      {action}
    </View>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    button: {
      minHeight: touch.min,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.md,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
    },
    compact: { minHeight: 36, paddingHorizontal: spacing.md },
    ghost: { borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
    buttonText: { fontSize: font.md, fontWeight: '600' },
    iconButton: {
      width: touch.min,
      height: touch.min,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.md,
    },
    badge: {
      position: 'absolute',
      top: 6,
      right: 4,
      minWidth: 16,
      height: 16,
      paddingHorizontal: 3,
      borderRadius: 8,
      backgroundColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeText: { color: c.accentText, fontSize: 10, fontWeight: '700' },
    field: { marginBottom: spacing.md },
    label: { color: c.textMuted, fontSize: font.sm, marginBottom: spacing.xs, fontWeight: '600' },
    inputWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: radius.md,
      backgroundColor: c.bg,
    },
    input: { flex: 1, minHeight: touch.min, paddingHorizontal: spacing.md, color: c.text, fontSize: font.md },
    multiline: { minHeight: 96, textAlignVertical: 'top', paddingTop: spacing.sm, fontFamily: font.mono, fontSize: font.sm },
    error: { color: c.danger, fontSize: font.sm, marginTop: spacing.xs },
    hint: { color: c.textMuted, fontSize: font.sm, marginTop: spacing.xxs },
    row: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingVertical: spacing.sm, gap: spacing.md },
    rowText: { flex: 1 },
    rowTitle: { color: c.text, fontSize: font.md },
    segmented: { flexDirection: 'row', backgroundColor: c.surfaceAlt, borderRadius: radius.md, padding: 3, gap: 3 },
    segment: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
    segmentText: { color: c.text, fontSize: font.sm, fontWeight: '600' },
    section: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingTop: spacing.lg,
      paddingBottom: spacing.xs,
    },
    sectionText: { color: c.textMuted, fontSize: font.xs, fontWeight: '700', letterSpacing: 0.6 },
    empty: { alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.sm, flexGrow: 1 },
    emptyTitle: { color: c.text, fontSize: font.lg, fontWeight: '600', textAlign: 'center' },
    emptyBody: { color: c.textMuted, fontSize: font.md, textAlign: 'center', lineHeight: 20 },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      padding: spacing.md,
      backgroundColor: c.surfaceAlt,
      borderLeftWidth: 3,
    },
    bannerText: { flex: 1, color: c.text, fontSize: font.sm, lineHeight: 18 },
  });
