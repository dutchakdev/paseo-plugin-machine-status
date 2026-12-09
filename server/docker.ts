import { createHash } from "node:crypto";
import type { z } from "zod";
import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { findDockerCli, requireDockerCli } from "./docker-cli";
import { describeError, run, runStreams, tryRun } from "./exec";
import type {
  controlContainer,
  controlEngine,
  pruneDocker,
  readContainerLogs,
  readDocker,
  removeImage,
  DockerContainer,
  DockerEngine,
  DockerImage,
  DockerUsageRow,
} from "../shared/docker";

type ReadOutput = z.output<typeof readDocker.output>;
type ControlInput = z.output<typeof controlContainer.input>;
type PruneInput = z.output<typeof pruneDocker.input>;
type EngineInput = z.output<typeof controlEngine.input>;
type LogsInput = z.output<typeof readContainerLogs.input>;
type ImageInput = z.output<typeof removeImage.input>;

const PS_FORMAT = '{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.State}}\t{{.Status}}\t{{.Ports}}\t{{.Label "com.docker.compose.project"}}\t{{.Label "com.docker.compose.service"}}';

/**
 * Docker reports sizes in SI units in `system df` (`5.874GB`) and binary units in
 * `stats` (`31.39MiB`). Both appear, so both are read.
 */
const UNITS: Record<string, number> = {
  B: 1,
  KB: 1000,
  MB: 1000 ** 2,
  GB: 1000 ** 3,
  TB: 1000 ** 4,
  KIB: 1024,
  MIB: 1024 ** 2,
  GIB: 1024 ** 3,
  TIB: 1024 ** 4,
};

export function parseDockerSize(value: string): number {
  const match = /^\s*([\d.]+)\s*([A-Za-z]*)\s*$/.exec(value);
  if (!match) return 0;
  return Number(match[1]) * (UNITS[match[2].toUpperCase()] ?? 1);
}

export function parseContainers(raw: string): DockerContainer[] {
  const containers: DockerContainer[] = [];
  for (const line of raw.split("\n")) {
    const [id, name, image, state, status, ports, composeProject, composeService] = line.split("\t");
    if (!id || !name) continue;
    const published = new Set<number>();
    // "0.0.0.0:5653->5432/tcp, [::]:5653->5432/tcp" — the published side is what
    // is reachable from this machine.
    for (const match of (ports ?? "").matchAll(/:(\d+)->/g)) published.add(Number(match[1]));
    containers.push({
      id,
      name,
      image: image ?? "",
      state: state ?? "",
      status: status ?? "",
      ports: [...published].sort((left, right) => left - right),
      running: state === "running",
      ...(composeProject ? { composeProject } : {}),
      ...(composeService ? { composeService } : {}),
    });
  }
  return containers;
}

const VOLUME_LABEL = "Local Volumes";

/**
 * Reads `docker system df`. Volumes are marked unsafe to reclaim: they are where
 * container data lives, and the biggest reclaimable number on a dev machine is
 * usually a database someone still wants.
 */
export function parseSystemDf(raw: string): DockerUsageRow[] {
  const rows: DockerUsageRow[] = [];
  for (const line of raw.split("\n").slice(1)) {
    const match = /^(\S+(?: \S+)?)\s+(\d+)\s+(\d+)\s+([\d.]+\s*\w+)\s+([\d.]+\s*\w+)/.exec(line.trim());
    if (!match) continue;
    const label = match[1];
    rows.push({
      label,
      total: Number(match[2]),
      active: Number(match[3]),
      sizeBytes: parseDockerSize(match[4]),
      reclaimableBytes: parseDockerSize(match[5]),
      safeToReclaim: label !== VOLUME_LABEL,
    });
  }
  return rows;
}

export function parseImages(raw: string): DockerImage[] {
  const images: DockerImage[] = [];
  for (const line of raw.split("\n")) {
    const [id, reference, size, created] = line.split("\t");
    if (!id || !reference) continue;
    images.push({
      id,
      reference,
      sizeBytes: parseDockerSize(size ?? "0B"),
      created: created ?? "",
      // An untagged image is a leftover layer set, which is what prune targets.
      dangling: reference.startsWith("<none>"),
    });
  }
  return images;
}

const DESKTOP_SOCKETS = {
  Docker: [".docker/run/docker.sock"],
  OrbStack: [".orbstack/run/docker.sock"],
  "Rancher Desktop": [".rd/docker.sock"],
};
type DesktopApp = keyof typeof DESKTOP_SOCKETS;

