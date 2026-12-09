import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import React, { useEffect, useState } from "react";
import { Image, Platform, Pressable, StyleSheet, Text, View, type TextProps } from "react-native";
import { summarizeOwners } from "../shared/attribution";
import { clampPercent, formatBytes, formatLoad, formatPercent } from "../shared/format";
import { compactGpuName, displayedGpus, type WidgetData, type WidgetGpu, type WidgetSettings } from "./widget-model";

type Theme = PluginHostProps["theme"];
type Colors = Theme["colors"];
type Segment = { label: string; value: string; percent: number; color: string };
type ProcessRow = { name: string; main: string; side: string; color: string; dot?: string };

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  baseline: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  grow: { flex: 1, minWidth: 0 },
  right: { marginLeft: "auto", textAlign: "right", flexShrink: 1 },
  text: {
    fontSize: 11, lineHeight: 13, fontVariant: ["tabular-nums"], includeFontPadding: false,
    fontFamily: Platform.OS === "web" ? "-apple-system, 'SF Pro Text', system-ui, sans-serif" : undefined,
  },
  big: { fontSize: 20, lineHeight: 20, fontWeight: "600" },
  ringButton: { flex: 1, minWidth: 52, paddingTop: 8, paddingBottom: 6, alignItems: "center", gap: 4, borderRadius: 10, borderWidth: 1 },
  dot: { borderRadius: 7 },
});

function Type({ style, ...props }: TextProps) {
  return <Text {...props} style={[styles.text, style]} />;
}

function fillColor(colors: Colors, value: number | null, offline: boolean) {
  return offline ? colors.foregroundMuted : (value ?? 0) >= 95 ? colors.statusDanger
    : (value ?? 0) >= 80 ? colors.statusWarning : colors.foreground;
}

function temperatureColor(colors: Colors, temperature: number | null) {
  return (temperature ?? 0) >= 80 ? colors.statusDanger : (temperature ?? 0) >= 70 ? colors.statusWarning : colors.foregroundMuted;
}

function formatPair(used: number | null, total: number | null, separator: string) {
  if (used === null) return total === null ? "—" : formatBytes(total).replace(/\.0 /, " ");
  if (total === null) return formatBytes(used);
  const usedLabel = formatBytes(used);
  const totalLabel = formatBytes(total).replace(/\.0 /, " ");
  const unit = totalLabel.match(/ [A-Z]+$/)?.[0];
  return [unit && usedLabel.endsWith(unit) ? usedLabel.slice(0, -unit.length) : usedLabel, totalLabel].join(separator);
}

function SegmentBar({ segments, height, colors, gap = 1 }: {
  segments: readonly Pick<Segment, "color" | "percent">[];
  height: number;
  colors: Colors;
  gap?: number;
}) {
  return <View style={{ height, borderRadius: height / 2, backgroundColor: colors.surface2, overflow: "hidden", flexDirection: "row", gap }}>
    {segments.filter((segment) => segment.percent > 0).map((segment, index) => (
      <View key={index} style={{ width: `${clampPercent(segment.percent)}%`, backgroundColor: segment.color }} />
    ))}
  </View>;
}

function SegmentLegend({ segments, colors, gap = 8, stacked = false }: {
  segments: readonly Segment[];
  colors: Colors;
  gap?: number;
  stacked?: boolean;
}) {
  if (stacked) return <View style={[styles.row, { gap }]}>
    {segments.map((segment) => <View key={segment.label} style={[styles.grow, { gap: 0 }]}>
      <Type numberOfLines={1} style={{ color: colors.foregroundMuted }}>
        <Text style={{ color: segment.color }}>■</Text> {segment.label}
      </Type>
      <Type numberOfLines={1} style={{ color: colors.foreground, fontWeight: "500" }}>{segment.value}</Type>
    </View>)}
  </View>;
  return <View style={[styles.row, { gap }]}>
    {segments.map((segment) => <Type key={segment.label} numberOfLines={1} style={{ color: colors.foregroundMuted, flexShrink: 1 }}>
      <Text style={{ color: segment.color }}>■</Text> {segment.label} <Text style={{ color: colors.foreground, fontWeight: "500" }}>{segment.value}</Text>
    </Type>)}
  </View>;
}

