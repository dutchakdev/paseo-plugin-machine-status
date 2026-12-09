import { useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import React, { useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { readServices, type PortRow, type ServiceRow } from "../shared/services";
import { BoardButton, BoardCard, BoardDot, BoardPage, BoardSearch, BoardSegments, BoardText, BoardToggle, board, type MachineColors } from "./dashboard-ui";

function portGroup(port: PortRow, colors: MachineColors) {
  if (port.attribution?.kind === "docker") return {
    id: `docker:${port.composeProject ?? ""}`, label: port.composeProject ?? "Docker",
    tag: "D", description: port.composeProject ? "Docker compose" : undefined, color: colors.accent,
  };
  if (port.attribution?.kind === "agent" || port.attribution?.kind === "agent-child") return {
    id: "agents", label: "Agents", tag: "A", description: "started by coding agents", color: colors.accent,
  };
  const label = port.attribution?.label ?? port.command ?? "";
  if (/paseo/i.test(label)) return { id: "paseo", label: "Paseo", tag: "P", color: colors.statusWarning };
  if (/\b(?:ollama|llama-server|mlx_lm|lm studio|vllm)\b/i.test(label)) return {
    id: "models", label: "Local models", tag: "M", color: colors.foregroundMuted,
  };
  return port.relevance === "system"
    ? { id: "system", label: "System ports", tag: "S", color: colors.foregroundMuted }
    : { id: "other", label: "Other services", tag: "O", color: colors.foregroundMuted };
}

function PortLine({ row, colors, compact }: { row: PortRow; colors: MachineColors; compact: boolean }) {
  const [copied, setCopied] = useState(false);
  const label = row.attribution?.label ?? row.command ?? (row.owner === "other" ? "another user" : "unknown");
  const description = row.attribution?.detail;
  const reachable = row.scope !== "local";
  return <View style={[board.row, { minHeight: 45, paddingHorizontal: 8, gap: 8 }]}>
    <View style={[board.row, { width: compact ? 66 : 90, gap: compact ? 8 : 16 }]}>
      <BoardDot color={reachable ? colors.statusWarning : colors.foregroundMuted} />
      <BoardText colors={colors} style={{ fontSize: 17, fontWeight: "700" }}>{row.port}</BoardText>
    </View>
    <View style={{ width: compact ? 34 : 46, alignItems: "flex-start" }}>
      <View style={{ borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingHorizontal: 4, borderRadius: 4 }}>
        <BoardText colors={colors} muted style={[board.caption, { fontSize: 10 }]}>{row.protocol.toUpperCase()}</BoardText>
      </View>
    </View>
    {!compact ? <BoardText colors={colors} muted lines={1} style={{ width: 122, fontSize: 12 }}>{row.address}</BoardText> : null}
    <View style={board.grow}>
      <BoardText colors={colors} lines={1} style={{ fontWeight: "500" }}>{label}</BoardText>
      {description || compact ? <BoardText colors={colors} muted lines={1} style={board.caption}>
        {[compact ? row.address : null, description].filter(Boolean).join(" · ")}
      </BoardText> : null}
    </View>
    {!compact ? <BoardText colors={colors} muted style={{ width: 68, textAlign: "right", fontSize: 12 }}>{row.pid ?? "—"}</BoardText> : null}
    <View style={{ width: compact ? 30 : 92, alignItems: "flex-end" }}>
      {row.url ? <BoardButton colors={colors} iconOnly icon="ArrowUpRight" label={`Open port ${row.port}`}
        onPress={() => void Linking.openURL(row.url!).catch(() => undefined)} />
      : row.protocol === "tcp" && typeof copyText === "function" ? <BoardButton colors={colors} iconOnly icon={copied ? "Check" : "Copy"}
        label={`Copy localhost:${row.port}`} onPress={() => void copyText(`localhost:${row.port}`).then(() => setCopied(true), () => undefined)} /> : null}
    </View>
  </View>;
}

function ServiceCard({ service, children, colors }: { service: ServiceRow; children: ServiceRow[]; colors: MachineColors }) {
  const ports = [...new Set([service, ...children].flatMap((entry) => entry.ports))].sort((a, b) => a - b);
  const processes = new Map<string, number>();
  for (const child of children) processes.set(child.name, (processes.get(child.name) ?? 0) + 1);
  return <View style={{ backgroundColor: colors.surface2, borderRadius: 8, paddingVertical: 9, paddingHorizontal: 10, gap: 3 }}>
    <View style={board.row}>
      <BoardDot color={service.source === "agent" ? colors.accent : colors.statusSuccess} size={7} />
      <BoardText colors={colors} lines={1} style={board.grow}>{service.name}</BoardText>
      {ports.length ? <BoardText colors={colors} muted lines={1} style={board.caption}>
        {ports.length === 1 ? "port " : "ports "}{ports.join(", ")}
      </BoardText> : null}
    </View>
    <BoardText colors={colors} muted lines={1} style={[board.caption, { marginLeft: 15 }]}>
      {service.subtitle}{children.length ? " · background processes" : ""}
    </BoardText>
    {processes.size ? <View style={[board.row, { marginLeft: 15, flexWrap: "wrap", gap: 4 }]}>
      {[...processes].map(([name, count]) => <View key={name} style={{ backgroundColor: colors.surface1, paddingHorizontal: 5, borderRadius: 4 }}>
        <BoardText colors={colors} style={board.caption}>{name}{count > 1 ? ` ×${count}` : ""}</BoardText>
      </View>)}
    </View> : null}
  </View>;
}

export function ServicesTab({ theme, layout, host, paused }: PluginSurfaceProps & { paused: boolean }) {
  const colors = theme.colors;
  const read = useRpc(readServices);
  const { data, error } = useQuery({
    queryKey: ["machine-status", "services", host.id], queryFn: () => read({}),
    enabled: !paused, refetchInterval: paused ? false : 5_000, refetchOnWindowFocus: !paused,
  });
  const [showSystem, setShowSystem] = useState(false);
  const [showOther, setShowOther] = useState(false);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"all" | "reach" | "loop">("all");
  const [width, setWidth] = useState(1200);
  const compact = layout.compact || width < 810;
  const needle = query.trim().toLowerCase();
  const allPorts = data?.ports ?? [];
  const systemCount = allPorts.filter((port) => port.relevance === "system").length;
  const visible = allPorts.filter((port) =>
    (showSystem || port.relevance !== "system")
    && (scope === "all" || (scope === "reach" ? port.scope !== "local" : port.scope === "local"))
    && (needle === "" || [port.port, port.pid, port.address, port.command, port.attribution?.label, port.attribution?.detail, port.composeProject]
      .some((value) => value != null && String(value).toLowerCase().includes(needle))));
  const groups = new Map<string, { group: ReturnType<typeof portGroup>; ports: PortRow[] }>();
  for (const port of visible) {
    const group = portGroup(port, colors);
    const previous = groups.get(group.id);
    if (previous) previous.ports.push(port);
    else groups.set(group.id, { group, ports: [port] });
  }
  const ordered = [...groups.values()].sort((a, b) => groupOrder(a.group.id) - groupOrder(b.group.id));
  const allServices = data?.services ?? [];
  const agents = allServices.filter((service) => service.source === "agent");
  const agentPids = new Set(agents.flatMap((service) => service.pid === null ? [] : [service.pid]));
  const belongsToAgent = (service: ServiceRow) => service.agentRootPid !== undefined && agentPids.has(service.agentRootPid);
  const other = allServices.filter((service) => service.source !== "agent" && !belongsToAgent(service));

  return <BoardPage colors={colors} compact={layout.compact}>
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ gap: 16 }}>
      <View style={[board.row, { flexWrap: "wrap", gap: 10 }]}>
        <BoardSearch colors={colors} label="Port, process or project" value={query} onChange={setQuery}
          style={{ width: compact ? "100%" : 322 }} />
        <BoardSegments colors={colors} value={scope} options={[
          { key: "all", label: "All" }, { key: "reach", label: "Reachable", dot: colors.statusWarning },
          { key: "loop", label: "Loopback only", dot: colors.foregroundMuted },
        ]} onChange={setScope} />
        <BoardToggle colors={colors} label={`System ports  ${systemCount}`} checked={showSystem} onPress={() => setShowSystem(!showSystem)} />
        {data ? <BoardText colors={colors} muted style={[board.muted, { marginLeft: "auto" }]}>
          {visible.length} of {allPorts.length} listening
        </BoardText> : null}
      </View>
      {error ? <BoardText colors={colors} style={{ color: colors.statusDanger }}>{error.message}</BoardText> : null}
      <View style={{ flexDirection: compact ? "column" : "row", gap: 16, alignItems: "flex-start" }}>
        <BoardCard colors={colors} style={[compact ? { alignSelf: "stretch" } : { flex: 2.25 }, { padding: 8, gap: 0 }]}>
          <View style={[board.row, { minHeight: 30, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
            <BoardText colors={colors} muted style={[board.caption, { width: compact ? 66 : 90, paddingLeft: compact ? 16 : 24 }]}>Port</BoardText>
            <BoardText colors={colors} muted style={[board.caption, { width: compact ? 34 : 46 }]}>Proto</BoardText>
            {!compact ? <BoardText colors={colors} muted style={[board.caption, { width: 122 }]}>Bound to</BoardText> : null}
            <BoardText colors={colors} muted style={[board.caption, board.grow]}>Process</BoardText>
            {!compact ? <BoardText colors={colors} muted style={[board.caption, { width: 68, textAlign: "right" }]}>PID</BoardText> : null}
            <View style={{ width: compact ? 30 : 92 }} />
          </View>
          {ordered.map(({ group, ports }) => <View key={group.id} style={{ paddingTop: 6 }}>
            <View style={[board.row, { minHeight: 34, paddingHorizontal: 8 }]}>
              <View style={{ width: 18, height: 18, backgroundColor: group.color, borderRadius: 5, alignItems: "center", justifyContent: "center" }}>
                <BoardText colors={colors} style={{ fontSize: 10, fontWeight: "700", color: colors.surface0 }}>{group.tag}</BoardText>
              </View>
              <BoardText colors={colors} style={[board.muted, board.title]}>{group.label}</BoardText>
              {group.description ? <BoardText colors={colors} muted style={board.caption}>{group.description}</BoardText> : null}
            </View>
            {ports.map((row) => <PortLine key={row.id} row={row} colors={colors} compact={compact} />)}
          </View>)}
          {data && visible.length === 0 ? <BoardText colors={colors} muted style={{ padding: 10 }}>No ports match this filter.</BoardText> : null}
        </BoardCard>
        <BoardCard colors={colors} style={compact ? { alignSelf: "stretch" } : { flex: 1 }}>
          <View style={board.spread}>
            <BoardText colors={colors} style={board.title}>Running apps</BoardText>
            <BoardText colors={colors} muted style={board.caption}>{allServices.length} services</BoardText>
          </View>
          {agents.map((service) => <ServiceCard key={service.id} service={service} colors={colors}
            children={allServices.filter((child) => child.agentRootPid !== undefined && child.agentRootPid === service.pid)} />)}
          {other.length ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: showOther }} onPress={() => setShowOther(!showOther)}
            style={[board.spread, { padding: 8, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderStyle: "dashed", borderColor: colors.border }]}>
            <BoardText colors={colors}>{showOther ? "⌃" : "⌄"}  Other services</BoardText>
            <BoardText colors={colors} muted style={board.muted}>{other.length}</BoardText>
          </Pressable> : null}
          {showOther ? other.map((service) => <ServiceCard key={service.id} colors={colors} service={service} children={[]} />) : null}
          {data?.notes.map((note) => <BoardText key={note} colors={colors} muted style={board.caption}>{note}</BoardText>)}
        </BoardCard>
      </View>
    </View>
  </BoardPage>;
}

function groupOrder(id: string) {
  return id.startsWith("docker:") ? 0 : ["agents", "paseo", "models", "other", "system"].indexOf(id) + 1;
}