export function engineForSocket(socket: string, home: string, colimaHome: string): DesktopApp | "Colima" | null {
  const colimaPath = relative(colimaHome, socket);
  if (/^(?:[\w][\w.-]*\/)?docker\.sock$/.test(colimaPath)) return "Colima";
  return (Object.keys(DESKTOP_SOCKETS) as DesktopApp[]).find((app) =>
    DESKTOP_SOCKETS[app].some((path) => join(home, path) === socket)) ?? null;
}

async function selectedEngine(cli: string | null): Promise<{ label: string | null; desktopApp: DesktopApp | null }> {
  if (process.platform !== "darwin") return { label: null, desktopApp: null };
  const home = homedir();
  // DOCKER_CONTEXT overrides DOCKER_HOST. Otherwise an explicit host wins over the saved context.
  const endpoint = (!process.env.DOCKER_CONTEXT && process.env.DOCKER_HOST)
    || (cli ? (await tryRun(cli, ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], 2_000))?.trim() : undefined);
  const socket = endpoint?.startsWith("unix://") ? endpoint.slice("unix://".length) : null;
  const colimaHome = process.env.COLIMA_HOME && isAbsolute(process.env.COLIMA_HOME)
    ? process.env.COLIMA_HOME : join(home, ".colima");
  const canonicalSocket = socket && isAbsolute(socket) ? await realpath(socket).catch(() => socket) : null;
  const label = (socket && isAbsolute(socket) ? engineForSocket(socket, home, colimaHome) : null)
    ?? (canonicalSocket ? engineForSocket(canonicalSocket, home, colimaHome) : null);
  if (label === "Colima") return { label, desktopApp: null };

  const installed = async (app: DesktopApp) =>
    await stat(`/Applications/${app}.app`).then((entry) => entry.isDirectory(), () => false);
  if (label) return { label, desktopApp: await installed(label) ? label : null };
  // The default socket can point to the only installed desktop app when the app is stopped.
  if ((!cli && !endpoint) || (socket === "/var/run/docker.sock" && canonicalSocket === socket)) {
    const candidates = (await Promise.all((Object.keys(DESKTOP_SOCKETS) as DesktopApp[])
      .map(async (app) => await installed(app) ? app : null))).filter((app) => app !== null);
    if (candidates.length === 1) return { label: candidates[0], desktopApp: candidates[0] };
  }
  return { label: null, desktopApp: null };
}

/**
 * Distinguishes "no engine installed" from "installed but not running". Only the
 * second one is worth offering a Start button for.
 */
export async function readEngine(cli?: string | null): Promise<DockerEngine> {
  if (cli === undefined) cli = await findDockerCli();
  const [version, target] = await Promise.all([
    cli ? tryRun(cli, ["version", "--format", "{{.Server.Version}}"], 5_000) : null,
    selectedEngine(cli),
  ]);
  const canManageService = target.desktopApp !== null;
  const app = target.label;
  if (version?.trim()) return { canManageService, state: "running", version: version.trim(), app };
  const hasCli = cli !== null && (process.platform === "darwin" || await tryRun(cli, ["--version"], 2_000) !== null);
  return { canManageService, state: hasCli || app ? "stopped" : "missing", version: null, app };
}

export async function readDockerHandler(): Promise<ReadOutput> {
  const collectedAt = new Date().toISOString();
  const cli = await findDockerCli();
  const engine = await readEngine(cli);

  if (cli === null || engine.state !== "running") {
    return {
      engine,
      available: false,
      reason:
        engine.state === "missing"
          ? "Docker CLI and engine were not found on the Paseo host."
          : engine.canManageService
            ? `${engine.app} is installed but not running.`
            : `${engine.app ?? "Docker"} is unreachable. Check the engine, Docker context and daemon user permissions.`,
      collectedAt,
      containers: [],
      images: [],
      usage: [],
      notes: [],
    };
  }

  const target = await dockerCommandTarget(cli);
  const targetArgs = target?.args ?? [];
  const [psRaw, dfRaw, imagesRaw] = await Promise.all([
    tryRun(cli, [...targetArgs, "ps", "-a", "--format", PS_FORMAT], 10_000),
    tryRun(cli, [...targetArgs, "system", "df"], 15_000),
    tryRun(cli, [...targetArgs, "images", "--format", "{{.ID}}\t{{.Repository}}:{{.Tag}}\t{{.Size}}\t{{.CreatedSince}}"], 10_000),
  ]);

  const containers = parseContainers(psRaw ?? "");
  const usage = parseSystemDf(dfRaw ?? "");
  const notes: string[] = [];

  const volumes = usage.find((row) => row.label === VOLUME_LABEL);
  if (volumes && volumes.reclaimableBytes > 0) {
    notes.push(
      "Unused volumes are counted as reclaimable by Docker, but they hold container data — this panel never offers to remove them.",
    );
  }
  if (dfRaw === null) notes.push("Disk usage was not readable.");

  return {
    engine,
    available: true,
    reason: null,
    collectedAt,
    containers,
    images: parseImages(imagesRaw ?? ""),
    usage,
    ...(target ? { targetToken: target.token } : {}),
    notes,
  };
}