export type PlotLayer = { color: string; sample: readonly (number | null)[]; line?: boolean };

function chartPaths(layers: readonly PlotLayer[], height: number) {
  const baseline = layers[0]?.sample.map(() => 0) ?? [];
  const x = (index: number) => (120 * index / Math.max(1, baseline.length - 1)).toFixed(1);
  const y = (value: number) => (height - clampPercent(value) * (height - 2) / 100).toFixed(1);
  return layers.map((layer) => {
    const groups: { upper: string[]; lower: string[] }[] = [];
    let group: (typeof groups)[number] | undefined;
    layer.sample.forEach((sample, index) => {
      if (sample === null) {
        group = undefined;
        return;
      }
      if (!group) {
        group = { upper: [], lower: [] };
        groups.push(group);
      }
      const previous = baseline[index];
      baseline[index] += sample;
      group.upper.push(`${x(index)},${y(baseline[index])}`);
      group.lower.unshift(`${x(index)},${y(previous)}`);
    });
    return groups.map(({ upper, lower }) => {
      if (upper.length === 1) {
        const [left, top] = upper[0].split(",");
        return `<circle cx="${left}" cy="${top}" r="1" fill="${layer.color}" />`;
      }
      const edge = `M${upper.join(" L")}`;
      return `<path d="${edge} L${lower.join(" L")} Z" fill="${layer.color}" fill-opacity="${layer.line ? 0.18 : 1}" />`
        + (layer.line ? `<path d="${edge}" fill="none" stroke="${layer.color}" stroke-width="1.5" vector-effect="non-scaling-stroke" />` : "");
    }).join("");
  }).join("");
}

