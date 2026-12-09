import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import React, { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { CpuAttribution } from "../shared/attribution";
import { killProcess, listProcesses, type ProcessEntry } from "../shared/contracts";
import { formatBytes } from "../shared/format";
import { explainProcess, type Explanation } from "../shared/explain";
import { contextMenuTriggers, useContextMenu, type ContextMenuItem } from "./menu";
import { useChromeStyles, type Chrome } from "./ui";
import { paletteFor, STATUS, type VizPalette } from "../shared/viz";
import { BoardBar, BoardCard, BoardDot, BoardSearch, BoardText, BoardToggle, board } from "./dashboard-ui";


/**
 * Auto-refresh pauses while a menu is open: a list that reorders under the
 * cursor is how the wrong PID gets terminated.
 */
export function ProcessesSection({
  chrome,
  hostId,
  paused,
  owners,
}: {
  chrome: Chrome;
  hostId: string;
  paused: boolean;
  owners?: CpuAttribution;
}) {
  const colors = chrome.theme.colors;
  const palette = paletteFor(colors.surface0);
  const styles = useChromeStyles(chrome);
  const list = useRpc(listProcesses);
  const kill = useRpc(killProcess);
  const explain = useRpc(explainProcess);
  const openMenu = useContextMenu();

  const [sortBy, setSortBy] = useState<"cpu" | "memory" | "average" | "name">("cpu");
  const [ascending, setAscending] = useState(false);
  const [search, setSearch] = useState("");
  const [merge, setMerge] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [activePid, setActivePid] = useState<number | null>(null);
  /** Where the menu was opened, so a confirmation submenu appears in the same place. */
  const anchor = useRef({ x: 0, y: 0 });

  const processes = useQuery({
    queryKey: ["machine-status", "processes", hostId, "overview", sortBy, ascending, search],
    queryFn: () => list({ sortBy, direction: ascending ? "asc" : "desc", search, limit: 50 }),
    refetchInterval: paused || activePid !== null ? false : 3_000,
    refetchOnWindowFocus: !paused,
  });

  const items = processes.data?.items ?? [];
  const groups = new Map<string, ProcessEntry[]>();
  const ownerByPid = new Map(owners?.groups.flatMap((group) => group.top.map((item) => [item.pid, group.kind] as const)) ?? []);
  for (const item of items) {
    const key = merge ? item.name.replace(/ \(deleted\)$/, "") : String(item.pid);
    const group = groups.get(key) ?? [];
    groups.set(key, [...group, item]);
  }
  const rows = [...groups].map(([id, group]) => {
    const first = group[0];
    const groupName = group.length > 1 ? id : first.name;
    const cpu = group.reduce((sum, item) => sum + item.cpuPercent, 0);
    const memory = group.reduce((sum, item) => sum + item.memoryBytes, 0);
    const averages = group.flatMap((item) => item.lifetimeCpuPercent === null ? [] : [item.lifetimeCpuPercent]);
    const min = averages.length ? Math.min(...averages) : null;
    const max = averages.length ? Math.max(...averages) : null;
    return { id, group, name: groupName, cpu, memory, min, max };
  });
  rows.sort((a, b) => {
    const value = sortBy === "name" ? a.name.localeCompare(b.name) : sortBy === "cpu" ? a.cpu - b.cpu
      : sortBy === "memory" ? a.memory - b.memory : (a.max ?? -1) - (b.max ?? -1);
    return value * (ascending ? 1 : -1);
  });
  const shown = rows.slice(0, search.trim() ? 25 : 8);
  const peakCpu = Math.max(...shown.map((row) => row.cpu), 1);
  const sort = (column: typeof sortBy) => {
    if (sortBy === column) setAscending(!ascending);
    else { setSortBy(column); setAscending(column === "name"); }
  };

  const signal = useMutation({
    mutationFn: (variables: { pid: number; signal: "TERM" | "KILL" }) => kill(variables),
    onSettled: () => void processes.refetch(),
  });

  /**
   * The panel already knows the parent chain, the elapsed time, the ports and the
   * machine's state. Those facts answer "is this a problem" on their own, so the
   * verdict is computed here rather than delegated.
   */
  const investigate = useMutation({ mutationFn: (pid: number) => explain({ pid }) });

  /**
   * A destructive action gets its own menu rather than firing on the first click.
   * Re-opening at the same anchor keeps the two-step guarantee without turning
   * the menu into a dialog.
   */
  const confirmSignal = (item: ProcessEntry, kind: "TERM" | "KILL") => {
    setActivePid(item.pid);
    openMenu({
      ...anchor.current,
      title: kind === "TERM" ? `Terminate ${item.name}?` : `Force kill ${item.name}?`,
      items: [
        {
          id: "confirm",
          label: kind === "TERM" ? "Confirm — unsaved work is lost" : "Confirm — no cleanup runs",
          tone: "danger",
          onSelect: () => signal.mutate({ pid: item.pid, signal: kind }),
        },
        { id: "cancel", label: "Cancel", onSelect: () => setActivePid(null) },
      ],
      onDismiss: () => setActivePid(null),
    });
  };

  const menuFor = (item: ProcessEntry): ContextMenuItem[] => {
    const actions: ContextMenuItem[] = [
      {
        id: "explain",
        label: "What is this?",
        onSelect: () => investigate.mutate(item.pid),
      },
      { id: "term", label: "Terminate (SIGTERM)…", tone: "danger", onSelect: () => confirmSignal(item, "TERM") },
    ];
    if (signal.data?.pid === item.pid && signal.data.stillRunning) {
      actions.push({
        id: "kill",
        label: "Force kill (SIGKILL)…",
        tone: "danger",
        onSelect: () => confirmSignal(item, "KILL"),
      });
    }
    return actions;
  };

  const open = (item: ProcessEntry, x: number, y: number) => {
    if (item.guarded) return;
    anchor.current = { x, y };
    setActivePid(item.pid);
    signal.reset();
    investigate.reset();
    openMenu({ x, y, title: `${item.name} · PID ${item.pid}`, items: menuFor(item), onDismiss: () => setActivePid(null) });
  };

  const columns = [
    { id: "name", label: "Process" }, { id: "cpu", label: "CPU" },
    { id: "average", label: "Avg" }, { id: "memory", label: "Memory" },
  ] as const;
  const sizes = { cpu: chrome.compact ? 62 : 140, average: 50, memory: chrome.compact ? 62 : 90 };
  const averageLabel = (min: number | null, max: number | null) => min === null || max === null ? "—"
    : Math.round(min) === Math.round(max) ? `${Math.round(max)}%` : `${Math.round(min)}–${Math.round(max)}%`;

  const renderRow = (row: typeof rows[number], nested = false) => {
    const item = row.group[0];
    const merged = row.group.length > 1;
    const kind = ownerByPid.get(item.pid);
    const tint = kind === "agent" ? colors.accent : kind === "paseo" ? colors.statusWarning
      : kind === "system" ? colors.statusSuccess : colors.foregroundMuted;
    const protectedCount = row.group.filter((member) => member.guarded).length;
    const deletedCount = row.group.filter((member) => member.name.endsWith(" (deleted)")).length;
    const tags = merged ? [`×${row.group.length}`, protectedCount ? `${protectedCount} protected` : "", deletedCount ? `${deletedCount} deleted` : ""].filter(Boolean) : [];
    return <Pressable key={row.id} accessibilityRole="button"
      accessibilityLabel={merged ? `${row.name}, ${row.group.length} processes` : `${row.name}, PID ${item.pid}`}
      accessibilityState={{ disabled: !merged && item.guarded, expanded: merged ? expanded === row.id : undefined }}
      disabled={!merged && item.guarded}
      {...(!merged ? contextMenuTriggers((x, y) => open(item, x, y)) : {})}
      onPress={(event) => merged ? setExpanded(expanded === row.id ? null : row.id) : open(item, event.nativeEvent.pageX, event.nativeEvent.pageY)}
      style={({ pressed }) => [board.row, { minHeight: 36, paddingHorizontal: 8, paddingLeft: nested ? 22 : 8, borderRadius: 6,
        gap: 10, backgroundColor: pressed || activePid === item.pid ? colors.surface2 : "transparent" }]}>
      <View style={[board.row, board.grow, { gap: 6 }]}>
        <BoardDot color={tint} size={7} />
        <BoardText colors={colors} lines={1} style={{ fontWeight: "600", flexShrink: 1 }}>{row.name}</BoardText>
        {!chrome.compact ? tags.map((tag) => <View key={tag} style={{ paddingHorizontal: 5, borderRadius: 4, backgroundColor: colors.surface2 }}>
          <BoardText colors={colors} muted style={{ fontSize: 10, lineHeight: 14 }}>{tag}</BoardText>
        </View>) : null}
      </View>
      {!chrome.compact ? <BoardText colors={colors} muted lines={1} style={{ width: 76, fontSize: 12 }}>
        {merged ? `${row.group.length} processes` : item.guarded ? "protected" : item.pid}
      </BoardText> : null}
      <View style={[board.row, { width: sizes.cpu, gap: 8 }]}>
        <BoardText colors={colors} style={{ width: 46, fontWeight: "700", textAlign: "right" }}>{row.cpu.toFixed(1)}%</BoardText>
        {!chrome.compact ? <View style={board.grow}>
          <BoardBar colors={colors} height={4} parts={[{ color: colors.accent, value: 100 * row.cpu / peakCpu }]} />
        </View> : null}
      </View>
      {!chrome.compact ? <BoardText colors={colors} muted style={{ width: sizes.average, textAlign: "right", fontSize: 12 }}>
        {averageLabel(row.min, row.max)}
      </BoardText> : null}
      <BoardText colors={colors} style={{ width: sizes.memory, textAlign: "right", fontWeight: "600" }}>{formatBytes(row.memory)}</BoardText>
    </Pressable>;
  };

  return (
    <BoardCard colors={colors} style={{ paddingHorizontal: 8, gap: 0 }}>
      <View style={[board.row, { flexWrap: "wrap", paddingHorizontal: 8, marginBottom: 10 }]}>
        <BoardText colors={colors} style={board.title}>Processes</BoardText>
        <BoardSearch colors={colors} label="Filter by name or PID" value={search} onChange={(value) => setSearch(value.slice(0, 200))}
          style={{ flexBasis: 220, flexShrink: 1 }} />
        <BoardToggle colors={colors} label="Merge duplicates" checked={merge} onPress={() => { setMerge(!merge); setExpanded(null); }} />
        {!chrome.compact ? <BoardText colors={colors} muted style={[board.caption, { marginLeft: "auto" }]}>right-click a row for more</BoardText> : null}
      </View>
      {processes.error ? <BoardText colors={colors} style={{ color: colors.statusDanger, paddingHorizontal: 8 }}>{processes.error.message}</BoardText> : null}
      <View style={[board.row, { gap: 10, minHeight: 28, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
        {columns.map((column, index) => <React.Fragment key={column.id}>
          {index === 1 && !chrome.compact ? <BoardText colors={colors} muted style={[board.caption, { width: 76 }]}>PID</BoardText> : null}
          {chrome.compact && column.id === "average" ? null : <Pressable accessibilityRole="button"
            accessibilityLabel={`Sort by ${column.label}`} onPress={() => sort(column.id)}
            style={column.id === "name" ? board.grow : { width: sizes[column.id] }}>
            <BoardText colors={colors} muted={sortBy !== column.id} style={[board.caption, {
              fontWeight: sortBy === column.id ? "700" : "500", textAlign: column.id === "name" || column.id === "cpu" ? "left" : "right",
            }]}>{column.label}{sortBy === column.id ? ascending ? " ↑" : " ↓" : ""}</BoardText>
          </Pressable>}
        </React.Fragment>)}
      </View>
      {shown.map((row) => <React.Fragment key={row.id}>
        {renderRow(row)}
        {row.group.length > 1 && expanded === row.id ? row.group.map((item) => renderRow({
          id: String(item.pid), group: [item], name: item.name, cpu: item.cpuPercent, memory: item.memoryBytes,
          min: item.lifetimeCpuPercent, max: item.lifetimeCpuPercent,
        }, true)) : null}
      </React.Fragment>)}
      {processes.data && !shown.length ? <BoardText colors={colors} muted style={{ padding: 8 }}>No matching processes</BoardText> : null}
      {/* The menu is gone by the time an action finishes, so results land here. */}
      {investigate.isPending ? <Text style={styles.muted}>Gathering evidence…</Text> : null}
      {investigate.error ? (
        <Text style={styles.danger}>{(investigate.error as Error).message}</Text>
      ) : null}
      {investigate.isSuccess ? (
        <Verdict
          chrome={chrome}
          palette={palette}
          name={investigate.data.name}
          pid={investigate.data.pid}
          explanation={investigate.data.explanation}
          onDismiss={() => investigate.reset()}
        />
      ) : null}

      {signal.data ? (
        <Text style={signal.data.ok && !signal.data.stillRunning ? styles.value : styles.danger}>
          {signal.data.error
            ? signal.data.error
            : signal.data.stillRunning
              ? `PID ${signal.data.pid} ignored SIG${signal.data.signal} and is still running — right-click it again to force kill.`
              : `PID ${signal.data.pid} exited.`}
        </Text>
      ) : null}
    </BoardCard>
  );
}

const CONCERN_LABEL: Record<Explanation["concern"], string> = {
  none: "Nothing to do",
  watch: "Worth watching",
  act: "Worth acting on",
};

/** The verdict, shown where the question was asked. */
function Verdict({
  chrome,
  palette,
  name,
  pid,
  explanation,
  onDismiss,
}: {
  chrome: Chrome;
  palette: VizPalette;
  name: string;
  pid: number;
  explanation: Explanation;
  onDismiss: () => void;
}) {
  const styles = useChromeStyles(chrome);
  const tone =
    explanation.concern === "act"
      ? STATUS.critical
      : explanation.concern === "watch"
        ? STATUS.warning
        : palette.series[2];

  return (
    <View
      style={{
        marginTop: 4,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: palette.borderStrong,
        padding: chrome.compact ? 10 : 12,
        gap: 8,
      }}
    >
      <View style={styles.row}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tone }} />
          {/* The dot never carries the meaning alone. */}
          <Text style={styles.axis}>{CONCERN_LABEL[explanation.concern]}</Text>
          <Text style={styles.axis}>· PID {pid}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={onDismiss}>
          <Text style={styles.muted}>Dismiss</Text>
        </Pressable>
      </View>

      <Text style={[styles.value, { fontWeight: "600" }]} selectable>
        {explanation.headline}
      </Text>

      {explanation.findings.map((finding) => (
        <Text key={finding} style={styles.muted} selectable>
          · {finding}
        </Text>
      ))}

      {explanation.advice.length > 0 ? (
        <>
          <Text style={styles.axis}>WHAT TO DO</Text>
          {explanation.advice.map((step, index) => (
            <Text key={step} style={styles.value} selectable>
              {index + 1}. {step}
            </Text>
          ))}
        </>
      ) : null}
    </View>
  );
}
