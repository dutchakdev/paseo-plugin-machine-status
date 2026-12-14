import os from "node:os";
import path from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { z } from "zod";
import { describeError, tryRun } from "./exec";
import { envAgentRoots, listAgents, matchAgentRoots, ownersByPid, readAgentIds, type AgentRef, type AgentRoot } from "./attribution";
import { tryDocker } from "./docker-cli";
import { ancestorsOf, cwdOf, readTable, type RawProcess } from "./processes";

// Agent-root matching moved beside the CPU attribution that shares it.
export { binaryMatchesProvider, matchAgentRoots, type AgentRoot } from "./attribution";
import {
  classifyRelevance,
  friendlyName,
  httpUrlFor,
  parseLsofAddress,
  parseNetstatAddress,
  portKey,
  scopeOf,
} from "../shared/services-classify";
import type { PortRow, ServiceRow, readServices } from "../shared/services";

type Output = z.output<typeof readServices.output>;

/* -------------------------------------------------------------------------- */
/* Parsers                                                                      */
/* -------------------------------------------------------------------------- */

export interface Listener {
  protocol: "tcp" | "udp";
  address: string;
  port: number;
}

/**
 * netstat sees every listener on the machine, including other users'. lsof sees
 * only what this user may inspect. netstat therefore defines the list and lsof
 * fills in ownership, so a root-owned port is reported as unattributable rather
 * than omitted.
 */
export function parseNetstatListeners(raw: string): Listener[] {
  const listeners: Listener[] = [];
  for (const line of raw.split("\n")) {
    const match = line.match(/^(tcp|udp)\S*\s+\d+\s+\d+\s+(\S+)\s+(\S+)\s*(\S*)\s*$/);
    if (!match) continue;
    const [, protocol, local, foreign, state] = match;
    if (protocol === "tcp" && state !== "LISTEN") continue;
    if (protocol === "udp" && foreign !== "*.*") continue;
    const parsed = parseNetstatAddress(local);
    if (!parsed) continue;
    listeners.push({ protocol: protocol as "tcp" | "udp", ...parsed });
  }
  return listeners;
}

export function parseSs(raw: string, knownPids: ReadonlySet<number> = new Set()) {
  const listeners: Listener[] = [];
  const sockets: LsofSocket[] = [];
  for (const line of raw.split("\n")) {
    const row = /^\s*(tcp|udp)\s+(LISTEN|UNCONN)\s+\d+\s+\d+\s+(\S+)\s+\S+\s*(.*)$/.exec(line);
    if (!row) continue;
    const address = parseLsofAddress(row[3]);
    if (!address) continue;
    const listener = { protocol: row[1] as Listener["protocol"], ...address };
    listeners.push(listener);
    // A fork can appear before the listener in ss until exec closes inherited
    // descriptors. Prefer an owner in the process snapshot, keeping new listeners.
    const owners = Array.from(row[4].matchAll(/"([^"]*)",pid=(\d+),/g));
    const owner = owners.find((match) => knownPids.has(Number(match[2]))) ?? owners[0];
    if (owner) sockets.push({ ...listener, command: owner[1], pid: Number(owner[2]) });
  }
  return { listeners, sockets };
}

export interface LsofSocket extends Listener {
  pid: number;
  command: string;
}

/**
 * Reads `lsof -F` field output. Fields arrive as a stream: `p` opens a process,
 * `c` names it, and every following `n` is one socket belonging to it.
 * `+c 0` is required, or commands are truncated to nine characters.
 */
export function parseLsofSockets(raw: string, protocol: "tcp" | "udp"): LsofSocket[] {
  const sockets: LsofSocket[] = [];
  let pid: number | null = null;
  let command = "";

  for (const line of raw.split("\n")) {
    const tag = line[0];
    const value = line.slice(1);
    if (tag === "p") {
      pid = Number(value);
      command = "";
    } else if (tag === "c") {
      command = value;
    } else if (tag === "n" && pid !== null) {
      const parsed = parseLsofAddress(value);
      if (parsed) sockets.push({ protocol, pid, command, ...parsed });
    }
  }
  return sockets;
}

export interface DockerContainer {
  name: string;
  image: string;
  ports: number[];
  composeProject?: string;
}

