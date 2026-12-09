import type { SettingsDefinition } from "@getpaseo/plugin";
import { z } from "zod";
import type { CpuAttribution } from "../shared/attribution";
import type { Metrics, ProcessEntry } from "../shared/contracts";
import { clampPercent } from "../shared/format";
import type { Gpu } from "../shared/gpu";

const schema = z.object({
  layout: z.enum(["meters", "history", "rings"]).default("meters"),
  gpu: z.enum(["all", "busiest", "hide"]).default("all"),
  refresh: z.enum(["1", "2", "5"]).default("2"),
});

// A device may have a very different amount of space than another client on the same host.
export const widgetSettings = { id: "widget", scope: "device", version: 1, schema } satisfies SettingsDefinition<typeof schema>;
export type WidgetSettings = z.output<typeof schema>;
export const defaultWidgetSettings = schema.parse({});

export type Metric = {
  value: number | null;
  series: readonly (number | null)[];
};
export type WidgetGpu = Gpu & { label: string; series: Metric["series"] };
export type WidgetData = {
  hostname: string;
  online: "live" | "waiting" | "offline";
  lastSeen?: string;
  cpu: Metric;
  cores: number;
  load: number;
  ownerHistory?: readonly (readonly (number | null)[])[];
  memory: Metric;
  ram?: { used: number; total: number; app: number; wired: number; swap: number };
  disk: number | null;
  battery?: { percent: number; ac: boolean };
  gpus: readonly WidgetGpu[];
  owners?: CpuAttribution;
  processKinds?: Readonly<Record<number, "agent" | "paseo" | "system" | "other">>;
  processes?: readonly Pick<ProcessEntry, "pid" | "name" | "cpuPercent" | "memoryBytes">[];
  gpuProcesses?: Readonly<Record<string, readonly { name: string; vram: string; gpu: string }[]>>;
};

export const HISTORY_SLOTS = 30;
export const HISTORY_MS = 60_000;
type Sample = { at: string; value: number | null };

/** Fixed two-second columns keep real gaps visible across different polling intervals. */
export function historySeries(samples: readonly Sample[], now: number): Metric["series"] {
  const cells = Array<number | null>(HISTORY_SLOTS).fill(null);
  for (const { at, value } of samples) {
    const age = now - Date.parse(at);
    if (Number.isFinite(age) && age >= 0 && age < HISTORY_MS) {
      cells[HISTORY_SLOTS - 1 - Math.floor(age / (HISTORY_MS / HISTORY_SLOTS))] =
        value === null ? null : clampPercent(value);
    }
  }
  return cells;
}

export function systemReadings(metrics: Metrics | undefined, now: number) {
  const samples = metrics?.history ?? [];
  const linux = metrics?.os === "linux";
  const cpu: Metric = {
    value: metrics?.cpu.usagePercent ?? null,
    series: historySeries(samples.map((sample) => ({ at: sample.at, value: sample.cpuUsagePercent })), now),
  };
  const memory: Metric = {
    value: linux && metrics.memory.freePercent !== null
      ? 100 - metrics.memory.freePercent
      : metrics?.memory.pressurePercent ?? null,
    series: historySeries(samples.map((sample) => ({
      at: sample.at,
      value: linux && metrics.memory.totalBytes > 0
        ? 100 * sample.appBytes / metrics.memory.totalBytes
        : sample.pressurePercent,
    })), now),
  };
  return { cpu, memory };
}

export function displayedGpus(cards: readonly WidgetGpu[], mode: WidgetSettings["gpu"]): readonly WidgetGpu[] {
  if (mode === "hide") return [];
  if (mode === "all") return cards;
  return cards.length ? [cards.reduce((busiest, gpu) =>
    (gpu.usagePercent ?? -1) > (busiest.usagePercent ?? -1) ? gpu : busiest)] : [];
}

export function compactGpuName(name: string): string {
  return name.replace(/^NVIDIA /, "").replace(/^GeForce (?=RTX )/, "");
}
