import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const GpuSchema = z.object({
  id: z.string(),
  name: z.string(),
  usagePercent: z.number().min(0).max(100).nullable(),
  memory: z.object({
    kind: z.enum(["vram", "unified"]),
    usedBytes: z.number().nonnegative().nullable(),
    totalBytes: z.number().positive().nullable(),
  }).nullable(),
  temperatureC: z.number().nullable(),
  power: z.object({
    watts: z.number().nonnegative(),
    scope: z.enum(["board", "chip"]),
  }).nullable(),
});

export type Gpu = z.infer<typeof GpuSchema>;
const GpuProcessSchema = z.object({
  pid: z.number().int().positive(),
  name: z.string(),
  memoryBytes: z.number().nonnegative().nullable(),
  usagePercent: z.number().min(0).max(100).nullable(),
});
export type GpuProcess = z.infer<typeof GpuProcessSchema>;

export const readGpus = defineRpc({
  name: "gpu.read",
  input: z.object({}),
  output: z.object({
    cards: z.array(GpuSchema),
    // Older daemons only returned cards.
    collectedAt: z.iso.datetime().optional(),
  }),
});

export const readGpuProcesses = defineRpc({
  name: "gpu.processes",
  input: z.object({ gpuId: z.string().regex(/^[0-9a-f]{4,8}:[0-9a-f]{2}:[0-9a-f]{2}\.[0-7]$/) }),
  output: z.object({ processes: z.array(GpuProcessSchema).max(3).nullable() }),
});
