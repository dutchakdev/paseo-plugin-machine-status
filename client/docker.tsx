import { useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import React, { useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import {
  controlContainer, controlEngine, pruneDocker, readContainerLogs, readDocker, removeImage,
  type DockerContainer, type DockerImage, type DockerPruneTarget, type DockerUsageRow,
} from "../shared/docker";
import { formatBytes } from "../shared/format";
import { BoardBar, BoardButton, BoardCard, BoardDot, BoardPage, BoardSearch, BoardText, board, type MachineColors } from "./dashboard-ui";
import { contextMenuTriggers, useContextMenu, type ContextMenuItem } from "./menu";

const usageOrder = ["Images", "Local Volumes", "Build Cache", "Containers"] as const;
const cleanupTitles: Record<DockerPruneTarget, string> = {
  "build-cache": "Prune build cache",
  "unused-images": "Remove unused images",
  containers: "Remove stopped containers",
  images: "Remove dangling images",
};
const cleanupWarnings: Record<DockerPruneTarget, string> = {
  "build-cache": "Remove unused build cache? Future builds may take longer.",
  "unused-images": "Remove all images without a container, including tagged images? They may need to be pulled again.",
  containers: "Remove every stopped container? Their writable layers will be deleted.",
  images: "Remove dangling images? Tagged images stay.",
};
type Action = "start" | "stop" | "restart" | "remove";
type ContainerGroup = { name: string; key: string; compose: boolean; containers: DockerContainer[] };

function usageColor(index: number, colors: MachineColors) {
  return [colors.accent, colors.statusSuccess, colors.statusWarning, colors.foregroundMuted][index];
}

function UsageBar({ colors, rows, total }: { colors: MachineColors; rows: (DockerUsageRow | undefined)[]; total: number }) {
  return <View style={{ flexDirection: "row", height: 12, borderRadius: 4, overflow: "hidden", backgroundColor: colors.surface2 }}>
    {rows.map((row, index) => {
      if (!row?.sizeBytes || total <= 0) return null;
      const color = usageColor(index, colors);
      const reclaimable = row.safeToReclaim ? Math.min(100, 100 * row.reclaimableBytes / row.sizeBytes) : 0;
      return <View key={row.label} style={{ width: `${100 * row.sizeBytes / total}%`, height: 12, backgroundColor: color,
        borderRightWidth: index < rows.length - 1 ? 1 : 0, borderRightColor: colors.surface1 }}>
        {reclaimable ? <View style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: `${reclaimable}%`, overflow: "hidden" }}>
          {Array.from({ length: 30 }, (_, i) => <View key={i} style={{
            position: "absolute", top: -7, left: `${i * 3.6 - 2}%`, height: 28, width: 3,
            transform: [{ rotate: "45deg" }], backgroundColor: colors.surface1, opacity: 0.6,
          }} />)}
        </View> : null}
      </View>;
    })}
  </View>;
}

function usageLabel(row: DockerUsageRow, index: number) {
  const label = index === 1 ? "Volumes" : index === 2 ? "Build cache" : row.label;
  return `${label} · ${row.active} of ${row.total} ${index === 3 ? "active" : "in use"}`;
}

