import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { clampPercent } from "../shared/format";

export type MachineColors = PluginTheme["colors"];
export const board = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  spread: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  grow: { flex: 1, minWidth: 0 },
  text: { fontSize: 13, lineHeight: 17, fontVariant: ["tabular-nums"], includeFontPadding: false },
  muted: { fontSize: 12, lineHeight: 16 },
  caption: { fontSize: 11, lineHeight: 14 },
  title: { fontWeight: "700" },
});

export function BoardText({ colors, muted, style, children, lines }: {
  colors: MachineColors;
  muted?: boolean;
  style?: StyleProp<TextStyle>;
  children: React.ReactNode;
  lines?: number;
}) {
  return <Text numberOfLines={lines} style={[board.text, { color: muted ? colors.foregroundMuted : colors.foreground }, style]}>{children}</Text>;
}

export function BoardPage({ colors, compact, children }: { colors: MachineColors; compact: boolean; children: React.ReactNode }) {
  return <ScrollView style={{ flex: 1, backgroundColor: colors.surface0 }}
    contentContainerStyle={{ gap: 16, padding: compact ? 12 : 20, paddingBottom: 36 }}>{children}</ScrollView>;
}

export function BoardCard({ colors, style, children }: {
  colors: MachineColors; style?: StyleProp<ViewStyle>; children: React.ReactNode;
}) {
  return <View style={[{
    minWidth: 0, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border,
    backgroundColor: colors.surface1, padding: 16, gap: 10,
  }, style]}>{children}</View>;
}

export function BoardButton({ colors, label, icon, iconOnly, onPress, disabled, active, danger }: {
  colors: MachineColors; label: string; icon?: string; iconOnly?: boolean; onPress: () => void;
  disabled?: boolean; active?: boolean; danger?: boolean;
}) {
  const tint = danger ? colors.statusDanger : colors.foreground;
  return <Pressable accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{ disabled, selected: active }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => ({
      minHeight: 28, minWidth: 28, paddingHorizontal: iconOnly ? 5 : 10, borderRadius: 7,
      flexDirection: "row", gap: 5, alignItems: "center", justifyContent: "center",
      borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, opacity: disabled ? 0.5 : 1,
      backgroundColor: pressed || active ? colors.surface2 : colors.surface1,
    })}>
    {icon ? <Icon name={icon} size={13} color={tint} /> : null}
    {iconOnly ? null : <BoardText colors={colors} style={{ fontSize: 12, fontWeight: "600", color: tint }}>{label}</BoardText>}
  </Pressable>;
}

export function BoardToggle({ colors, label, checked, onPress }: {
  colors: MachineColors; label: string; checked: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={label} aria-checked={checked}
    accessibilityState={{ checked }} onPress={onPress}
    style={({ pressed }) => [board.row, { gap: 7, minHeight: 28, borderRadius: 7, borderWidth: StyleSheet.hairlineWidth,
      paddingHorizontal: 9, borderColor: colors.border, backgroundColor: pressed ? colors.surface2 : "transparent" }]}>
    <View style={{ width: 14, height: 14, alignItems: "center", justifyContent: "center", borderWidth: 1, borderRadius: 4,
      borderColor: checked ? colors.foreground : colors.border, backgroundColor: checked ? colors.foreground : "transparent" }}>
      {checked ? <Icon name="Check" size={10} color={colors.surface0} /> : null}
    </View>
    <BoardText colors={colors} style={{ fontSize: 12 }}>{label}</BoardText>
  </Pressable>;
}

export function BoardSearch({ colors, label, value, onChange, style }: {
  colors: MachineColors; label: string; value: string; onChange: (value: string) => void; style?: StyleProp<ViewStyle>;
}) {
  return <View style={[board.row, {
    paddingHorizontal: 9, minHeight: 30, minWidth: 115, borderRadius: 7, borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: colors.surface0, borderColor: colors.border,
  }, style]}>
    <Icon name="Search" size={13} color={colors.foregroundMuted} />
    <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={colors.foregroundMuted}
      value={value} onChangeText={onChange} autoCapitalize="none" autoCorrect={false}
      style={{ flex: 1, minWidth: 0, padding: 0, color: colors.foreground, fontSize: 12 }} />
  </View>;
}

export function BoardDot({ color, size = 8, square }: { color: string; size?: number; square?: boolean }) {
  return <View style={{ width: size, height: size, backgroundColor: color, borderRadius: square ? 2 : size / 2 }} />;
}

export function BoardBar({ colors, parts, height = 6 }: {
  colors: MachineColors; parts: readonly { value: number; color: string }[]; height?: number;
}) {
  return <View style={{ height, width: "100%", flexDirection: "row", overflow: "hidden", borderRadius: height / 2, backgroundColor: colors.surface2 }}>
    {parts.map((part, i) => <View key={i} style={{ width: `${clampPercent(part.value)}%`, backgroundColor: part.color }} />)}
  </View>;
}

export function BoardSegments<Key extends string>({ colors, value, options, onChange }: {
  colors: MachineColors; value: Key; options: readonly { key: Key; label: string; dot?: string }[]; onChange: (value: Key) => void;
}) {
  return <View accessibilityRole="radiogroup" style={[board.row, { gap: 2, padding: 2, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border, backgroundColor: colors.surface1, alignSelf: "flex-start" }]}>
    {options.map((option) => <Pressable key={option.key} accessibilityRole="radio" accessibilityLabel={option.label}
      aria-checked={option.key === value} accessibilityState={{ checked: option.key === value }}
      onPress={() => onChange(option.key)} style={({ pressed }) => [board.row, {
        gap: 5, paddingHorizontal: 8, minHeight: 24, borderRadius: 5,
        backgroundColor: pressed || option.key === value ? colors.surface2 : "transparent",
      }]}>
      {option.dot ? <BoardDot color={option.dot} size={6} /> : null}
      <BoardText colors={colors} muted={option.key !== value} style={{ fontSize: 12, fontWeight: "600" }}>{option.label}</BoardText>
    </Pressable>)}
  </View>;
}