/**
 * Starting the engine is a launch, not a daemon command: Docker Desktop owns its
 * own VM and comes up over tens of seconds, so this returns as soon as the app
 * has been asked and the panel polls until the daemon answers.
 */
export async function controlEngineHandler({ action }: EngineInput) {
  const { desktopApp: app, label } = await selectedEngine(await findDockerCli());
  if (!app) return { ok: false, error: `Manage ${label ?? "the Docker service"} on the host.` };
  try {
    if (action === "start") {
      await run("/usr/bin/open", ["-a", app], 15_000);
    } else {
      await run("/usr/bin/osascript", ["-e", `quit app "${app}"`], 20_000);
    }
    return { ok: true, error: null };
  } catch (error) {
    console.error(`[machine-status] docker engine ${action} failed`, error);
    return { ok: false, error: describeError(error) };
  }
}

export async function readContainerLogsHandler({ id, lines }: LogsInput) {
  try {
    const { stdout, stderr } = await runStreams(
      await requireDockerCli(),
      ["logs", "--tail", String(lines), "--timestamps", id],
      20_000,
    );
    return { ok: true, text: `${stdout}${stderr}`.trimEnd(), error: null };
  } catch (error) {
    return { ok: false, text: "", error: describeError(error) };
  }
}

export async function removeImageHandler({ id }: ImageInput) {
  try {
    await run(await requireDockerCli(), ["rmi", id], 60_000);
    return { ok: true, error: null };
  } catch (error) {
    console.error(`[machine-status] docker rmi failed for ${id}`, error);
    return { ok: false, error: describeError(error) };
  }
}

export async function controlContainerHandler({ id, action }: ControlInput) {
  try {
    // `remove` is only ever reached through the confirmation menu in the panel.
    const args = action === "remove" ? ["rm", id] : [action, id];
    await run(await requireDockerCli(), args, 60_000);
    return { ok: true, error: null };
  } catch (error) {
    console.error(`[machine-status] docker ${action} failed for ${id}`, error);
    return { ok: false, error: describeError(error) };
  }
}

/** Matches the "Total reclaimed space: 1.234GB" line Docker prints after a prune. */
export function parseReclaimed(raw: string): number {
  const match = /Total reclaimed space:\s*([\d.]+\s*\w+)/i.exec(raw);
  return match ? parseDockerSize(match[1]) : 0;
}

/** Keep a confirmed cleanup tied to the context behind the displayed inventory. */
async function dockerCommandTarget(cli: string) {
  const explicitHost = process.env.DOCKER_CONTEXT ? undefined : process.env.DOCKER_HOST;
  const context = explicitHost ? null : (await tryRun(cli, ["context", "show"], 2_000))?.trim();
  const endpoint = explicitHost || (context
    ? (await tryRun(cli, ["context", "inspect", context, "--format", "{{.Endpoints.docker.Host}}"], 2_000))?.trim()
    : undefined);
  if (!endpoint) return null;
  const args = explicitHost ? ["--host", explicitHost] : ["--context", context!];
  const token = createHash("sha256").update(JSON.stringify([context, endpoint])).digest("hex");
  return { args, token };
}

export async function pruneDockerHandler({ target, targetToken }: PruneInput) {
  const commands: Record<PruneInput["target"], string[]> = {
    containers: ["container", "prune", "-f"],
    images: ["image", "prune", "-f"],
    "unused-images": ["image", "prune", "-a", "-f"],
    "build-cache": ["builder", "prune", "-a", "-f"],
  };
  try {
    const cli = await requireDockerCli();
    const confirmed = targetToken ? await dockerCommandTarget(cli) : null;
    if (targetToken && confirmed?.token !== targetToken) {
      return { ok: false, reclaimedBytes: 0, error: "Docker context changed. Refresh before confirming cleanup again." };
    }
    return { ok: true, reclaimedBytes: parseReclaimed(await run(cli, [...(confirmed?.args ?? []), ...commands[target]], 120_000)), error: null };
  } catch (error) {
    console.error(`[machine-status] docker prune ${target} failed`, error);
    return { ok: false, reclaimedBytes: 0, error: describeError(error) };
  }
}
