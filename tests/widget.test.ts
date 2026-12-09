import { describe, expect, it } from "vitest";
import { defaultWidgetSettings, displayedGpus, historySeries, widgetSettings, type WidgetGpu } from "../client/widget-model";
import { parseNvidiaGpuProcesses } from "../server/gpu";

function gpu(id: string, usagePercent: number | null): WidgetGpu {
  return { id, label: id, name: id, usagePercent, memory: null, temperatureC: null, power: null, series: [] };
}

describe("Machine widget", () => {
  it("defaults to two-second meters and validates the saved choices", () => {
    expect(defaultWidgetSettings).toEqual({ layout: "meters", gpu: "all", refresh: "2" });
    expect(widgetSettings.schema.safeParse({ refresh: "0" }).success).toBe(false);
    expect(widgetSettings.schema.parse({ layout: "rings", gpu: "hide" })).toEqual({
      layout: "rings", gpu: "hide", refresh: "2",
    });
  });

  it("shows a measured idle GPU before an unmeasured GPU", () => {
    const unknown = gpu("GPU 1", null);
    const idle = gpu("GPU 2", 0);
    const busy = gpu("GPU 3", 67);
    const all = [unknown, idle, busy];
    expect(displayedGpus(all, "all")).toEqual(all);
    expect(displayedGpus(all, "busiest")).toEqual([busy]);
    expect(displayedGpus([unknown, idle], "busiest")).toEqual([idle]);
    expect(displayedGpus([], "busiest")).toEqual([]);
    expect(displayedGpus(all, "hide")).toEqual([]);
  });

  it("leaves gaps in the timed history and keeps a zero reading distinct", () => {
    const now = Date.parse("2026-12-09T12:00:00Z");
    const sample = (ageMs: number, value: number | null) => ({ at: new Date(now - ageMs).toISOString(), value });
    const history = historySeries([sample(60_000, 100), sample(9_000, 6), sample(3_000, null), sample(100, 0)], now);
    expect(history.slice(0, 25)).toEqual(Array(25).fill(null));
    expect(history.slice(25)).toEqual([6, null, null, null, 0]);
  });

  it("keeps NVIDIA process memory when the driver has no utilisation reading", () => {
    const output = [
      "# gpu pid type sm mem enc dec jpg ofa fb ccpm command",
      "# Idx # C/G % % % % % % MB MB name",
      "0 1184 C - - - - - - 256 0 Blender renderer",
      "0 1469 G 18 3 - - - - 36 0 Xorg",
      "0 5234 C+G 0 0 - - - - - 0 Paseo",
      "0 132 C - - - - - - 2 0 Python",
    ].join("\n");
    expect(parseNvidiaGpuProcesses(output)).toEqual([
      { pid: 1469, name: "Xorg", usagePercent: 18, memoryBytes: 36 * 1024 ** 2 },
      { pid: 5234, name: "Paseo", usagePercent: 0, memoryBytes: null },
      { pid: 1184, name: "Blender renderer", usagePercent: null, memoryBytes: 256 * 1024 ** 2 },
    ]);
    const olderHeader = "# gpu pid type sm mem enc dec fb command";
    expect(parseNvidiaGpuProcesses(olderHeader + "\n0 - - - - - - - -")).toEqual([]);
    expect(parseNvidiaGpuProcesses(olderHeader + "\nNot Supported")).toBeNull();
  });
});
