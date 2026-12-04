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

export const readGpus = defineRpc({
  name: "gpu.read",
  input: z.object({}),
  output: z.object({ cards: z.array(GpuSchema) }),
});