export function AreaChart({ layers, height }: { layers: readonly PlotLayer[]; height: number }) {
  if (Platform.OS === "web") {
    const path = chartPaths(layers, height);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="${height}" viewBox="0 0 120 ${height}" preserveAspectRatio="none">${path}</svg>`;
    return <Image accessible={false} resizeMode="stretch" style={{ width: "100%", height }}
      source={{ uri: `data:image/svg+xml,${encodeURIComponent(svg)}` }} />;
  }

  return <View style={{ height, flexDirection: "row", alignItems: "flex-end" }}>
    {layers[0]?.sample.map((_, index) => <View key={index} style={{ flex: 1, height, justifyContent: "flex-end", flexDirection: "column-reverse" }}>
      {layers.map((layer, layerIndex) => {
        const value = layer.sample[index];
        return value === null ? null : <View key={layerIndex}
          style={{ height: height * clampPercent(value) / 100, backgroundColor: layer.color, opacity: layer.line ? 0.3 : 1 }} />;
      })}
    </View>)}
  </View>;
}

function Ring({ value, color, label, active, offline, colors, onPress }: {
  value: number | null;
  color: string;
  label: string;
  active: boolean;
  offline: boolean;
  colors: Colors;
  onPress: () => void;
}) {
  const arc = (138.23 * clampPercent(value === null ? null : Math.round(value)) / 100).toFixed(1);
  const svg = `<svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="22" fill="none" stroke="${colors.surface2}" stroke-width="5" />`
    + `<circle cx="26" cy="26" r="22" fill="none" stroke="${(value ?? 0) >= 95 && !offline ? colors.statusDanger : color}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${arc} 138.23" transform="rotate(-90 26 26)" /></svg>`;
  return <Pressable accessibilityRole="tab" accessibilityLabel={label} aria-selected={active}
    accessibilityState={{ selected: active }} onPress={onPress} style={({ pressed }) => [styles.ringButton, {
      borderColor: active ? colors.border : "transparent",
      backgroundColor: active || pressed ? colors.surface1 : "transparent",
    }]}>
    <View style={{ width: 52, height: 52, alignItems: "center", justifyContent: "center" }}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Icon icon={{ svg }} size={52} />
      </View>
      <Type style={{ fontSize: 13, lineHeight: 16, fontWeight: "600", color: fillColor(colors, value, offline) }}>{formatPercent(value)}</Type>
    </View>
    <Type style={{ fontWeight: "600", color: active ? color : colors.foregroundMuted }}>{label}</Type>
  </Pressable>;
}

function TopProcesses({ layout, rows, columns, idle, empty, colors }: {
  layout: WidgetSettings["layout"];
  rows: readonly ProcessRow[];
  columns: readonly [string, string];
  idle: number;
  empty?: string;
  colors: Colors;
}) {
  const meters = layout === "meters";
  const widths = meters ? [52, 60] : layout === "history" ? [48, 56] : [56, 56];
  return <View style={{
    gap: meters ? 2 : 0, paddingHorizontal: meters ? 0 : layout === "history" ? 10 : 2,
    paddingVertical: layout === "history" ? 6 : 0, borderRadius: 10,
    backgroundColor: layout === "history" ? colors.surface1 : "transparent",
  }}>
    <View style={[styles.baseline, { height: 18 }]}>
      {meters ? <View style={{ width: 8 }} /> : null}
      <Type style={[styles.grow, { color: colors.foreground, fontWeight: "600" }]}>Top processes</Type>
      {columns.map((title, index) => <Type key={title} style={{
        width: widths[index], textAlign: "right", color: colors.foregroundMuted,
      }}>{title}</Type>)}
    </View>
    {rows.map((row, index) => <View key={index} style={[styles.row, { height: 22 }]}>
      {meters ? <View style={{ width: 8 }}><View style={[styles.dot, { width: 6, height: 6, backgroundColor: row.dot }]} /></View> : null}
      <Type numberOfLines={1} style={[styles.grow, { fontSize: 12, lineHeight: 15, color: colors.foreground }]}>{row.name}</Type>
      <Type style={{ width: widths[0], textAlign: "right", fontSize: 12, color: row.color }}>{row.main}</Type>
      <Type style={{ width: widths[1], textAlign: "right", fontSize: 12, color: colors.foregroundMuted }}>{row.side}</Type>
    </View>)}
    {empty ? <Type style={{ fontSize: 12, lineHeight: 22, color: colors.foregroundMuted }}>{empty}</Type> : null}
    {idle > 0 ? <Type style={{ paddingLeft: meters ? 16 : 0, lineHeight: 16, color: colors.foregroundMuted }}>
      {idle} idle {idle === 1 ? "agent still holds" : "agents still hold"} processes
    </Type> : null}
  </View>;
}

const openIcon = { svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>' };

function WidgetIconButton({ icon, label, colors, onPress }: {
  icon: string | { svg: string };
  label: string;
  colors: Colors;
  onPress?: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={!onPress}
    style={({ pressed }) => ({
      width: 30, height: 30, borderRadius: 8, borderWidth: 1,
      borderColor: colors.border, backgroundColor: pressed ? colors.surface2 : colors.surface1,
      alignItems: "center", justifyContent: "center",
    })}>
    <Icon icon={icon} size={14} color={colors.foreground} />
  </Pressable>;
}

export function WidgetSettingsButton({ colors, onPress }: { colors: Colors; onPress?: () => void }) {
  return <WidgetIconButton icon="Settings" label="Machine widget settings" colors={colors} onPress={onPress} />;
}

function Footer({ data, colors, meters, onOpen, onSettings, preview }: {
  data: WidgetData;
  colors: Colors;
  meters: boolean;
  onOpen?: () => void;
  onSettings?: () => void;
  preview: boolean;
}) {
  return <View style={[styles.row, { gap: 12, paddingHorizontal: meters ? 0 : 2 }]}>
    <View style={[styles.row, { gap: 6 }]}>
      <Type style={{ color: colors.foregroundMuted }}>Disk</Type>
      {meters ? <View style={{ width: 36 }}><SegmentBar colors={colors} height={4} segments={[{ percent: data.disk ?? 0, color: colors.foregroundMuted }]} /></View> : null}
      <Type style={{ color: colors.foreground, fontWeight: "500" }}>{formatPercent(data.disk)}</Type>
    </View>
    {data.battery ? <View style={[styles.row, { gap: 4 }]}>
      {meters ? <Icon name="Zap" size={12} color={colors.foregroundMuted} /> : <Type style={{ color: colors.foregroundMuted }}>Battery</Type>}
      <Type style={{ color: colors.foreground, fontWeight: "500" }}>{formatPercent(data.battery.percent)}</Type>
      {data.battery.ac ? <Type style={{ color: colors.foregroundMuted }}>{meters ? "AC" : "· AC"}</Type> : null}
    </View> : null}
    <View style={[styles.row, { marginLeft: "auto", gap: 6 }]}>
      {onSettings || preview ? <WidgetSettingsButton colors={colors} onPress={onSettings} /> : null}
      <WidgetIconButton icon={openIcon} label="Open Machine" colors={colors} onPress={onOpen} />
    </View>
  </View>;
}

export function MachineWidgetView({ theme, data, settings, onSelect, onOpen, onSettings, preview = false }: {
  theme: Theme;
  data: WidgetData;
  settings: WidgetSettings;
  onSelect?: (key: string) => void;
  onOpen?: () => void;
  onSettings?: () => void;
  preview?: boolean;
}) {
  const colors = theme.colors;
  const [selection, setSelection] = useState("cpu");
  const { layout } = settings;
  const meters = layout === "meters";
  const offline = data.online === "offline";
  const high = (data.cpu.value ?? 0) >= 95;
  const color = (value: string) => offline ? colors.foregroundMuted : value;
  const cpuColor = color(colors.accent);
  const memColor = color(colors.statusWarning);
  const gpuColor = color(colors.statusSuccess);
  const cpuValue = formatPercent(data.cpu.value);
  const memValue = formatPercent(data.memory.value);
  const load = formatLoad(data.load);
  const usedCores = (((data.cpu.value ?? 0) / 100) * data.cores).toFixed(1);
  const coreUse = data.cores ? `${usedCores} of ${data.cores} cores` : "—";
  const ownerSummary = data.owners ? summarizeOwners(data.owners.groups) : null;
  const ownerColors = [cpuColor, memColor, color(colors.statusSuccess), colors.foregroundMuted];
  const owners: Segment[] = ownerSummary?.segments.map((segment, index) => ({
    label: segment.label, value: (segment.cpuPercent / 100).toFixed(1), color: ownerColors[index],
    percent: data.cores ? segment.cpuPercent / data.cores : 0,
  })) ?? [];
  const cpuSegments = owners.length ? owners : [{ percent: data.cpu.value ?? 0, color: cpuColor }];
  const ram = data.ram;
  const ramUse = ram ? formatPair(ram.used, ram.total, " / ") : "—";
  const swap = ram ? formatBytes(ram.swap) : "—";
  const swapColor = (ram?.swap ?? 0) >= 8 * 1024 ** 3 ? colors.statusDanger
    : (ram?.swap ?? 0) >= 2 * 1024 ** 3 ? colors.statusWarning : colors.foregroundMuted;
  const memSegments: Segment[] = ram?.total ? [
    { label: "App", value: formatBytes(ram.app), percent: ram.app * 100 / ram.total, color: memColor },
    { label: "Wired", value: formatBytes(ram.wired), percent: ram.wired * 100 / ram.total, color: colors.foregroundMuted },
  ].filter((segment) => segment.percent > 0) : [];
  const gpus = displayedGpus(data.gpus, settings.gpu);
  const gpuReadings = gpus.flatMap((gpu) => gpu.usagePercent === null ? [] : [gpu.usagePercent]);
  const gpuAverage = gpuReadings.length ? formatPercent(gpuReadings.reduce((sum, value) => sum + value, 0) / gpuReadings.length) : "—";
  const selectedGpu = layout === "rings" ? gpus.find((gpu) => selection === gpu.id) : undefined;
  const selectedMem = layout === "rings" && selection === "memory";
  const selectedKey = selectedGpu?.id ?? (selectedMem ? "memory" : "cpu");
  useEffect(() => {
    if (layout === "rings" && selection !== selectedKey) {
      setSelection(selectedKey);
      onSelect?.(selectedKey);
    }
  }, [layout, selection, selectedKey, onSelect]);
  const groupColors = { agent: cpuColor, paseo: memColor, system: color(colors.statusSuccess), other: colors.foregroundMuted };
  const processKinds = new Map(data.owners?.groups.flatMap((group) => group.top.map((process) => [process.pid, group.kind] as const)) ?? []);
  const rows = (data.processes ?? []).map((process): ProcessRow => {
    const kind = data.processKinds?.[process.pid] ?? processKinds.get(process.pid) ?? "other";
    const cpu = formatPercent(process.cpuPercent);
    const memory = formatBytes(process.memoryBytes);
    return {
      name: process.name, main: selectedMem ? memory : cpu, side: selectedMem ? cpu : memory,
      color: meters ? fillColor(colors, data.cores ? process.cpuPercent / data.cores : null, offline)
        : layout === "history" ? groupColors[kind] : selectedMem ? memColor : cpuColor,
      dot: groupColors[kind],
    };
  });

  const select = (key: string) => { setSelection(key); onSelect?.(key); };
  const gpuUsed = (gpu: WidgetGpu) => formatPair(gpu.memory?.usedBytes ?? null, gpu.memory?.totalBytes ?? null, "/");
  const gpuFill = (gpu: WidgetGpu) => gpu.memory?.totalBytes ? (gpu.memory.usedBytes ?? 0) * 100 / gpu.memory.totalBytes : 0;
  const gpuTemp = (gpu: WidgetGpu) => gpu.temperatureC === null ? "—" : `${Math.round(gpu.temperatureC)}°`;
  const rightText = offline && data.lastSeen ? data.lastSeen
    : layout === "history" ? "last 60 s" : data.cores ? `load ${load} · ${data.cores} cores` : "";
  const foreground = offline ? colors.foregroundMuted : colors.foreground;

  function reading(label: string, value: number | null, tint: string, detail: React.ReactNode) {
    return <View style={styles.baseline}>
      <Type style={{ color: tint, fontWeight: "600", width: meters ? 34 : undefined }}>{label}</Type>
      <Type style={[styles.big, { color: fillColor(colors, value, offline) }]}>{formatPercent(value)}</Type>
      <Type numberOfLines={1} style={[styles.right, { color: colors.foregroundMuted }]}>{detail}</Type>
    </View>;
  }

  const historyTiles = [
    { label: "MEM", name: "Memory", value: data.memory.value, tint: memColor, series: data.memory.series,
      bar: ram?.total ? (ram.swap * 100 / ram.total) : 0, barColor: color(swapColor),
      left: "swap", right: swap, rightColor: swapColor },
    ...gpus.map((gpu) => ({ label: gpu.label, name: gpu.name, value: gpu.usagePercent, tint: gpuColor, series: gpu.series,
      bar: gpuFill(gpu), barColor: gpuFill(gpu) >= 95 ? colors.statusDanger : gpuColor,
      left: gpuUsed(gpu), right: gpuTemp(gpu), rightColor: temperatureColor(colors, gpu.temperatureC) })),
  ];
  const cols = Math.min(3, historyTiles.length);
  const rings = [
    { key: "cpu", label: "CPU", value: data.cpu.value, color: cpuColor },
    { key: "memory", label: "MEM", value: data.memory.value, color: memColor },
    ...gpus.map((gpu) => ({ key: gpu.id, label: gpu.label, value: gpu.usagePercent, color: gpuColor })),
  ];
  const detailTitle = selectedGpu ? `${selectedGpu.label} · ${compactGpuName(selectedGpu.name)} · ${formatPercent(selectedGpu.usagePercent)}`
    : selectedMem ? `Memory · ${memValue}` : `CPU · ${cpuValue}`;
  const detailMeta = selectedGpu ? [selectedGpu.temperatureC === null ? null : gpuTemp(selectedGpu),
    selectedGpu.power ? `${Math.round(selectedGpu.power.watts)} W` : null].filter(Boolean).join(" · ")
    : selectedMem ? `${ramUse} · swap ${swap}` : `${coreUse} · load ${load}`;
  const detailSegments = selectedGpu ? [{
    label: selectedGpu.memory?.kind === "unified" ? "Unified memory" : "VRAM",
    value: formatPair(selectedGpu.memory?.usedBytes ?? null, selectedGpu.memory?.totalBytes ?? null, " / "),
    percent: gpuFill(selectedGpu), color: gpuFill(selectedGpu) >= 95 ? colors.statusDanger : gpuColor,
  }] : selectedMem ? memSegments : cpuSegments;
  const gpuRows = selectedGpu ? data.gpuProcesses?.[selectedGpu.id] : undefined;

  return <View testID="machine-widget-view" style={{
    backgroundColor: colors.surface0, borderColor: colors.border, borderRadius: 14, borderWidth: preview ? 1 : 0,
    paddingHorizontal: meters ? 14 : 12, paddingTop: meters ? 14 : 12, paddingBottom: 12, gap: meters ? 12 : 10,
  }}>
    <View style={[styles.baseline, { justifyContent: "space-between", paddingHorizontal: meters ? 0 : 2 }]}>
      <View style={[styles.row, styles.grow, { gap: 6 }]}>
        <View style={[styles.dot, { width: 7, height: 7, backgroundColor: offline ? colors.foregroundMuted : high ? colors.statusDanger : colors.statusSuccess }]} />
        <Type numberOfLines={1} style={{ color: foreground, fontSize: 13, lineHeight: 16, fontWeight: "600", flexShrink: 1 }}>{data.hostname}</Type>
        {offline || high ? <Type style={{ color: offline ? colors.foregroundMuted : colors.statusDanger, fontWeight: "600" }}>
          {offline ? "Offline" : "High load"}
        </Type> : null}
      </View>
      <Type numberOfLines={1} style={{ color: colors.foregroundMuted, flexShrink: 1 }}>{rightText}</Type>
    </View>

    {meters ? <>
      <View style={{ gap: 6 }}>
        {reading("CPU", data.cpu.value, cpuColor, coreUse)}
        <SegmentBar segments={cpuSegments} colors={colors} height={8} />
        <SegmentLegend segments={owners} colors={colors} gap={10} />
      </View>
      <View style={{ gap: 6 }}>
        {reading("MEM", data.memory.value, memColor, <>{ramUse} · swap <Text style={{ color: swapColor }}>{swap}</Text></>)}
        <SegmentBar segments={memSegments} colors={colors} height={8} />
      </View>
      {gpus.length ? <View style={{ gap: 4 }}>
        <View style={[styles.baseline, { marginBottom: 2 }]}>
          <Type style={{ color: gpuColor, width: 34, fontWeight: "600" }}>GPU</Type>
          {gpus.length > 1 ? <Type style={{ color: colors.foregroundMuted }}>{gpus.length} devices · avg {gpuAverage}</Type> : null}
        </View>
        {gpus.map((gpu) => <View key={gpu.id} style={[styles.row, { height: 22 }]}>
          <Type style={{ width: 14, color: colors.foregroundMuted }}>{gpu.label.replace("GPU ", "")}</Type>
          <Type accessibilityLabel={gpu.name} numberOfLines={1} style={[styles.grow, { fontSize: 12, color: foreground }]}>{compactGpuName(gpu.name)}</Type>
          <View style={{ width: 56 }}><SegmentBar colors={colors} height={6} gap={0} segments={[{
            color: (gpu.usagePercent ?? 0) >= 95 ? colors.statusDanger : gpuColor, percent: gpu.usagePercent ?? 0,
          }]} /></View>
          <Type style={{ width: 30, textAlign: "right", color: fillColor(colors, gpu.usagePercent, offline) }}>{formatPercent(gpu.usagePercent)}</Type>
          <Type numberOfLines={1} style={{ width: 64, textAlign: "right", color: gpuFill(gpu) >= 95 ? colors.statusDanger : colors.foregroundMuted }}>{gpuUsed(gpu)}</Type>
          <Type style={{ width: 30, textAlign: "right", color: temperatureColor(colors, gpu.temperatureC) }}>{gpuTemp(gpu)}</Type>
        </View>)}
      </View> : null}
      <View style={{ height: 1, backgroundColor: colors.border }} />
    </> : null}

    {layout === "history" ? <>
      <View style={{ backgroundColor: colors.surface1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9, gap: 6 }}>
        {reading("CPU", data.cpu.value, cpuColor, `${coreUse} · load ${load}`)}
        <AreaChart height={34} layers={data.ownerHistory?.some((item) => item.some((value) => value !== null))
          ? data.ownerHistory.map((sample, index) => ({ sample, color: ownerColors[index] }))
          : [{ sample: data.cpu.series, color: cpuColor }]} />
        <SegmentLegend segments={owners} colors={colors} stacked />
      </View>
      <View style={{ gap: 6 }}>
        {Array.from({ length: Math.ceil(historyTiles.length / cols) }, (_, rowIndex) => <View key={rowIndex} style={{ flexDirection: "row", gap: 6 }}>
          {Array.from({ length: cols }, (_, column) => {
            const tile = historyTiles[rowIndex * cols + column];
            return !tile ? <View key={column} style={styles.grow} /> : <View key={column} accessibilityLabel={tile.name}
              style={[styles.grow, { backgroundColor: colors.surface1, borderRadius: 10, paddingHorizontal: 10, paddingTop: 9, paddingBottom: 8, gap: 4 }]}>
              <View style={[styles.baseline, { gap: 6 }]}>
                <Type style={{ color: tile.tint, fontWeight: "600", flexShrink: 0 }}>{tile.label}</Type>
                <Type style={[styles.big, styles.right, { flexShrink: 0, fontSize: 18, lineHeight: 18, color: fillColor(colors, tile.value, offline) }]}>{formatPercent(tile.value)}</Type>
              </View>
              <AreaChart height={26} layers={[{ sample: tile.series, color: tile.tint, line: true }]} />
              <SegmentBar height={3} colors={colors} segments={[{ percent: tile.bar, color: tile.barColor }]} />
              <View style={[styles.baseline, { gap: 6 }]}>
                <Type numberOfLines={1} style={[styles.grow, { fontSize: 10.5, color: colors.foregroundMuted }]}>{tile.left}</Type>
                <Type style={{ fontSize: 10.5, color: tile.rightColor }}>{tile.right}</Type>
              </View>
            </View>;
          })}
        </View>)}
      </View>
    </> : null}

    {layout === "rings" ? <>
      <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 4, flexWrap: "wrap" }}>
        {rings.map(({ key, ...ring }) => <Ring key={key} {...ring} colors={colors} offline={offline}
          active={selectedKey === key} onPress={() => select(key)} />)}
      </View>
      <View style={{ gap: 6, backgroundColor: colors.surface1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9 }}>
        <View style={styles.baseline}>
          <Type numberOfLines={1} style={[styles.grow, { color: foreground, fontSize: 12, lineHeight: 15, fontWeight: "600" }]}>{detailTitle}</Type>
          <Type numberOfLines={1} style={[styles.right, { color: colors.foregroundMuted }]}>{detailMeta}</Type>
        </View>
        <SegmentBar segments={detailSegments} colors={colors} height={6} />
        <SegmentLegend segments={selectedMem || selectedGpu ? detailSegments as readonly Segment[] : owners} colors={colors} stacked={selectedKey === "cpu"} />
      </View>
    </> : null}

    <TopProcesses layout={layout}
      rows={selectedGpu ? (gpuRows ?? []).map((row) => ({ name: row.name, main: row.vram, side: row.gpu, color: gpuColor })) : rows}
      columns={selectedGpu ? ["VRAM", "GPU"] : selectedMem ? ["RAM", "CPU"] : ["CPU", "RAM"]}
      idle={layout === "rings" || offline ? 0 : ownerSummary?.idleAgents ?? 0}
      empty={selectedGpu && !gpuRows?.length ? gpuRows ? `Nothing is running on ${selectedGpu.label}` : "—" : undefined}
      colors={colors} />
    <Footer data={data} colors={colors} meters={meters} onOpen={onOpen} onSettings={onSettings} preview={preview} />
  </View>;
}