export function DockerTab({ theme, layout, host, paused }: PluginSurfaceProps & { paused: boolean }) {
  const colors = theme.colors;
  const read = useRpc(readDocker);
  const control = useRpc(controlContainer);
  const prune = useRpc(pruneDocker);
  const engineControl = useRpc(controlEngine);
  const logs = useRpc(readContainerLogs);
  const dropImage = useRpc(removeImage);
  const openMenu = useContextMenu();
  const [width, setWidth] = useState(1200);
  const compact = layout.compact || width < 880;
  const [search, setSearch] = useState("");
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [confirmPrune, setConfirmPrune] = useState<{ target: DockerPruneTarget; targetToken?: string } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [openContainer, setOpenContainer] = useState<string | null>(null);
  const [engineStarting, setEngineStarting] = useState(false);

  const docker = useQuery({
    queryKey: ["machine-status", "docker", host.id], queryFn: () => read({}),
    enabled: !paused, refetchInterval: paused || openContainer || confirmPrune ? false : 5_000,
    refetchOnWindowFocus: !paused && !openContainer && !confirmPrune,
  });
  const act = useMutation({
    mutationFn: async ({ ids, action }: { ids: string[]; action: Action }) => {
      const errors: string[] = [];
      for (const id of ids) {
        try {
          const result = await control({ id, action });
          if (!result.ok) errors.push(result.error ?? `Could not ${action} ${id}`);
        } catch (error) { errors.push(String(error)); }
      }
      return errors;
    },
    onSettled: () => { setOpenContainer(null); void docker.refetch(); },
  });
  const clean = useMutation({
    mutationFn: ({ target, targetToken }: { target: DockerPruneTarget; targetToken?: string }) => prune({ target, targetToken }),
    onSettled: () => { setConfirmPrune(null); void docker.refetch(); },
  });
  const engine = useMutation({
    mutationFn: (action: "start" | "quit") => engineControl({ action }),
    onSuccess: (result, action) => setEngineStarting(result.ok && action === "start"),
    onSettled: () => void docker.refetch(),
  });
  const viewLogs = useMutation({
    mutationFn: (container: DockerContainer) =>
      logs({ id: container.id, lines: 200 }).then((result) => ({ ...result, name: container.name })),
    onSettled: () => setOpenContainer(null),
  });
  const remove = useMutation({ mutationFn: (id: string) => dropImage({ id }), onSettled: () => void docker.refetch() });

  const data = docker.data;
  const containers = data?.containers ?? [];
  const running = containers.filter((container) => container.running);
  const query = search.trim().toLowerCase();
  const shownImages = (data?.images ?? []).filter((image) => !query || image.reference.toLowerCase().includes(query) || image.id.includes(query))
    .sort((a, b) => b.sizeBytes - a.sizeBytes);
  const allImages = data?.images ?? [];
  const dangling = new Set(allImages.filter((image) => image.dangling).map((image) => image.id)).size;
  const groups = new Map<string, ContainerGroup>();
  for (const container of containers) {
    const key = container.composeProject ? `compose:${container.composeProject}` : "standalone";
    let group = groups.get(key);
    if (!group) {
      group = { name: container.composeProject ?? "Standalone", key, compose: Boolean(container.composeProject), containers: [] };
      groups.set(key, group);
    }
    group.containers.push(container);
  }
  const usage = usageOrder.map((label) => data?.usage.find((entry) => entry.label === label));
  const matchingGroups = [...groups.values()].map((group) => ({
    group,
    visible: group.containers.filter((container) => !query || [group.name, container.name, container.image,
      container.composeService, ...container.ports].some((field) => String(field ?? "").toLowerCase().includes(query))),
  })).filter(({ visible }) => visible.length > 0).sort((a, b) => Number(b.group.compose) - Number(a.group.compose));
  const diskTotal = usage.reduce((sum, row) => sum + (row?.sizeBytes ?? 0), 0);
  const freeable = usage.reduce((sum, row) => sum + (row?.safeToReclaim ? row.reclaimableBytes : 0), 0);
  const stopped = containers.length - running.length;
  const cleanup = [
    { target: "build-cache", row: usage[2], enabled: (usage[2]?.reclaimableBytes ?? 0) > 0,
      action: `Clean ${formatBytes(usage[2]?.reclaimableBytes ?? 0)}`, info: `${usage[2]?.total ?? 0} entries, ${usage[2]?.active ?? 0} in use` },
    { target: "unused-images", row: usage[0], enabled: (usage[0]?.reclaimableBytes ?? 0) > 0,
      action: `Clean ${formatBytes(usage[0]?.reclaimableBytes ?? 0)}`,
      info: `${Math.max(0, (usage[0]?.total ?? 0) - (usage[0]?.active ?? 0))} images no container uses` },
    { target: "containers", row: usage[3], enabled: stopped > 0, action: `Remove ${stopped}`,
      info: `${stopped} stopped ${stopped === 1 ? "container" : "containers"}` },
    { target: "images", enabled: dangling > 0, action: `Remove ${dangling}`, info: `${dangling} untagged ${dangling === 1 ? "image" : "images"}` },
  ] as const;

  const confirmContainers = (label: string, members: DockerContainer[], action: Action, x = 12, y = 52) => {
    if (!members.length || act.isPending) return;
    const ids = members.map((container) => container.id);
    setOpenContainer(ids[0]);
    openMenu({
      x, y, title: `${action[0].toUpperCase() + action.slice(1)} ${label}?`,
      items: [
        { id: "confirm", label: `Confirm ${action}`, tone: action === "restart" ? undefined : "danger",
          onSelect: () => act.mutate({ ids, action }) },
        { id: "cancel", label: "Cancel", onSelect: () => setOpenContainer(null) },
      ],
      onDismiss: () => setOpenContainer(null),
    });
  };

  const containerMenu = (container: DockerContainer, x: number, y: number) => {
    setOpenContainer(container.id);
    act.reset();
    const items: ContextMenuItem[] = [{ id: "logs", label: "View logs", onSelect: () => viewLogs.mutate(container) }];
    if (container.running) {
      items.push(
        { id: "restart", label: "Restart…", onSelect: () => confirmContainers(container.name, [container], "restart", x, y) },
        { id: "stop", label: "Stop…", tone: "danger", onSelect: () => confirmContainers(container.name, [container], "stop", x, y) });
    } else {
      items.push(
        { id: "start", label: "Start", onSelect: () => act.mutate({ ids: [container.id], action: "start" }) },
        { id: "remove", label: "Remove…", tone: "danger", onSelect: () => confirmContainers(container.name, [container], "remove", x, y) });
    }
    openMenu({ x, y, title: `${container.name} · ${container.state}`, items, onDismiss: () => setOpenContainer(null) });
  };

  const imageMenu = (image: DockerImage, x: number, y: number) => {
    openMenu({ x, y, title: `Remove ${image.reference}?`, items: [
      { id: "remove", label: "Confirm remove", tone: "danger", onSelect: () => remove.mutate(image.id) },
      { id: "cancel", label: "Cancel", onSelect: () => undefined },
    ] });
  };

  const engineAction = (action: "start" | "quit") => {
    if (action === "start") { engine.mutate("start"); return; }
    openMenu({ x: 20, y: 62, title: `Quit ${data?.engine.app ?? "Docker"}? Every running container stops.`, items: [
      { id: "quit", label: "Confirm quit", tone: "danger", onSelect: () => engine.mutate("quit") },
      { id: "cancel", label: "Cancel", onSelect: () => undefined },
    ] });
  };

  return <BoardPage colors={colors} compact={layout.compact}>
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ gap: 16 }}>
      <View style={[board.row, { flexWrap: "wrap", columnGap: 14 }]}>
        <View style={board.row}>
          <BoardDot color={data?.available ? colors.statusSuccess : colors.foregroundMuted} />
          <BoardText colors={colors} style={board.title}>
            {data?.available ? `${data.engine.app ?? "Docker"} is running`
              : data?.reason ?? (engineStarting ? "Starting Docker…" : "Reading Docker…")}
          </BoardText>
        </View>
        {data?.available ? <>
          <BoardText colors={colors} muted style={board.muted}>Engine v{data.engine.version}</BoardText>
          <BoardText colors={colors} muted style={board.muted}>{running.length} of {containers.length} containers up</BoardText>
          <BoardText colors={colors} muted style={board.muted}>{allImages.length} images</BoardText>
          <BoardText colors={colors} muted style={board.muted}>{formatBytes(diskTotal)} on disk</BoardText>
        </> : null}
        {data?.engine.canManageService && data.engine.state !== "missing" ? <BoardButton colors={colors}
          label={data.available ? "Quit…" : "Start"} disabled={engine.isPending}
          onPress={() => engineAction(data.available ? "quit" : "start")} /> : null}
        <BoardSearch colors={colors} label="Container, image or port" value={search} onChange={setSearch}
          style={{ marginLeft: "auto", width: compact ? "100%" : 282 }} />
      </View>
      {[docker.error?.message, engine.error?.message, engine.data?.error, act.error?.message, ...(act.data ?? []),
        clean.error?.message, clean.data?.error, remove.error?.message, remove.data?.error, viewLogs.error?.message,
      ].filter((message): message is string => Boolean(message)).map((message, i) =>
        <BoardText key={i} colors={colors} style={{ color: colors.statusDanger }}>{message}</BoardText>)}
      {viewLogs.data ? <BoardCard colors={colors}>
        <View style={board.spread}>
          <BoardText colors={colors} style={board.title}>Logs · {viewLogs.data.name}</BoardText>
          <BoardButton colors={colors} label="Dismiss" onPress={() => viewLogs.reset()} />
        </View>
        <Text selectable style={{ color: viewLogs.data.error ? colors.statusDanger : colors.foregroundMuted, fontFamily: "monospace", fontSize: 12 }}>
          {viewLogs.data.error ?? (viewLogs.data.text || "This container has produced no output.")}
        </Text>
      </BoardCard> : null}
      {data?.available ? <View style={{ flexDirection: compact ? "column" : "row", alignItems: "flex-start", gap: 16 }}>
        <BoardCard colors={colors} style={[compact ? { alignSelf: "stretch" } : { flex: 2.36 }, { gap: 4 }]}>
          {matchingGroups.map(({ group, visible }) => {
            const live = group.containers.filter((container) => container.running);
            return <View key={group.key} style={{ gap: 3 }}>
              <View style={[board.row, { minHeight: 32, flexWrap: "wrap", gap: 8 }]}>
                <Pressable accessibilityRole="button" accessibilityLabel={group.name} accessibilityState={{ expanded: !closed[group.key] }}
                  onPress={() => setClosed((value) => ({ ...value, [group.key]: !value[group.key] }))}
                  style={[board.row, { minHeight: 32, minWidth: 72 }]}>
                  <BoardText colors={colors} muted style={{ width: 16, textAlign: "center" }}>{closed[group.key] ? "›" : "⌄"}</BoardText>
                  <BoardText colors={colors} style={board.title}>{group.name}</BoardText>
                </Pressable>
                {group.compose ? <BoardText colors={colors} muted style={board.caption}>compose project</BoardText> : null}
                <View style={[board.row, { gap: 3 }]}>
                  {group.containers.slice(0, 8).map((container) => <BoardDot size={6} key={container.id}
                    color={container.running ? colors.statusSuccess : colors.foregroundMuted} />)}
                </View>
                <BoardText colors={colors} muted style={board.caption}>{live.length} of {group.containers.length} up</BoardText>
                {group.compose && live.length ? <View style={[board.row, { marginLeft: "auto", gap: 4 }]}>
                  <BoardButton colors={colors} icon="RotateCw" iconOnly label={`Restart ${group.name}`} disabled={act.isPending}
                    onPress={() => confirmContainers(`${live.length} running containers in ${group.name}`, live, "restart")} />
                  <BoardButton colors={colors} icon="Square" iconOnly label={`Stop ${group.name}`} disabled={act.isPending}
                    onPress={() => confirmContainers(`${live.length} running containers in ${group.name}`, live, "stop")} />
                </View> : null}
              </View>
              {!closed[group.key] ? visible.map((container) => {
                const healthy = /\(healthy\)/.test(container.status);
                const status = container.status.replace(/ \(healthy\)$/, "");
                return <View key={container.id} {...contextMenuTriggers((x, y) => containerMenu(container, x, y))}
                  style={[board.row, { paddingLeft: 15, minHeight: 45, gap: 10, flexWrap: compact ? "wrap" : "nowrap" }]}>
                  <BoardDot color={container.running ? colors.statusSuccess : colors.foregroundMuted} />
                  <Pressable accessibilityRole="button" accessibilityLabel={`Container ${container.name}`}
                    onPress={(event) => containerMenu(container, event.nativeEvent.pageX, event.nativeEvent.pageY)}
                    style={board.grow}>
                    <BoardText colors={colors} muted={!container.running} lines={1} style={{ fontWeight: "600" }}>
                      {container.composeService ?? container.name}
                    </BoardText>
                    <BoardText colors={colors} muted lines={1} style={board.caption}>
                      {container.image}{container.composeService ? ` · ${container.name}` : ""}
                    </BoardText>
                  </Pressable>
                  <View style={[board.row, { width: compact ? 66 : 85, flexWrap: "wrap", gap: 3 }]}>
                    {container.ports.map((port) => <Pressable key={port} accessibilityRole="button" accessibilityLabel={`Open port ${port}`}
                      onPress={() => void Linking.openURL(`http://127.0.0.1:${port}`).catch(() => undefined)}
                      style={{ backgroundColor: colors.surface2, borderRadius: 6, paddingHorizontal: 6 }}>
                      <BoardText colors={colors} style={{ color: colors.accent, fontSize: 12 }}>:{port} ↗</BoardText>
                    </Pressable>)}
                  </View>
                  <View style={[board.row, { width: compact ? undefined : 178, flexWrap: "wrap", gap: 5 }]}>
                    <BoardText colors={colors} muted={!container.running} lines={1} style={{ fontSize: 12, flexShrink: 1 }}>{status}</BoardText>
                    {healthy ? <View style={{ paddingHorizontal: 5, borderRadius: 4, backgroundColor: colors.surface2 }}>
                      <BoardText colors={colors} style={{ fontSize: 10, color: colors.statusSuccess }}>healthy</BoardText>
                    </View> : null}
                  </View>
                  <View style={{ width: 66, alignItems: "flex-end" }}>
                    {!container.running ? <BoardButton colors={colors} icon="Play" label="Start" disabled={act.isPending}
                      onPress={() => act.mutate({ ids: [container.id], action: "start" })} /> : null}
                  </View>
                </View>;
              }) : null}
            </View>;
          })}
          {!matchingGroups.length ? (
            <BoardText colors={colors} muted style={board.muted}>No matching containers.</BoardText>
          ) : null}
        </BoardCard>
        <View style={[compact ? { alignSelf: "stretch" } : { flex: 1, minWidth: 290 }, { gap: 16 }]}>
          <BoardCard colors={colors}>
            <View style={board.spread}>
              <BoardText colors={colors} style={board.title}>Disk usage</BoardText>
              <BoardText colors={colors} style={{ fontSize: 20, lineHeight: 24, fontWeight: "700" }}>{formatBytes(diskTotal)}</BoardText>
            </View>
            <UsageBar colors={colors} rows={usage} total={diskTotal} />
            <View style={{ gap: 4 }}>
              {usage.map((row, index) => row ? <View key={row.label} style={board.row}>
                <BoardDot color={usageColor(index, colors)} square />
                <BoardText colors={colors} muted style={[board.grow, board.muted]}>{usageLabel(row, index)}</BoardText>
                <BoardText colors={colors} muted style={board.caption}>{row.safeToReclaim ? `${formatBytes(row.reclaimableBytes)} free` : "keeps data"}</BoardText>
                <BoardText colors={colors} style={[board.muted, { fontWeight: "700" }]}>{formatBytes(row.sizeBytes)}</BoardText>
              </View> : null)}
            </View>
            <View style={{ backgroundColor: colors.border, height: StyleSheet.hairlineWidth }} />
            <View style={board.spread}>
              <BoardText colors={colors} style={[board.title, board.muted]}>Free up space</BoardText>
              <BoardText colors={colors} muted style={board.muted}>up to {formatBytes(freeable)}</BoardText>
            </View>
            {cleanup.map((item) => <View key={item.target} style={{ backgroundColor: colors.surface2, borderRadius: 8, padding: 8, gap: 7 }}>
              <View style={board.row}>
                <View style={board.grow}>
                  <BoardText colors={colors} style={board.muted}>{cleanupTitles[item.target]}</BoardText>
                  <BoardText colors={colors} muted style={board.caption}>
                    {item.enabled ? item.info + ("row" in item && item.row?.reclaimableBytes ? ` · ${formatBytes(item.row.reclaimableBytes)}` : "") : "Nothing to remove right now"}
                  </BoardText>
                </View>
                {confirmPrune?.target !== item.target ? <BoardButton colors={colors}
                  label={item.enabled ? item.action : "Nothing to clean"} disabled={!item.enabled || clean.isPending}
                  onPress={() => { clean.reset(); setConfirmPrune({ target: item.target, targetToken: data.targetToken }); }} /> : null}
              </View>
              {confirmPrune?.target === item.target ? <View style={{ gap: 6 }}>
                <BoardText colors={colors} muted style={board.muted}>{cleanupWarnings[item.target]}</BoardText>
                <View style={[board.row, { justifyContent: "flex-end" }]}>
                  <BoardButton colors={colors} label="Cancel" disabled={clean.isPending} onPress={() => setConfirmPrune(null)} />
                  <BoardButton colors={colors} label={clean.isPending ? "Removing…" : "Remove"} danger
                    disabled={clean.isPending} onPress={() => clean.mutate(confirmPrune)} />
                </View>
              </View> : null}
            </View>)}
            {clean.data?.ok ? <BoardText colors={colors} style={{ color: colors.statusSuccess }}>Freed {formatBytes(clean.data.reclaimedBytes)}</BoardText> : null}
          </BoardCard>
          <BoardCard colors={colors}>
            <View style={board.row}>
              <BoardText colors={colors} style={board.title}>Images</BoardText>
              <BoardText colors={colors} muted style={board.caption}>largest first</BoardText>
              <BoardText colors={colors} muted style={[board.caption, { marginLeft: "auto" }]}>{allImages.length} · {dangling} untagged</BoardText>
            </View>
            {(showAll ? shownImages : shownImages.slice(0, 8)).map((image) => (
              <Pressable key={`${image.id}:${image.reference}`} accessibilityRole="button" accessibilityLabel={image.reference}
                onPress={(event) => imageMenu(image, event.nativeEvent.pageX, event.nativeEvent.pageY)}
                {...contextMenuTriggers((x, y) => imageMenu(image, x, y))}
                style={[board.row, { minHeight: 23 }]}>
                <BoardDot color={containers.some((container) => container.image === image.reference || container.image === image.id)
                  ? colors.statusSuccess : colors.foregroundMuted} size={7} />
                <BoardText colors={colors} lines={1} style={[board.muted, board.grow]}>{image.reference}</BoardText>
                <View style={{ width: 60 }}><BoardBar colors={colors} height={4}
                  parts={[{ value: 100 * image.sizeBytes / Math.max(1, shownImages[0].sizeBytes), color: colors.accent }]} /></View>
                <BoardText colors={colors} muted style={[board.muted, { textAlign: "right", width: 65 }]}>{formatBytes(image.sizeBytes)}</BoardText>
              </Pressable>
            ))}
            {!shownImages.length ? <BoardText colors={colors} muted style={board.muted}>No matching images.</BoardText> : null}
            {shownImages.length > 8 ? <Pressable accessibilityRole="button" onPress={() => setShowAll(!showAll)} style={{ paddingVertical: 6 }}>
              <BoardText colors={colors} muted style={board.muted}>{showAll ? "Show fewer" : `Show ${shownImages.length - 8} more`}</BoardText>
            </Pressable> : null}
          </BoardCard>
          {data.notes.map((note) => <BoardText key={note} colors={colors} muted style={board.caption}>{note}</BoardText>)}
        </View>
      </View> : null}
    </View>
  </BoardPage>;
}
