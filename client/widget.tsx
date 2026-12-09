import * as plugin from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import React, { useEffect, useState } from "react";
import { ScrollView as NativeScrollView, StyleSheet, View } from "react-native";
import { attributeCpu, summarizeOwners } from "../shared/attribution";
import { listProcesses, readMetrics } from "../shared/contracts";
import { formatBytes, formatDuration, formatPercent } from "../shared/format";
import { readGpuProcesses, readGpus, type Gpu } from "../shared/gpu";
import { defaultWidgetSettings, HISTORY_MS, historySeries, systemReadings, widgetSettings, type WidgetSettings } from "./widget-model";
import { MachineWidgetView } from "./widget-view";

type PopoverProps = plugin.PluginComposerPillPopoverProps;
type GpuSnapshot = { at: string; cards: readonly Gpu[] };
type OwnerSnapshot = { at: string; percent: readonly number[] };
const styles = StyleSheet.create({
  frame: { alignSelf: "center", minHeight: 0, flexShrink: 1, width: 340, maxWidth: "100%" },
  scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
});

export function createMachineWidget(openMachine: () => void, openWidgetSettings?: () => void) {
  if (typeof plugin.useSettings !== "function") {
    return (props: PopoverProps) => <MachineWidget {...props} settings={defaultWidgetSettings} openMachine={openMachine} />;
  }
  return function ConfiguredMachineWidget(props: PopoverProps) {
    const preferences = plugin.useSettings(widgetSettings);
    return <MachineWidget {...props} settings={preferences.status === "ready" ? preferences.values : defaultWidgetSettings}
      openMachine={openMachine} openWidgetSettings={openWidgetSettings} />;
  };
}

function MachineWidget({ theme, host, close, settings, openMachine, openWidgetSettings }: PopoverProps & {
  settings: WidgetSettings;
  openMachine: () => void;
  openWidgetSettings?: () => void;
}) {
  const [selection, setSelection] = useState("cpu");
  const [history, setHistory] = useState<readonly GpuSnapshot[]>([]);
  const [ownerHistory, setOwnerHistory] = useState<readonly OwnerSnapshot[]>([]);
  const interval = Number(settings.refresh) * 1_000;
  const sortBy = settings.layout === "rings" && selection === "memory" ? "memory" : "cpu";
  const showProcesses = settings.layout !== "rings" || !selection.startsWith("gpu:");
  const read = plugin.useRpc(readMetrics);
  const metrics = useQuery({
    queryKey: ["machine-status", "metrics", host.id],
    queryFn: () => read({}),
    refetchInterval: interval,
    retry: false,
  });
  const readGraphics = plugin.useRpc(readGpus);
  const graphics = useQuery({
    queryKey: ["machine-status", "gpu", host.id],
    queryFn: () => readGraphics({}),
    enabled: settings.gpu !== "hide",
    refetchInterval: interval,
    retry: false,
  });
  const readTop = plugin.useRpc(listProcesses);
  const processes = useQuery({
    queryKey: ["machine-status", "processes", host.id, "widget", sortBy],
    queryFn: () => readTop({ sortBy, limit: 3 }),
    enabled: showProcesses,
    refetchInterval: Math.max(interval, 3_000),
    retry: false,
  });
  const readOwners = plugin.useRpc(attributeCpu);
  const owners = useQuery({
    queryKey: ["machine-status", "attribution", host.id],
    queryFn: () => readOwners({}),
    refetchInterval: Math.max(interval, 3_000),
    retry: false,
  });
  const gpuId = settings.layout === "rings" && settings.gpu !== "hide" && selection.startsWith("gpu:")
    ? selection.slice(4) : "";
  const readGraphicsProcesses = plugin.useRpc(readGpuProcesses);
  const gpuProcesses = useQuery({
    queryKey: ["machine-status", "gpu-processes", host.id, gpuId],
    queryFn: () => readGraphicsProcesses({ gpuId }),
    enabled: metrics.data?.os === "linux" && /^[0-9a-f]{4,8}:[0-9a-f]{2}:[0-9a-f]{2}\.[0-7]$/.test(gpuId),
    refetchInterval: Math.max(interval, 3_000),
    retry: false,
  });

  const { data: gpuReading, dataUpdatedAt: gpuUpdatedAt } = graphics;
  useEffect(() => {
    if (!gpuReading || settings.gpu === "hide") return;
    const at = gpuReading.collectedAt ?? new Date(gpuUpdatedAt).toISOString();
    const cutoff = Date.parse(at) - HISTORY_MS;
    setHistory((previous) => {
      if (previous.at(-1)?.at === at) return previous;
      return [...previous.filter((sample) => Date.parse(sample.at) >= cutoff), { at, cards: gpuReading.cards }];
    });
  }, [gpuReading, gpuUpdatedAt, settings.gpu]);

  const data = metrics.data;
  const attribution = owners.data;
  const cores = data?.cpu.cores ?? 0;
  useEffect(() => {
    if (!cores || !attribution || settings.layout !== "history") return;
    const at = attribution.collectedAt;
    const cutoff = Date.parse(at) - HISTORY_MS;
    const percent = summarizeOwners(attribution.groups).segments.map((segment) => segment.cpuPercent / cores);
    setOwnerHistory((previous) => previous.at(-1)?.at === at ? previous
      : [...previous.filter((sample) => Date.parse(sample.at) >= cutoff), { at, percent }]);
  }, [attribution, cores, settings.layout]);

  const now = Date.now();
  const gpus = (gpuReading?.cards ?? []).map((card, index) => ({
    ...card,
    id: `gpu:${card.id}`,
    label: `GPU ${index}`,
    series: settings.layout === "meters" ? [] : historySeries(history.map((sample) => ({
      at: sample.at,
      value: sample.cards.find((gpu) => gpu.id === card.id)?.usagePercent ?? null,
    })), now),
  }));
  const Body = ScrollView ?? NativeScrollView;
  return <View style={styles.frame} testID="machine-widget">
    <Body testID="machine-card-metrics" style={styles.scroll}>
      <MachineWidgetView theme={theme} settings={settings} onSelect={setSelection}
        onOpen={() => { close(); openMachine(); }}
        onSettings={openWidgetSettings ? () => { close(); openWidgetSettings(); } : undefined}
        data={{
        ...systemReadings(data, now),
        hostname: data?.hostname ?? host.label,
        online: metrics.isError ? "offline" : data ? "live" : "waiting",
        lastSeen: metrics.isError && data ? `last seen ${formatDuration((now - Date.parse(data.collectedAt)) / 1_000)} ago` : undefined,
        cores,
        load: data?.cpu.loadAvg1 ?? 0,
        ownerHistory: Array.from({ length: 4 }, (_, index) => historySeries(ownerHistory.map((sample) => ({
          at: sample.at, value: sample.percent[index],
        })), now)),
        ram: data ? {
          used: data.memory.usedBytes, total: data.memory.totalBytes,
          app: data.memory.appBytes, wired: data.memory.wiredBytes, swap: data.swap.usedBytes,
        } : undefined,
        disk: data?.disk.usedPercent ?? null,
        battery: data && data.power.percent !== null ? { percent: data.power.percent, ac: data.power.source === "ac" } : undefined,
        gpus,
        gpuProcesses: gpuProcesses.data?.processes ? {
          [selection]: gpuProcesses.data.processes.map((process) => ({
            name: process.name,
            vram: process.memoryBytes === null ? "—" : formatBytes(process.memoryBytes),
            gpu: formatPercent(process.usagePercent),
          })),
        } : undefined,
        owners: attribution,
        processes: processes.data?.items,
      }} />
    </Body>
  </View>;
}
