import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { ScrollView, SettingsAction, SettingsCard } from "@getpaseo/plugin/client/ui";
import React, { useState } from "react";
import { Image, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { widgetSettings, type WidgetData, type WidgetSettings } from "./widget-model";
import { LayoutThumbnail } from "./widget-thumbnails";
import { MachineWidgetView } from "./widget-view";

const layouts = [
  { value: "meters", label: "Meters", hint: "Exact numbers, one row per resource. Best for many GPUs." },
  { value: "history", label: "History", hint: "Last 60 s for every resource. Shows trends at a glance." },
  { value: "rings", label: "Rings", hint: "Smallest. Tap a ring to see what loads it." },
] as const;
const graphics = [
  { value: "all", label: "All" },
  { value: "busiest", label: "Busiest only" },
  { value: "hide", label: "Hide" },
] as const;
const gpuHints = {
  all: "Every detected GPU gets its own row.",
  busiest: "Only the most loaded GPU is shown.",
  hide: "GPU rows disappear; the widget gets shorter.",
};
const rates = [
  { value: "1", label: "1 s" },
  { value: "2", label: "2 s" },
  { value: "5", label: "5 s" },
] as const;

// The sample values and process names from the supplied design.
const GB = 1024 ** 3;
const MB = 1024 ** 2;
const cpuHistory = [8, 9, 12, 20, 28, 34, 31, 36, 40, 37, 39, 38];
const sample: WidgetData = {
  hostname: "Mac mini",
  online: "live",
  cores: 8,
  load: 1.64,
  cpu: { value: 38, series: cpuHistory },
  ownerHistory: [1.9, 0.3, 0.6, 0.2].map((cores) => cpuHistory.map((percent) => percent * cores / 3)),
  memory: { value: 34, series: [33, 33, 33, 34, 34, 34, 33, 34, 34, 34, 34, 34] },
  ram: { used: 5.4 * GB, total: 16 * GB, app: 4.9 * GB, wired: 0.5 * GB, swap: 2.7 * GB },
  disk: 34,
  battery: { percent: 100, ac: true },
  gpus: [
    { id: "gpu:sample0", label: "GPU 0", name: "RTX 3090", usagePercent: 87, temperatureC: 71,
      memory: { kind: "vram", usedBytes: 18.2 * GB, totalBytes: 24 * GB }, power: { scope: "board", watts: 312 },
      series: [40, 55, 62, 70, 78, 84, 80, 86, 88, 85, 87, 87] },
    { id: "gpu:sample1", label: "GPU 1", name: "RTX 3090", usagePercent: 64, temperatureC: 66,
      memory: { kind: "vram", usedBytes: 11 * GB, totalBytes: 24 * GB }, power: { scope: "board", watts: 248 },
      series: [10, 12, 30, 45, 50, 58, 61, 60, 66, 63, 62, 64] },
  ],
  processes: [
    { pid: 1, name: "node · claude-agent", cpuPercent: 142, memoryBytes: 1.2 * GB },
    { pid: 2, name: "fseventsd", cpuPercent: 35, memoryBytes: 7.2 * MB },
    { pid: 3, name: "Finder", cpuPercent: 9, memoryBytes: 24.3 * MB },
  ],
  processKinds: { 1: "agent", 2: "system", 3: "system" },
  gpuProcesses: {
    "gpu:sample0": [
      { name: "blender", vram: "14.1 GB", gpu: "81%" },
      { name: "python · comfyui", vram: "3.8 GB", gpu: "6%" },
      { name: "Xorg", vram: "0.3 GB", gpu: "0%" },
    ],
    "gpu:sample1": [{ name: "python · train.py", vram: "10.6 GB", gpu: "64%" }],
  },
  owners: {
    collectedAt: "2026-01-01T00:00:00Z",
    totalPercent: 300,
    notes: [],
    groups: [
      { id: "example", kind: "agent", label: "Agent", detail: null, cpuPercent: 190, processCount: 2, top: [] },
      { id: "idle", kind: "agent", label: "Idle agent", detail: null, cpuPercent: 0, processCount: 1, top: [] },
      { id: "paseo", kind: "paseo", label: "Paseo", detail: null, cpuPercent: 30, processCount: 1, top: [] },
      { id: "system", kind: "system", label: "macOS", detail: null, cpuPercent: 60, processCount: 5, top: [] },
      { id: "other", kind: "other", label: "Other", detail: null, cpuPercent: 20, processCount: 3, top: [] },
    ],
  },
};
const memoryProcesses: WidgetData["processes"] = [
  { pid: 1, name: "node · claude-agent", cpuPercent: 142, memoryBytes: 1.2 * GB },
  { pid: 4, name: "Paseo", cpuPercent: 4, memoryBytes: 640 * MB },
  { pid: 5, name: "Safari", cpuPercent: 1, memoryBytes: 512 * MB },
];

type Colors = PluginSurfaceProps["theme"]["colors"];
const styles = StyleSheet.create({
  section: { gap: 10 },
  heading: { fontSize: 13, fontWeight: "600" },
  hint: { fontSize: 12, lineHeight: 16 },
});

function WidgetOptions<Value extends string>({ options, value, onChange, disabled, colors, label }: {
  options: readonly { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
  disabled: boolean;
  colors: Colors;
  label: string;
}) {
  return <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{
    flexDirection: "row", flexWrap: "wrap", gap: 2, padding: 3, borderRadius: 9,
    alignSelf: "flex-start", backgroundColor: colors.surface1, borderWidth: 1, borderColor: colors.border,
  }}>
    {options.map((option) => <Pressable key={option.value} accessibilityRole="radio" aria-checked={option.value === value}
      accessibilityState={{ checked: option.value === value, disabled }} disabled={disabled}
      onPress={() => onChange(option.value)} style={({ pressed }) => ({
        height: 28, paddingHorizontal: 12, justifyContent: "center", borderRadius: 7,
        backgroundColor: pressed || option.value === value ? colors.surface2 : "transparent",
      })}>
      <Text style={{ color: option.value === value ? colors.foreground : colors.foregroundMuted,
        fontSize: 12, fontWeight: option.value === value ? "600" : "500" }}>{option.label}</Text>
    </Pressable>)}
  </View>;
}

function PreviewBackground({ colors }: { colors: Colors }) {
  if (Platform.OS !== "web") return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="28.284" height="28.284"><path d="M-14.142 14.142L14.142 -14.142M0 28.284L28.284 0M14.142 42.426L42.426 14.142" stroke="${colors.surface2}" stroke-width="10" opacity=".3"/></svg>`;
  return <Image accessible={false} resizeMode="repeat" style={StyleSheet.absoluteFill}
    source={{ uri: `data:image/svg+xml,${encodeURIComponent(svg)}` }} />;
}

function WidgetPreview({ theme, values }: { theme: PluginSurfaceProps["theme"]; values: WidgetSettings }) {
  const [selected, setSelected] = useState("cpu");
  return <MachineWidgetView preview theme={theme} settings={values} onSelect={setSelected}
    data={selected === "memory" ? { ...sample, processes: memoryProcesses } : sample} />;
}

export function MachineWidgetSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(widgetSettings);
  const colors = theme.colors;
  const heading = [styles.heading, { color: colors.foreground }];
  const hint = [styles.hint, { color: colors.foregroundMuted }];
  if (settings.status !== "ready") {
    const invalid = settings.status === "invalid";
    return <View style={{ padding: 32 }}>
      {settings.status === "loading" ? <Text style={hint}>Loading widget settings…</Text>
        : <SettingsCard><SettingsAction label={settings.saveError ?? settings.error} actionLabel={invalid ? "Reset settings" : "Retry"}
          disabled={settings.saving} onPress={() => { void (invalid ? settings.reset() : settings.reload()); }} /></SettingsCard>}
    </View>;
  }

  const { values, revision, saving, saveError } = settings;
  const save = (patch: Partial<WidgetSettings>) => { void settings.save({ ...values, ...patch }, revision); };
  return <ScrollView contentContainerStyle={{
    minHeight: 560, padding: 32, backgroundColor: colors.surface0, flexDirection: "row",
    flexWrap: "wrap", gap: 32, alignItems: "flex-start",
  }}>
    <View style={{ flexBasis: 400, flexGrow: 999, flexShrink: 1, maxWidth: "100%", gap: 28 }}>
      <View style={{ gap: 4 }}>
        <Text style={hint}>Plugins / Machine</Text>
        <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: "600", letterSpacing: -0.22, color: colors.foreground }}>Machine widget</Text>
      </View>
      <View style={styles.section}>
        <Text style={heading}>Layout</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Layout" style={{ flexDirection: "row", gap: 10 }}>
          {layouts.map((option) => {
            const active = option.value === values.layout;
            return <Pressable key={option.value} accessibilityRole="radio" aria-checked={active}
              accessibilityLabel={option.label} accessibilityHint={option.hint}
              accessibilityState={{ checked: active, disabled: saving }} disabled={saving}
              onPress={() => save({ layout: option.value })} style={({ pressed }) => ({
                flex: 1, minWidth: 0, gap: 6, padding: 8, paddingBottom: 10, borderRadius: 12, borderWidth: 1.5,
                borderColor: active ? colors.foreground : pressed ? colors.foregroundMuted : colors.border,
                backgroundColor: active ? colors.surface1 : "transparent",
              })}>
              <LayoutThumbnail layout={option.value} active={active} colors={colors} />
              <Text style={heading}>{option.label}</Text>
              <Text style={hint}>{option.hint}</Text>
            </Pressable>;
          })}
        </View>
      </View>
      <View style={styles.section}>
        <Text style={heading}>GPUs in the widget</Text>
        <WidgetOptions label="GPUs in the widget" colors={colors} value={values.gpu} options={graphics}
          disabled={saving} onChange={(gpu) => save({ gpu })} />
        <Text style={hint}>{gpuHints[values.gpu]}</Text>
      </View>
      <View style={styles.section}>
        <Text style={heading}>Refresh every</Text>
        <WidgetOptions label="Refresh interval" colors={colors} value={values.refresh} options={rates}
          disabled={saving} onChange={(refresh) => save({ refresh })} />
      </View>
      {saveError ? <SettingsCard><SettingsAction label={saveError} actionLabel="Reload settings"
        onPress={() => void settings.reload()} /></SettingsCard> : null}
    </View>
    <View style={{ flexBasis: 380, flexGrow: 1, flexShrink: 1, maxWidth: "100%", gap: 10 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap" }}>
        <Text style={heading}>Live preview</Text>
        <Text style={hint}>Sample data · 2 GPUs detected</Text>
      </View>
      <View style={{ minHeight: 470, padding: 20, alignItems: "center", overflow: "hidden",
        borderWidth: 1, borderColor: colors.border, borderRadius: 14, backgroundColor: colors.surface1 }}>
        <PreviewBackground colors={colors} />
        <View testID="machine-widget-settings-preview" style={{ width: 340, maxWidth: "100%" }}>
          <WidgetPreview key={`${values.layout}-${values.gpu}`} theme={theme} values={values} />
        </View>
      </View>
    </View>
  </ScrollView>;
}
