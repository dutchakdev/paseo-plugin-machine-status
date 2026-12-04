import { readFile, readdir } from "node:fs/promises";
import { cpus } from "node:os";
import { join } from "node:path";
import type { Gpu } from "../shared/gpu";
import { tryRun } from "./exec";

const MIB = 1024 ** 2;
const SAMPLE_CACHE_MS = 2_000;
const COMMAND_TIMEOUT_MS = 1_500;

function number(raw: string | null | undefined, min = 0, max = Number.MAX_SAFE_INTEGER): number | null {
  const value = raw?.trim();
  if (!value || !/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  const parsed = Number(value);
  return parsed >= min && parsed <= max ? parsed : null;
}

function scaled(value: number | null, factor: number): number | null {
  return value === null ? null : value * factor;
}

function memory(kind: NonNullable<Gpu["memory"]>["kind"], usedBytes: number | null, totalBytes: number | null) {
  const total = totalBytes && totalBytes > 0 ? totalBytes : null;
  return usedBytes === null && total === null ? null : { kind, usedBytes, totalBytes: total };
}

function pciAddress(raw: string | null | undefined): string | null {
  const match = raw?.trim().toLowerCase().match(/^([0-9a-f]{4,8}):([0-9a-f]{2}:[0-9a-f]{2}\.[0-7])$/);
  if (!match) return null;
  const domain = Number.parseInt(match[1], 16).toString(16).padStart(4, "0");
  return domain + ":" + match[2];
}

export function parseNvidiaGpus(output: string): Gpu[] {
  const cards = new Map<string, Gpu>();
  for (const line of output.split("\n")) {
    const [pci, use, used, total, temperature, power, ...nameParts] = line.split(",");
    const id = pciAddress(pci);
    const name = nameParts.join(",").trim();
    if (!id || !name || cards.has(id)) continue;
    const watts = number(power);
    cards.set(id, {
      id,
      name,
      usagePercent: number(use, 0, 100),
      memory: memory("vram", scaled(number(used, 0, Number.MAX_SAFE_INTEGER / MIB), MIB),
        scaled(number(total, 0, Number.MAX_SAFE_INTEGER / MIB), MIB)),
      temperatureC: number(temperature, -40, 150),
      power: watts === null ? null : { watts, scope: "board" },
    });
  }
  return [...cards.values()];
}

export function parseAppleGpus(output: string, chip: string): Gpu[] {
  const cards: Gpu[] = [];
  let current: Gpu | undefined;
  for (const line of output.split("\n")) {
    const header = line.match(/^\s*\+-o .+?\s+<class ([^,]+), id (0x[0-9a-f]+),/);
    if (header) {
      current = undefined;
      if (!header[1].startsWith("AGX")) continue;
      current = {
        id: header[2], name: chip, usagePercent: null, memory: null, temperatureC: null, power: null,
      };
      cards.push(current);
      continue;
    }
    if (!current || !/^\s*"PerformanceStatistics"\s*=/.test(line)) continue;
    current.usagePercent = number(line.match(/"Device Utilization %"\s*=\s*(\d+)(?=\s*[,}])/)?.[1], 0, 100);
    const usedBytes = number(line.match(/"In use system memory"\s*=\s*(\d+)(?=\s*[,}])/)?.[1]);
    current.memory = memory("unified", usedBytes, null);
  }
  return cards;
}

const read = (path: string) => readFile(path, "utf8").then((text) => text.trim()).catch(() => null);
const entries = (path: string) => readdir(path).catch(() => [] as string[]);
const VENDORS: Record<string, string> = { "10de": "NVIDIA", "1002": "AMD", "8086": "Intel" };

