import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import React from "react";
import { Text, View } from "react-native";
import { formatBytes, formatPercent } from "../shared/format";
import { readGpus, type Gpu } from "../shared/gpu";
import { Card, Gauge, MetricRow, useChromeStyles, type Chrome } from "./ui";

function formatGpuMemory(memory: Gpu["memory"]): string | null {
  if (!memory) return null;
  const total = memory.totalBytes === null ? null : formatBytes(memory.totalBytes);
  if (memory.usedBytes === null) return total === null ? null : total + " total";
  const used = formatBytes(memory.usedBytes);
  return total === null ? used : used + " of " + total;
}

export function GpuSection({ chrome, hostId, paused }: {
  chrome: Chrome;
  hostId: string;
  paused: boolean;
}) {
  const styles = useChromeStyles(chrome);
  const read = useRpc(readGpus);
  const { data } = useQuery({
    queryKey: ["machine-status", "gpu", hostId],
    queryFn: () => read({}),
    enabled: !paused,
    refetchInterval: paused ? false : 3_000,
  });
  if (!data?.cards.length) return null;

  return (
    <Card chrome={chrome} title="GPU">
      {data.cards.map((gpu, index) => {
        const memory = formatGpuMemory(gpu.memory);
        const hasMetrics = gpu.usagePercent !== null || memory !== null || gpu.temperatureC !== null || gpu.power !== null;
        return (
          <View key={gpu.id} style={{ gap: 6 }}>
            {index > 0 ? <View style={styles.divider} /> : null}
            <View style={[styles.row, { flexWrap: "wrap" }]}>
              <Text style={styles.cardTitle}>{gpu.name}</Text>
              {gpu.id.includes(":") ? <Text style={styles.muted}>{gpu.id}</Text> : null}
            </View>
            {gpu.usagePercent !== null ? (
              <Gauge chrome={chrome} label="In use" valueLabel={formatPercent(gpu.usagePercent)}
                percent={gpu.usagePercent} dangerAt={101} />
            ) : null}
            {memory !== null ? (
              <MetricRow chrome={chrome} label={gpu.memory?.kind === "unified" ? "Unified memory used" : "VRAM"}
                value={memory} />
            ) : null}
            {gpu.temperatureC !== null ? (
              <MetricRow chrome={chrome} label="Temperature" value={gpu.temperatureC.toFixed(0) + " °C"} />
            ) : null}
            {gpu.power ? (
              <MetricRow chrome={chrome} label={gpu.power.scope === "chip" ? "Chip power" : "Board power"}
                value={gpu.power.watts.toFixed(1) + " W"} />
            ) : null}
            {!hasMetrics ? <Text style={styles.muted}>Live metrics unavailable</Text> : null}
          </View>
        );
      })}
    </Card>
  );
}
