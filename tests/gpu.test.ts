import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseAppleGpus, parseNvidiaGpus, readLinuxGpus } from "../server/gpu";
import { readGpus } from "../shared/gpu";

const MiB = 1024 ** 2;
const nvidiaOutput = [
  "00000000:01:00.0, 0, 339, 24576, 36, 16.70, NVIDIA GeForce RTX 3090",
  "00000000:05:00.0, 83, 518, 12288, 37, [N/A], NVIDIA GeForce RTX 3060",
].join("\n");

describe("GPU telemetry", () => {
  it("reads each NVIDIA device with its own PCI identity and converts MiB to bytes", () => {
    const cards = readGpus.output.parse({ cards: parseNvidiaGpus(nvidiaOutput) }).cards;

    expect(cards).toMatchObject([
      { id: "0000:01:00.0", name: "NVIDIA GeForce RTX 3090", usagePercent: 0,
        memory: { kind: "vram", usedBytes: 339 * MiB, totalBytes: 24576 * MiB },
        temperatureC: 36, power: { watts: 16.7, scope: "board" } },
      { id: "0000:05:00.0", name: "NVIDIA GeForce RTX 3060", usagePercent: 83,
        memory: { kind: "vram", usedBytes: 518 * MiB, totalBytes: 12288 * MiB },
        temperatureC: 37, power: null },
    ]);
  });

  it("ignores malformed NVIDIA rows and keeps missing values distinct from zero", () => {
    expect(parseNvidiaGpus([
      "NVIDIA-SMI has failed",
      "invalid, 10, 20, 100, 20, 10, bad device",
      "0000:05:00.0, 101, -1, 12288, [N/A], 0, NVIDIA GeForce RTX 3060",
    ].join("\n"))).toMatchObject([
      { id: "0000:05:00.0", usagePercent: null,
        memory: { usedBytes: null, totalBytes: 12288 * MiB }, temperatureC: null, power: { watts: 0, scope: "board" } },
    ]);
  });

  it("reads Apple GPU usage and reports unified memory without a dedicated total", () => {
    const output = [
      "+-o AGXAcceleratorG13X  <class AGXAcceleratorG13X, id 0x100000977, registered, matched, active>",
      '    "PerformanceStatistics" = {"In use system memory (driver)"=0,"Alloc system memory"=1130741760,"Device Utilization %"=29,"In use system memory"=28033024}',
    ].join("\n");

    expect(parseAppleGpus(output, "Apple M1 Pro")).toMatchObject([{
      id: "0x100000977", name: "Apple M1 Pro", usagePercent: 29,
      memory: { kind: "unified", usedBytes: 28033024, totalBytes: null },
      temperatureC: null, power: null,
    }]);
  });

  it("preserves Apple inventory when the driver does not report statistics", () => {
    const output = "+-o AGXAcceleratorG13X  <class AGXAcceleratorG13X, id 0x100000977, registered>";
    expect(parseAppleGpus(output, "Apple M1 Pro")).toMatchObject([
      { id: "0x100000977", usagePercent: null, memory: null },
    ]);
  });

  it("reads AMD sysfs alongside NVIDIA and keeps a card visible if its utility fails", async () => {
    const root = await mkdtemp(join(tmpdir(), "machine-gpu-"));
    try {
      const fixture = {
        "card1/device/vendor": "0x10de",
        "card1/device/device": "0x2204",
        "card1/device/uevent": "DRIVER=nvidia\nPCI_SLOT_NAME=0000:01:00.0\n",
        "card1-HDMI-A-1/status": "connected",
        "card2/device/vendor": "0x1002",
        "card2/device/device": "0x73bf",
        "card2/device/uevent": "DRIVER=amdgpu\nPCI_SLOT_NAME=0000:07:00.0\n",
        "card2/device/gpu_busy_percent": "31\n",
        "card2/device/mem_info_vram_used": "2097152\n",
        "card2/device/mem_info_vram_total": "16777216\n",
        "card2/device/hwmon/hwmon6/name": "amdgpu\n",
        "card2/device/hwmon/hwmon6/temp1_input": "51375\n",
        "card2/device/hwmon/hwmon6/power1_average": "22222000\n",
      };
      await Promise.all(Object.entries(fixture).map(async ([path, contents]) => {
        const file = join(root, path);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, contents);
      }));
      const query = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(nvidiaOutput).mockResolvedValue(null);

      expect(await readLinuxGpus(root, query)).toMatchObject([
        { id: "0000:01:00.0", name: "NVIDIA GeForce RTX 3090", usagePercent: 0 },
        { id: "0000:05:00.0", name: "NVIDIA GeForce RTX 3060", usagePercent: 83 },
        { id: "0000:07:00.0", usagePercent: 31,
          memory: { kind: "vram", usedBytes: 2097152, totalBytes: 16777216 },
          temperatureC: 51.375, power: { watts: expect.closeTo(22.222, 3), scope: "chip" } },
      ]);
      expect(await readLinuxGpus(root, query)).toMatchObject([
        { id: "0000:01:00.0", name: "NVIDIA GPU (10de:2204)", usagePercent: null, memory: null },
        { id: "0000:07:00.0", usagePercent: 31 },
      ]);
      expect(await readLinuxGpus(join(root, "missing"), query)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