export function parseDockerPs(raw: string): DockerContainer[] {
  const containers: DockerContainer[] = [];
  for (const line of raw.split("\n")) {
    const [name, image, ports, composeProject] = line.split("\t");
    if (!name || !image) continue;
    const published = new Set<number>();
    // "0.0.0.0:5653->5432/tcp, [::]:5653->5432/tcp" — only the published side matters.
    for (const match of (ports ?? "").matchAll(/:(\d+)->/g)) published.add(Number(match[1]));
    containers.push({ name, image, ports: [...published].sort((a, b) => a - b), ...(composeProject ? { composeProject } : {}) });
  }
  return containers;
}

/* -------------------------------------------------------------------------- */
/* Process-tree attribution                                                     */
/* -------------------------------------------------------------------------- */

/** Every process below `pid`, excluding `pid` itself. */
export function descendantsOf(pid: number, table: readonly RawProcess[]): RawProcess[] {
  const children = new Map<number, RawProcess[]>();
  for (const entry of table) {
    const bucket = children.get(entry.ppid);
    if (bucket) bucket.push(entry);
    else children.set(entry.ppid, [entry]);
  }

  const found: RawProcess[] = [];
  const seen = new Set<number>([pid]);
  const queue = [pid];
  while (queue.length > 0) {
    for (const child of children.get(queue.shift()!) ?? []) {
      if (seen.has(child.pid)) continue;
      seen.add(child.pid);
      found.push(child);
      queue.push(child.pid);
    }
  }
  return found;
}

const SCOPE_WIDTH = { public: 3, lan: 2, local: 1 } as const;

/**
 * One process bound to one port on both IPv4 and IPv6 is one service, and
 * `kubectl port-forward` produces exactly that. Rows are collapsed per process,
 * keeping the widest bind, because that is the one that decides reachability.
 * Sockets with no visible owner stay separate: without a PID there is no evidence
 * they are the same thing.
 */
export function collapseDuplicateBinds<T extends { protocol: string; port: number; pid: number | null; address: string; scope: "public" | "lan" | "local" }>(
  rows: readonly T[],
): T[] {
  const widest = new Map<string, T>();
  for (const row of rows) {
    const key = `${row.protocol}:${row.port}:${row.pid ?? `@${row.address}`}`;
    const current = widest.get(key);
    if (!current) {
      widest.set(key, row);
      continue;
    }
    const better =
      SCOPE_WIDTH[row.scope] > SCOPE_WIDTH[current.scope] ||
      (SCOPE_WIDTH[row.scope] === SCOPE_WIDTH[current.scope] &&
        !row.address.includes(":") &&
        current.address.includes(":"));
    if (better) widest.set(key, row);
  }
  return [...widest.values()];
}

/* -------------------------------------------------------------------------- */
/* Collection                                                                   */
/* -------------------------------------------------------------------------- */


