import * as sdk from "@getpaseo/plugin";
import { z } from "zod";
import type { Metrics } from "./contracts";
import { pillReading } from "./pill";

export const REFRESH_MS = 10_000;

export function loadReading(metrics: Metrics) {
  return pillReading(metrics.cpu.usagePercent, metrics.os === "linux"
    ? 100 - (metrics.memory.freePercent ?? 100)
    : metrics.memory.pressurePercent);
}

// Older clients only have RPC. Stream the two percentages and their labels, never the history.
export const loadStream = typeof sdk.defineSubscription === "function" ? sdk.defineSubscription({
  name: "metrics.pill",
  input: z.object({}),
  event: z.object({ text: z.string(), label: z.string(), severity: z.enum(["good", "warning", "serious", "critical"]) }),
}) : null;
