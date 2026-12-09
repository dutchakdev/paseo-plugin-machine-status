import { useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { attributeCpu, summarizeOwners, type CpuAttribution } from "../shared/attribution";
import { readMetrics } from "../shared/contracts";
import { formatBytes, formatDuration, formatLoad, formatPercent } from "../shared/format";
import { readGpus, type Gpu } from "../shared/gpu";
import { cpuSeverity } from "../shared/pill";
import { SEVERITY_LABEL } from "../shared/viz";
import { BoardBar, BoardButton, BoardCard, BoardDot, BoardPage, BoardSegments, BoardText, board, type MachineColors } from "./dashboard-ui";
import { CleanupSection } from "./cleanup";
import { ProcessesSection } from "./processes";
import { compactGpuName } from "./widget-model";
import { AreaChart, type PlotLayer } from "./widget-view";

const ranges = [
  { key: "5m", label: "5m" },
  { key: "15m", label: "15m" },
  { key: "1h", label: "1h" },
] as const;
const duration = { "5m": 300_000, "15m": 900_000, "1h": 3_600_000 } as const;
const ageLabel = { "5m": "5 min ago", "15m": "15 min ago", "1h": "1 h ago" };
type Range = typeof ranges[number]["key"];
type Row = { at: string; value: number | null };
type LegendItem = { label: string; value: string; color: string };
type Tile = { key: string; title: string; sub: string; value: string; detail: string; unit: "%" | "bytes"; ceiling: number; tint: string; rows: Row[] };

function timeline(rows: readonly Row[], end: number, elapsed: number, slots: number, ceiling: number) {
  const bins: (number | null)[] = Array(slots).fill(null);
  for (const row of rows) {
    const index = Math.floor((Date.parse(row.at) - end + elapsed) * (slots - 1) / elapsed);
    if (index >= 0 && index < slots) bins[index] = row.value === null ? null : 100 * row.value / Math.max(ceiling, 1);
  }
  return bins;
}

/** The daemon owns machine history. Per-card and ownership histories accumulate while Overview is open. */
function useSnapshots<T extends { at: string }>(current: T | undefined): readonly T[] {
  const [history, setHistory] = useState<T[]>([]);
  useEffect(() => {
    if (!current) return;
    setHistory((previous) => {
      const last = previous[previous.length - 1];
      if (last?.at === current.at) return previous;
      const oldest = Date.parse(current.at) - duration["1h"];
      return [...previous.filter((sample) => Date.parse(sample.at) >= oldest), current].slice(-1200);
    });
  }, [current]);
  return history;
}

function legendItem(colors: MachineColors, item: LegendItem, align = false) {
  return <View key={item.label} style={[board.row, { gap: 5, minWidth: 0 }]}>
    <BoardDot color={item.color} square />
    <BoardText colors={colors} muted style={[board.caption, align && board.grow]}>{item.label}</BoardText>
    <BoardText colors={colors} style={[board.caption, { fontWeight: "600" }]}>{item.value}</BoardText>
  </View>;
}

function OwnerCard({ colors, data, cores, linux, openAgent }: {
  colors: MachineColors; data?: CpuAttribution; cores: number; linux: boolean; openAgent?: (id: string) => void;
}) {
  const [reviewing, setReviewing] = useState(false);
  const summary = summarizeOwners(data?.groups ?? []);
  const ownerColors = [colors.accent, colors.statusWarning, colors.statusSuccess, colors.foregroundMuted];
  const items = summary.segments.map((item, i) => ({
    label: item.kind === "system" && linux ? "Linux" : item.label,
    value: data ? (item.cpuPercent / 100).toFixed(1) : "—", color: ownerColors[i],
  }));
  const idle = reviewing ? (data?.groups ?? []).filter((group) => group.kind === "agent" && group.cpuPercent <= 0) : [];
  return <BoardCard colors={colors}>
    <View style={board.spread}>
      <BoardText colors={colors} style={board.title}>Who's using the CPU</BoardText>
      <BoardText colors={colors} muted style={board.caption}>
        {data ? `${(summary.totalPercent / 100).toFixed(1)} of ${cores} cores · 1 min avg` : "—"}
      </BoardText>
    </View>
    <BoardBar colors={colors} height={8} parts={summary.segments.map((item, i) => ({
      color: ownerColors[i], value: summary.totalPercent ? item.cpuPercent * 100 / summary.totalPercent : 0,
    }))} />
    <View style={{ gap: 4 }}>
      {[0, 2].map((index) => <View key={index} style={board.row}>
        {items.slice(index, index + 2).map((item) => <View key={item.label} style={board.grow}>{legendItem(colors, item, true)}</View>)}
      </View>)}
    </View>
    <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />
    <BoardText colors={colors} muted style={[board.muted, board.title]}>Agent sessions</BoardText>
    {data && summary.agents.length === 0 && !idle.length
      ? <BoardText colors={colors} muted style={board.muted}>No agents using CPU</BoardText> : null}
    {[...summary.agents, ...idle].map((agent) => <Pressable key={agent.id} disabled={!openAgent}
      accessibilityRole={openAgent ? "button" : undefined} onPress={() => openAgent?.(agent.id)} style={board.row}>
      <BoardDot color={colors.accent} size={7} />
      <View style={board.grow}>
        <BoardText colors={colors} lines={1}>{agent.label}</BoardText>
        <BoardText colors={colors} muted lines={1} style={board.caption}>
          {[agent.detail, `${agent.processCount} processes`].filter(Boolean).join(" · ")}
        </BoardText>
      </View>
      <BoardText colors={colors} muted style={board.muted}>{(agent.cpuPercent / 100).toFixed(1)}</BoardText>
    </Pressable>)}
    {summary.idleAgents > 0 ? <View style={[board.spread, { borderRadius: 8, padding: 8, backgroundColor: colors.surface2 }]}>
      <BoardText colors={colors} style={[board.grow, board.muted]}>
        {summary.idleAgents} idle {summary.idleAgents === 1 ? "agent still holds" : "agents still hold"} processes
      </BoardText>
      <BoardButton colors={colors} label={reviewing ? "Hide" : "Review…"} onPress={() => setReviewing(!reviewing)} />
    </View> : null}
    {data?.notes.map((note) => <BoardText key={note} colors={colors} muted style={board.caption}>{note}</BoardText>)}
  </BoardCard>;
}

export function OverviewTab({ theme, layout, host, navigation, paused }: PluginSurfaceProps & { paused: boolean }) {
  const colors = theme.colors;
  const read = useRpc(readMetrics);
  const readAttribution = useRpc(attributeCpu);
  const readGraphics = useRpc(readGpus);
  const metrics = useQuery({
    queryKey: ["machine-status", "metrics", host.id, "overview"], queryFn: () => read({ extendedHistory: true }),
    enabled: !paused, refetchInterval: paused ? false : 3_000, refetchOnWindowFocus: !paused,
  });
  const owners = useQuery({
    queryKey: ["machine-status", "attribution", host.id], queryFn: () => readAttribution({}),
    enabled: !paused, refetchInterval: paused ? false : 3_000, refetchOnWindowFocus: !paused,
  });
  const gpus = useQuery({
    queryKey: ["machine-status", "gpu", host.id], queryFn: () => readGraphics({}),
    enabled: !paused, refetchInterval: paused ? false : 3_000, refetchOnWindowFocus: !paused,
  });
  const [range, setRange] = useState<Range>("15m");
  const [focus, setFocus] = useState("cpu");
  const [width, setWidth] = useState(1200);
  const compact = layout.compact || width < 700;
  const data = metrics.data;
  const cards = gpus.data?.cards ?? [];
  const gpuSample = useMemo(() => gpus.data?.collectedAt ? { at: gpus.data.collectedAt, cards: gpus.data.cards } : undefined, [gpus.data]);
  const ownerSample = useMemo(() => owners.data ? { at: owners.data.collectedAt, groups: owners.data.groups } : undefined, [owners.data]);
  const graphicsHistory = useSnapshots(gpuSample);
  const ownerHistory = useSnapshots(ownerSample);
  const history = data?.history ?? [];
  const cpuOwners = summarizeOwners(owners.data?.groups ?? []);
  const cores = data?.cpu.cores ?? 0;
  const startWindow = duration[range];
  const end = Math.max(...[data?.collectedAt, gpus.data?.collectedAt, owners.data?.collectedAt].flatMap((at) => at && Number.isFinite(Date.parse(at)) ? [Date.parse(at)] : []), 0) || Date.now();
  const sys = data?.os === "linux";
  const rawRam = data?.memory ?? null;
  const memPercent = rawRam && rawRam.totalBytes > 0 ? 100 * rawRam.usedBytes / rawRam.totalBytes : null;
  const ramName = sys ? "Used RAM" : "App";
  const formatRangeValue = (tile: Tile, value: number) => tile.unit === "%" ? formatPercent(value) : formatBytes(value, 0);
  const rows = (values: (entry: typeof history[number]) => number | null) => history.map((sample) => ({ at: sample.at, value: values(sample) }));
  const tiles: Tile[] = data ? [
    { key: "cpu", title: "CPU", sub: `${cores} cores`, value: formatPercent(data.cpu.usagePercent),
      detail: `load ${formatLoad(data.cpu.loadAvg1)} · ${SEVERITY_LABEL[cpuSeverity(data.cpu.usagePercent)]}`,
      unit: "%", ceiling: 100, tint: colors.accent, rows: rows((sample) => sample.cpuUsagePercent) },
    { key: "mem", title: "Memory", sub: formatBytes(data.memory.totalBytes), value: formatPercent(memPercent),
      detail: `${formatBytes(data.memory.usedBytes)} used · ${formatBytes(data.memory.cachedBytes)} cache`, unit: "bytes",
      ceiling: data.memory.totalBytes, tint: colors.statusWarning, rows: rows((sample) => sample.appBytes + sample.wiredBytes + sample.compressedBytes) },
    { key: "swap", title: "Swap", sub: formatBytes(data.swap.totalBytes), value: formatBytes(data.swap.usedBytes),
      detail: `${formatPercent(data.swap.totalBytes ? data.swap.usedBytes * 100 / data.swap.totalBytes : null, 1)} · ${formatBytes(data.swap.freeBytes)} free`,
      unit: "bytes", ceiling: Math.max(data.swap.usedBytes, ...history.map((sample) => sample.swapUsedBytes), 1024 ** 2) * 1.25,
      tint: colors.statusSuccess, rows: rows((sample) => sample.swapUsedBytes) },
    { key: "disk", title: "Disk", sub: data.disk.mountedOn, value: formatPercent(data.disk.usedPercent),
      detail: `${formatBytes(data.disk.freeBytes)} free`, unit: "bytes", ceiling: data.disk.totalBytes, tint: colors.statusWarning,
      rows: rows((sample) => sample.diskUsedPercent === undefined ? null : data.disk.totalBytes * sample.diskUsedPercent / 100) },
  ] : [];
  for (const [index, gpu] of cards.entries()) {
    tiles.push({ key: gpu.id, title: `GPU ${index}`, sub: compactGpuName(gpu.name), value: formatPercent(gpu.usagePercent),
      detail: gpuDetails(gpu), unit: "%", ceiling: 100, tint: colors.statusSuccess,
      rows: graphicsHistory.map((sample) => ({ at: sample.at, value: sample.cards.find((card) => card.id === gpu.id)?.usagePercent ?? null })),
    });
  }
  const current = tiles.find((tile) => tile.key === focus) ?? tiles[0];
  const currentGpu = cards.find((gpu) => gpu.id === current?.key);
  const ownerColors = [colors.accent, colors.statusWarning, colors.statusSuccess, colors.foregroundMuted];
  let title = current?.title ?? "CPU";
  let detail = current?.detail;
  let labels: LegendItem[] = [];
  let layers: PlotLayer[] = current ? [{ color: current.tint, sample: timeline(current.rows, end, startWindow, 108, current.ceiling), line: true }] : [];
  if (current?.key === "cpu" && ownerHistory.length && cores) {
    title = "CPU by owner";
    const sums = ownerHistory.map((sample) => ({ at: sample.at, segments: summarizeOwners(sample.groups).segments }));
    labels = cpuOwners.segments.map((segment, i) => ({
      label: segment.kind === "system" && sys && segment.label === "macOS" ? "Linux" : segment.label,
      value: formatPercent(segment.cpuPercent / cores, 1), color: ownerColors[i],
    }));
    layers = labels.map((item, index) => ({
      color: item.color, sample: timeline(sums.map((sample) => ({ at: sample.at, value: sample.segments[index].cpuPercent / cores })), end, startWindow, 108, 100),
    }));
  }
  if (current?.key === "mem" && rawRam) {
    labels = [
      { label: ramName, value: formatBytes(rawRam.appBytes), color: colors.statusWarning },
      ...(!sys ? [
        { label: "Wired", value: formatBytes(rawRam.wiredBytes), color: colors.accent },
        { label: "Compressed", value: formatBytes(rawRam.compressedBytes), color: colors.statusSuccess },
      ] : []),
    ];
    layers = labels.map((label, i) => ({ color: label.color,
      sample: timeline(rows((sample) => [sample.appBytes, sample.wiredBytes, sample.compressedBytes][i]), end, startWindow, 108, current.ceiling) }));
  }
  if (current?.key === "swap") title = "Swap in use";
  if (current?.key === "disk") title = `Disk · ${data?.disk.mountedOn ?? "/"}`;
  if (currentGpu) {
    title = `${current.title} · ${currentGpu.name} · ${currentGpu.id}`;
    detail = [current.detail, currentGpu.power ? `${currentGpu.power.watts.toFixed(1)} W` : null].filter(Boolean).join(" · ");
  }
  const observed = (current?.rows ?? []).filter((row) => row.value !== null && Date.parse(row.at) >= end - startWindow);
  const peak = observed.reduce<Row | null>((top, next) => (next.value ?? 0) > (top?.value ?? -1) ? next : top, null);
  if (current && peak && (current.key === "cpu" || currentGpu)) {
    const elapsed = Math.max(0, (end - Date.parse(peak.at)) / 1_000);
    detail = [currentGpu ? detail : null, `peak ${formatPercent(peak.value)} · ${elapsed < 10 ? "now" : formatDuration(elapsed) + " ago"}`].filter(Boolean).join(" · ");
  }

  const temperatures = [
    ...(data?.thermal.temperatures ?? []).map((sensor) => ({ name: sensor.type, value: sensor.celsius })),
    ...cards.flatMap((gpu, index) => gpu.temperatureC === null ? [] : [{ name: `GPU ${index} · ${compactGpuName(gpu.name)}`, value: gpu.temperatureC }]),
  ].sort((a, b) => b.value - a.value);

  return <BoardPage colors={colors} compact={layout.compact}>
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ gap: 16 }}>
      <View style={[board.spread, { flexWrap: "wrap" }]}>
        <View style={[board.row, { flexWrap: "wrap", gap: 12, flexShrink: 1, alignItems: "baseline" }]}>
          <BoardText colors={colors} style={{ fontSize: 20, lineHeight: 24, fontWeight: "700" }}>{data?.hostname ?? host.label}</BoardText>
          {data ? <BoardText colors={colors} muted style={board.muted}>
            {[data.platform, `up ${formatDuration(data.uptimeSeconds)}`, `${cores} cores`, `${formatBytes(data.memory.totalBytes)} RAM`].join(" · ")}
          </BoardText> : null}
        </View>
        <BoardSegments colors={colors} value={range} options={ranges} onChange={setRange} />
      </View>
      {metrics.error ? <BoardText colors={colors} style={{ color: colors.statusDanger }}>{metrics.error.message}</BoardText> : null}
      {tiles.length ? <View style={[board.row, { flexWrap: "wrap", alignItems: "stretch", gap: 8 }]}>
        {tiles.map((tile) => <Pressable accessibilityRole="button" accessibilityLabel={tile.title}
          accessibilityState={{ selected: current?.key === tile.key }} key={tile.key} onPress={() => setFocus(tile.key)}
          style={({ pressed }) => ({
            borderRadius: 10, backgroundColor: pressed ? colors.surface2 : colors.surface1, borderWidth: 1,
            borderColor: current?.key === tile.key ? tile.tint : colors.border,
            borderBottomWidth: current?.key === tile.key ? 3 : 1,
            flex: 1, flexBasis: compact ? "46%" : 135, minWidth: 114, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 8, gap: 4,
          })}>
          <View style={board.spread}>
            <BoardText colors={colors} style={{ color: tile.tint, fontSize: 12, fontWeight: "600" }}>{tile.title}</BoardText>
            <BoardText colors={colors} muted lines={1} style={[board.caption, { flexShrink: 1 }]}>{tile.sub}</BoardText>
          </View>
          <BoardText colors={colors} style={{ fontSize: 22, lineHeight: 25, fontWeight: "700" }}>{tile.value}</BoardText>
          <AreaChart height={20} layers={[{ color: tile.tint, sample: timeline(tile.rows, end, startWindow, 44, tile.ceiling), line: true }]} />
          <BoardText colors={colors} muted lines={1} style={board.caption}>{tile.detail || "—"}</BoardText>
        </Pressable>)}
      </View> : null}

      {current ? <BoardCard colors={colors}>
        <View style={[board.row, { flexWrap: "wrap", columnGap: 12 }]}>
          <BoardText colors={colors} style={board.title}>{title}</BoardText>
          {labels.map((item) => legendItem(colors, item))}
          <BoardText colors={colors} muted style={[board.caption, { marginLeft: "auto" }]}>{detail}</BoardText>
        </View>
        <View style={{ height: compact ? 122 : 180 }}>
          {[1, 0.5, 0].map((level, index) => <View key={level} style={{
            position: "absolute", left: 0, right: 0, top: `${index * 50}%`,
            borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border,
          }}>
            <BoardText colors={colors} muted style={[board.caption, { fontSize: 10, position: "absolute", top: index === 2 ? -13 : 1 }]}>
              {level ? formatRangeValue(current, current.ceiling * level) : "0"}
            </BoardText>
          </View>)}
          <View style={{ marginLeft: 44 }}><AreaChart layers={layers} height={compact ? 122 : 180} /></View>
        </View>
        <View style={[board.spread, { marginLeft: 44 }]}>
          <BoardText colors={colors} muted style={board.caption}>{ageLabel[range]}</BoardText>
          <BoardText colors={colors} muted style={board.caption}>now</BoardText>
        </View>
      </BoardCard> : null}

      <View style={{ flexDirection: compact ? "column" : "row", alignItems: "stretch", gap: 16 }}>
        <View style={compact ? undefined : { flex: 1, minWidth: 260, maxWidth: 360 }}>
          <OwnerCard colors={colors} data={owners.data} cores={cores} linux={sys}
            openAgent={navigation?.openAgent ? (id) => void navigation.openAgent({ agentId: id, serverId: host.id }) : undefined} />
        </View>
        <View style={{ flex: 2.4, minWidth: 0 }}>
          <ProcessesSection chrome={{ theme, compact }} hostId={host.id} paused={paused} owners={owners.data} />
        </View>
      </View>

      {data ? <View style={{ flexDirection: compact ? "column" : "row", alignItems: "flex-start", gap: 16 }}>
        <BoardCard colors={colors} style={compact ? { alignSelf: "stretch" } : board.grow}>
          <View style={board.spread}>
            <BoardText colors={colors} style={board.title}>Temperatures</BoardText>
            <BoardText colors={colors} muted style={board.caption}>hottest first</BoardText>
          </View>
          {temperatures.map((sensor, index) => <View key={index} style={board.row}>
            <BoardText colors={colors} lines={1} style={[board.grow, board.muted]}>{sensor.name}</BoardText>
            <View style={{ width: 70 }}><BoardBar colors={colors} height={4}
              parts={[{ color: sensor.value >= 80 ? colors.statusDanger : sensor.value >= 55 ? colors.statusWarning : colors.foregroundMuted, value: sensor.value }]} /></View>
            <BoardText colors={colors} style={[board.muted, { width: 56, textAlign: "right" }]}>{Number(sensor.value.toFixed(1))} °C</BoardText>
          </View>)}
          <BoardText colors={colors} muted style={board.caption}>
            {data.thermal.level === "unknown" ? "Thermal throttling not reported" : `Thermal · ${data.thermal.level}`}
            {data.thermal.cpuSpeedLimitPercent === null ? "" : ` · CPU limit ${data.thermal.cpuSpeedLimitPercent}%`}
          </BoardText>
        </BoardCard>
        {data.stalls ? <BoardCard colors={colors} style={compact ? { alignSelf: "stretch" } : board.grow}>
          <View style={board.spread}>
            <BoardText colors={colors} style={board.title}>Stall time</BoardText>
            <BoardText colors={colors} muted style={board.caption}>last 10 s</BoardText>
          </View>
          {(["CPU", "Memory", "IO"] as const).map((label) => {
            const value = label === "CPU" ? data.stalls?.cpu : label === "Memory" ? data.stalls?.memory : data.stalls?.io;
            return <View key={label} style={board.row}>
              <BoardText colors={colors} style={[board.muted, { width: 65 }]}>{label}</BoardText>
              <View style={board.grow}><BoardBar colors={colors} parts={[{ color: colors.statusWarning, value: value ?? 0 }]} /></View>
              <BoardText colors={colors} style={[board.muted, { width: 40, textAlign: "right" }]}>{formatPercent(value ?? null)}</BoardText>
            </View>;
          })}
          <BoardText colors={colors} muted style={board.caption}>Share of time tasks waited on a resource. Above 10% the machine feels slow.</BoardText>
        </BoardCard> : data.power.percent !== null ? <BoardCard colors={colors} style={compact ? { alignSelf: "stretch" } : board.grow}>
          <View style={board.spread}>
            <BoardText colors={colors} style={board.title}>Battery</BoardText>
            <BoardText colors={colors} muted style={board.caption}>{data.power.source === "ac" ? "AC power" : "Battery power"}</BoardText>
          </View>
          <BoardBar colors={colors} parts={[{ value: data.power.percent, color: colors.statusSuccess }]} />
          <BoardText colors={colors} style={board.muted}>{formatPercent(data.power.percent)}{data.power.timeRemainingMinutes === null ? "" : ` · ${formatDuration(data.power.timeRemainingMinutes * 60)} left`}</BoardText>
        </BoardCard> : null}
        <BoardCard colors={colors} style={compact ? { alignSelf: "stretch" } : board.grow}>
          <View style={board.spread}>
            <BoardText colors={colors} style={board.title}>Disk <BoardText colors={colors} muted>{data.disk.mountedOn}</BoardText></BoardText>
            <BoardText colors={colors} style={{ color: colors.statusWarning, fontWeight: "700" }}>{formatPercent(data.disk.usedPercent)}</BoardText>
          </View>
          <BoardBar colors={colors} height={8} parts={[{ color: colors.statusWarning, value: data.disk.usedPercent }]} />
          <View style={board.spread}>
            <BoardText colors={colors} muted style={board.muted}>{formatBytes(data.disk.usedBytes)} used</BoardText>
            <BoardText colors={colors} muted style={board.muted}>{formatBytes(data.disk.freeBytes)} free</BoardText>
          </View>
          <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />
          <CleanupSection chrome={{ theme, compact }} hostId={host.id} embedded />
        </BoardCard>
      </View> : null}
    </View>
  </BoardPage>;
}

function gpuDetails(gpu: Gpu): string {
  return [
    gpu.temperatureC === null ? null : `${gpu.temperatureC} °C`,
    gpu.memory?.usedBytes == null ? null : formatBytes(gpu.memory.usedBytes) + (gpu.memory.totalBytes === null ? "" : ` / ${formatBytes(gpu.memory.totalBytes)}`),
  ].filter(Boolean).join(" · ");
}