export async function readServicesHandler(
  _input: unknown,
  context: PluginHandlerContext,
): Promise<Output> {
  const linux = process.platform === "linux";
  if (!linux && process.platform !== "darwin") {
    throw new Error(
      `machine-status inspects ports on macOS and Linux; this daemon runs on ${process.platform}.`,
    );
  }

  const notes: string[] = [];

  const [netstatTcp, netstatUdp, lsofTcp, lsofUdp, table, dockerRaw, ssRaw] = await Promise.all([
    linux ? null : tryRun("/usr/sbin/netstat", ["-an", "-p", "tcp"], 8_000),
    linux ? null : tryRun("/usr/sbin/netstat", ["-an", "-p", "udp"], 8_000),
    linux ? null : tryRun("/usr/sbin/lsof", ["-iTCP", "-sTCP:LISTEN", "-P", "-n", "+c", "0", "-Fpcn"], 8_000),
    linux ? null : tryRun("/usr/sbin/lsof", ["-iUDP", "-P", "-n", "+c", "0", "-Fpcn"], 8_000),
    readTable(),
    tryDocker(["ps", "--format", '{{.Names}}\t{{.Image}}\t{{.Ports}}\t{{.Label "com.docker.compose.project"}}'], 4_000),
    linux ? tryRun("ss", ["-H", "-lntup"], 8_000) : null,
  ]);
  const ss = parseSs(ssRaw ?? "", linux ? new Set(table.map(({ pid }) => pid)) : undefined);
  if (linux && ssRaw === null) notes.push("Listening sockets unavailable. Install iproute2 and make ss available on the daemon PATH.");
  // lsof's command column is a bare name; `ps` has the full path, and the path is
  // what separates /System/Library/... from ~/.venv/bin/python.
  const commandByPid = new Map(table.map((entry) => [entry.pid, entry.command]));
  const home = os.homedir();
  const sockets = linux ? ss.sockets : [
    ...parseLsofSockets(lsofTcp ?? "", "tcp"),
    ...parseLsofSockets(lsofUdp ?? "", "udp"),
  ];
  const byKey = new Map(sockets.map((socket) => [portKey(socket.protocol, socket.address, socket.port), socket]));

  // --- agent roots -----------------------------------------------------------
  const daemonPid = process.ppid;
  const ownChain = ancestorsOf(process.pid, table);

  let agents: AgentRef[] = [];
  try {
    agents = await listAgents(context.paseo);
  } catch (error) {
    notes.push(`Agent list unavailable, so ports are not attributed to agents: ${describeError(error)}`);
  }

  // The agent id in a child's environment names its agent exactly; provider and
  // cwd matching covers daemons that do not set it.
  const children = table.filter((entry) => entry.ppid === daemonPid);
  const inheritedId = process.env.PASEO_AGENT_ID ?? null;
  const envIds = agents.length > 0 ? await readAgentIds([...new Set([...children.map((child) => child.pid), ...sockets.map((socket) => socket.pid)])]) : new Map<number, string>();
  const envRoots = envAgentRoots(children, envIds, agents, inheritedId).filter((root) => !ownChain.has(root.pid));
  const claimed = new Set(envRoots.map((root) => root.id));
  const rest = children.filter((child) => !envRoots.some((root) => root.pid === child.pid));
  const withCwd = await Promise.all(rest.map(async (child) => ({ ...child, cwd: await cwdOf(child.pid) })));
  const roots: AgentRoot[] = [
    ...envRoots,
    ...matchAgentRoots(withCwd, agents.filter((agent) => !claimed.has(agent.id)), ownChain),
  ];

  /** pid -> the agent it ultimately belongs to. */
  const ownerByPid = new Map<number, AgentRoot>();
  const childrenByRoot = new Map<number, RawProcess[]>();
  for (const root of roots) {
    ownerByPid.set(root.pid, root);
    const descendants = descendantsOf(root.pid, table);
    childrenByRoot.set(root.pid, descendants);
    for (const descendant of descendants) ownerByPid.set(descendant.pid, root);
  }

  const detachedPids = new Set<number>();
  if (linux) {
    const detached = ownersByPid({ table, envIds, agents, inheritedId });
    const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
    for (const socket of sockets) {
      const { pid } = socket;
      if (ownChain.has(pid) || ownerByPid.has(pid)) continue;
      // A listener can start after the shared process snapshot. Its own agent
      // ID still proves ownership when the fresh socket read has a PID.
      const id = envIds.get(pid);
      const agent = detached.get(pid) ?? (id && id !== inheritedId ? agentsById.get(id) : undefined);
      if (!agent) continue;
      detachedPids.add(pid);
      ownerByPid.set(pid, { ...agent, pid, command: commandByPid.get(pid) ?? socket.command });
    }
  }

  const containers = parseDockerPs(dockerRaw ?? "");
  const dockerByPort = new Map<number, DockerContainer>();
  for (const container of containers) {
    for (const port of container.ports) dockerByPort.set(port, container);
  }

  // --- ports -----------------------------------------------------------------
  const listeners = linux ? ss.listeners : [
    ...parseNetstatListeners(netstatTcp ?? ""),
    ...parseNetstatListeners(netstatUdp ?? ""),
    ...sockets.filter((socket) => socket.protocol === "tcp"),
  ];
  const seen = new Set<string>();
  const ports: PortRow[] = [];
  let hidden = 0;

  for (const listener of listeners) {
    const key = portKey(listener.protocol, listener.address, listener.port);
    if (seen.has(key)) continue;
    seen.add(key);

    const socket = byKey.get(key) ?? null;
    const scope = scopeOf(listener.address);
    const owner = socket ? ("you" as const) : ("other" as const);
    if (!socket) hidden += 1;

    const agent = socket ? ownerByPid.get(socket.pid) : undefined;
    const container = dockerByPort.get(listener.port);

    const isAgentRoot = agent?.pid === socket?.pid && !detachedPids.has(socket?.pid ?? 0);
    const attribution = agent
      ? {
          kind: (isAgentRoot ? "agent" : "agent-child") as "agent" | "agent-child",
          label: agent.title || agent.provider,
          detail:
            isAgentRoot
              ? `${agent.provider} agent`
              : `started by the ${agent.provider} agent in ${path.basename(agent.cwd) || agent.cwd}`,
        }
      : container
        ? { kind: "docker" as const, label: container.name, detail: container.image }
        : socket
          ? { kind: "process" as const, label: friendlyName(socket.command), detail: socket.command }
          : null;

    const resolvedCommand =
      (socket ? commandByPid.get(socket.pid) : undefined) ?? socket?.command ?? "";

    ports.push({
      id: key,
      port: listener.port,
      protocol: listener.protocol,
      address: listener.address,
      scope,
      pid: socket?.pid ?? null,
      command: socket?.command ?? null,
      owner,
      relevance: classifyRelevance({
        kind: attribution?.kind ?? null,
        command: resolvedCommand,
        owner,
        home,
      }),
      attribution,
      composeProject: attribution?.kind === "docker" ? container?.composeProject : undefined,
      url: httpUrlFor({ protocol: listener.protocol, scope, port: listener.port }),
    });
  }
  const collapsed = collapseDuplicateBinds(ports).sort((left, right) => left.port - right.port);

  if (hidden > 0) {
    notes.push(
      `${hidden} listening socket${hidden === 1 ? "" : "s"} have no visible owner. This can happen when they belong to another user.`,
    );
  }
  if (dockerRaw === null) notes.push("Docker was not reachable, so containers are not listed.");

  // --- services --------------------------------------------------------------
  const portsByPid = new Map<number, number[]>();
  for (const row of collapsed) {
    if (row.pid === null) continue;
    portsByPid.set(row.pid, [...(portsByPid.get(row.pid) ?? []), row.port]);
  }

  const services: ServiceRow[] = [];
  for (const root of roots) {
    services.push({
      id: `agent-${root.pid}`,
      name: root.title || `${root.provider} agent`,
      subtitle: `${root.provider} · ${path.basename(root.cwd) || root.cwd}`,
      ports: portsByPid.get(root.pid) ?? [],
      status: "running",
      source: "agent",
      relevance: "dev",
      pid: root.pid,
    });
    for (const child of childrenByRoot.get(root.pid) ?? []) {
      services.push({
        id: `agent-child-${child.pid}`,
        name: friendlyName(child.command),
        subtitle: `background process of the ${root.provider} agent`,
        ports: portsByPid.get(child.pid) ?? [],
        status: "running",
        source: "agent-child",
        relevance: "dev",
        pid: child.pid,
        agentRootPid: root.pid,
      });
    }
  }
  for (const container of containers) {
    services.push({
      id: `docker-${container.name}`,
      name: container.name,
      subtitle: container.image,
      ports: container.ports,
      status: "running",
      source: "docker",
      relevance: "dev",
      pid: null,
    });
  }
  for (const [pid, list] of portsByPid) {
    if (ownerByPid.has(pid) && !detachedPids.has(pid)) continue;
    const detached = detachedPids.has(pid) ? ownerByPid.get(pid) : undefined;
    const socket = sockets.find((entry) => entry.pid === pid);
    if (!socket) continue;
    const command = commandByPid.get(pid) ?? socket.command;
    services.push({
      id: `listener-${pid}`,
      name: friendlyName(command),
      subtitle: detached ? `started by ${detached.title || detached.provider}` : `PID ${pid}`,
      ports: [...new Set(list)].sort((a, b) => a - b),
      status: "running",
      source: detached ? "agent-child" : "listener",
      relevance: detached ? "dev" : classifyRelevance({ kind: "process", command, owner: "you", home }),
      pid,
    });
  }

  return { collectedAt: new Date().toISOString(), ports: collapsed, services, notes };
}