async function readAmdSensors(directory: string): Promise<Pick<Gpu, "temperatureC" | "power">> {
  const hwmon = join(directory, "hwmon");
  for (const name of (await entries(hwmon)).filter((entry) => /^hwmon\d+$/.test(entry))) {
    const sensor = join(hwmon, name);
    if (await read(join(sensor, "name")) !== "amdgpu") continue;
    const [temp, average, input] = await Promise.all(
      ["temp1_input", "power1_average", "power1_input"].map((field) => read(join(sensor, field))),
    );
    // This is SoC power, which includes CPU power on AMD APUs.
    const watts = scaled(number(average) ?? number(input), 1 / 1_000_000);
    return {
      temperatureC: scaled(number(temp, -40_000, 150_000), 1 / 1000),
      power: watts === null ? null : { watts, scope: "chip" },
    };
  }
  return { temperatureC: null, power: null };
}

async function readDrmCard(root: string, card: string): Promise<Gpu | null> {
  const directory = join(root, card, "device");
  const [vendorRaw, deviceRaw, uevent] = await Promise.all(
    ["vendor", "device", "uevent"].map((field) => read(join(directory, field))),
  );
  const vendor = vendorRaw?.match(/^0x([0-9a-f]{4})$/i)?.[1]?.toLowerCase();
  const device = deviceRaw?.match(/^0x([0-9a-f]{4})$/i)?.[1]?.toLowerCase();
  if (!vendor || !device) return null;
  const id = pciAddress(uevent?.match(/^PCI_SLOT_NAME=(.+)$/m)?.[1]) ?? card;
  const label = (VENDORS[vendor] ? VENDORS[vendor] + " " : "") + "GPU (" + vendor + ":" + device + ")";
  const base: Gpu = { id, name: label, usagePercent: null, memory: null, temperatureC: null, power: null };
  if (vendor !== "1002" || !/^DRIVER=amdgpu$/m.test(uevent ?? "")) return base;

  const [product, use, used, total, sensors] = await Promise.all([
    read(join(directory, "product_name")),
    read(join(directory, "gpu_busy_percent")),
    read(join(directory, "mem_info_vram_used")),
    read(join(directory, "mem_info_vram_total")),
    readAmdSensors(directory),
  ]);
  return {
    ...base, ...sensors, name: product || label, usagePercent: number(use, 0, 100),
    memory: memory("vram", number(used), number(total)),
  };
}

function queryNvidia() {
  return tryRun("nvidia-smi", [
    "--query-gpu=pci.bus_id,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,name",
    "--format=csv,noheader,nounits",
  ], COMMAND_TIMEOUT_MS);
}

export async function readLinuxGpus(root = "/sys/class/drm", query = queryNvidia): Promise<Gpu[]> {
  const [output, drm] = await Promise.all([
    query(),
    entries(root).then((names) => Promise.all(
      names.filter((name) => /^card\d+$/.test(name)).map((card) => readDrmCard(root, card)),
    )),
  ]);
  const cards = new Map<string, Gpu>();
  for (const card of drm) if (card) cards.set(card.id, card);
  for (const card of parseNvidiaGpus(output ?? "")) cards.set(card.id, card);
  return [...cards.values()].sort((a, b) => a.id.localeCompare(b.id));
}

async function collectGpus(): Promise<Gpu[]> {
  if (process.platform === "linux") return readLinuxGpus();
  if (process.platform !== "darwin") return [];
  const raw = await tryRun("/usr/sbin/ioreg", ["-r", "-c", "IOAccelerator", "-d", "1", "-l", "-w", "0"], COMMAND_TIMEOUT_MS);
  const chip = cpus()[0]?.model;
  return parseAppleGpus(raw ?? "", chip?.startsWith("Apple ") ? chip : "Apple GPU");
}

let cached: { cards: Gpu[]; until: number } | undefined;
let inFlight: Promise<{ cards: Gpu[] }> | undefined;

/** Only the Overview polls GPUs. Concurrent viewers share one native sample. */
export async function readGpusHandler(): Promise<{ cards: Gpu[] }> {
  if (cached && Date.now() < cached.until) return { cards: cached.cards };
  if (!inFlight) {
    inFlight = collectGpus().then((cards) => {
      cached = { cards, until: Date.now() + SAMPLE_CACHE_MS };
      return { cards };
    }).finally(() => { inFlight = undefined; });
  }
  return inFlight;
}
