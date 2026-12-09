import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { readDocker } from "../shared/docker";
import { readServices } from "../shared/services";
import type { MachineScreenProps } from "./compat";
import { BoardButton, BoardDot, BoardText, board } from "./dashboard-ui";
import { DockerTab } from "./docker";
import { ContextMenuProvider } from "./menu";
import { OverviewTab } from "./overview";
import { ServicesTab } from "./services";

export type TabId = "overview" | "services" | "docker";

const tabs: readonly { key: TabId; title: string; interval: number }[] = [
  { key: "overview", title: "Overview", interval: 3 },
  { key: "services", title: "Ports & services", interval: 5 },
  { key: "docker", title: "Docker", interval: 5 },
];

function selectedTab(params: MachineScreenProps["params"]): TabId {
  return params?.tab === "services" || params?.tab === "docker" ? params.tab : "overview";
}

export function MachineStatusSurface(props: MachineScreenProps & { openWidgetSettings?: () => void }) {
  const { theme, layout, host } = props;
  const colors = theme.colors;
  const linked = selectedTab(props.params);
  const [tab, setTab] = useState<TabId>(linked);
  const [paused, setPaused] = useState<Record<TabId, boolean>>({ overview: false, services: false, docker: false });
  useEffect(() => setTab(linked), [linked]);
  const readPorts = useRpc(readServices);
  const readContainers = useRpc(readDocker);
  // Load both badge counts once. Only the active tab keeps polling.
  const { data: ports } = useQuery({ queryKey: ["machine-status", "services", host.id], queryFn: () => readPorts({}),
    enabled: !paused.services, staleTime: 30_000, refetchOnWindowFocus: false });
  const { data: docker } = useQuery({ queryKey: ["machine-status", "docker", host.id], queryFn: () => readContainers({}),
    enabled: !paused.docker, staleTime: 30_000, refetchOnWindowFocus: false });
  const counts = {
    overview: undefined,
    services: ports?.ports.filter((port) => port.relevance === "dev").length,
    docker: docker?.available ? `${docker.containers.filter((container) => container.running).length}/${docker.containers.length}` : undefined,
  };
  const interval = tabs.find((entry) => entry.key === tab)?.interval ?? 3;

  return <ContextMenuProvider chrome={{ theme, compact: layout.compact }}>
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <View style={[board.row, {
        paddingHorizontal: layout.compact ? 12 : 20, flexWrap: "wrap", gap: layout.compact ? 8 : 20,
        borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border,
      }]}>
        <View accessibilityRole="tablist" style={[board.row, { gap: layout.compact ? 10 : 20 }]}>
          {tabs.map((entry) => <Pressable key={entry.key} accessibilityRole="tab" accessibilityLabel={entry.title}
            aria-selected={tab === entry.key} accessibilityState={{ selected: tab === entry.key }}
            onPress={() => setTab(entry.key)} style={[board.row, {
              minHeight: 43, borderBottomWidth: 2, gap: 6,
              borderBottomColor: tab === entry.key ? colors.foreground : "transparent",
            }]}>
            <BoardText colors={colors} muted={tab !== entry.key} style={{ fontWeight: "600", fontSize: layout.compact ? 12 : 13 }}>
              {entry.title}
            </BoardText>
            {counts[entry.key] === undefined ? null : <View style={{ backgroundColor: colors.surface2, paddingHorizontal: 6, borderRadius: 6 }}>
              <BoardText colors={colors} style={board.caption}>{counts[entry.key]}</BoardText>
            </View>}
          </Pressable>)}
        </View>
        <View style={[board.row, { marginLeft: "auto", paddingVertical: 5 }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={paused[tab] ? "Resume sampling" : "Pause sampling"}
            onPress={() => setPaused((value) => ({ ...value, [tab]: !value[tab] }))}
            style={[board.row, { height: 28, paddingHorizontal: 9, paddingVertical: 4, gap: 6, borderRadius: 7,
              borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surface1 }]}>
            <BoardDot color={paused[tab] ? colors.foregroundMuted : colors.statusSuccess} />
            <BoardText colors={colors} style={board.muted}>{paused[tab] ? "Paused" : `Live · ${interval} s`}</BoardText>
          </Pressable>
          {props.openWidgetSettings ? <BoardButton colors={colors} iconOnly icon="Settings" label="Machine widget settings"
            onPress={props.openWidgetSettings} /> : null}
        </View>
      </View>
      {tab === "overview" ? <OverviewTab key={host.id} {...props} paused={paused.overview} /> : null}
      {tab === "services" ? <ServicesTab key={host.id} {...props} paused={paused.services} /> : null}
      {tab === "docker" ? <DockerTab key={host.id} {...props} paused={paused.docker} /> : null}
    </View>
  </ContextMenuProvider>;
}
