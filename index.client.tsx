import { useSettings, type PluginClientContext } from "@getpaseo/plugin/client";
import React from "react";
import { openMachineScreen, registerMachineScreen, supportsScreenParams, type MachineScreenProps } from "./client/compat";
import { contributePills } from "./client/pill";
import { MachineStatusSurface } from "./client/status";
import { MachineWidgetSettings } from "./client/widget-settings";
import { widgetSettings } from "./client/widget-model";

/**
 * The app half of the plugin: the Machine screen, the ways into it from the
 * sidebar and the Command Center, and the load pill beside each agent's composer.
 */
export default function contribute(client: PluginClientContext) {
  const supportsSettings = typeof useSettings === "function" && typeof client.addSettingsScreen === "function";
  const removeSettings = supportsSettings
    ? client.addSettingsScreen({ id: widgetSettings.id, title: "Machine widget", icon: "Settings", Component: MachineWidgetSettings })
    : undefined;
  const openWidgetSettings = supportsSettings && typeof client.openSettings === "function"
    ? () => client.openSettings(widgetSettings.id)
    : undefined;
  registerMachineScreen(client, function MachineScreen(props: MachineScreenProps) {
    return <MachineStatusSurface {...props} openWidgetSettings={openWidgetSettings} />;
  });

  client.addCommandCenterItem({
    id: "open-machine-status",
    title: "Machine Activity",
    icon: "Activity",
    keywords: ["machine status", "cpu", "memory", "gpu", "disk", "swap", "battery", "thermal", "ports", "services"],
    context: "global",
    onSelect(capabilities) {
      openMachineScreen(capabilities);
    },
  });

  // Straight to a tab needs screen params. On older apps these would open the
  // overview under a misleading title, so they are not offered there.
  if (supportsScreenParams(client)) {
    client.addCommandCenterItem({
      id: "open-machine-services",
      title: "Machine: ports & services",
      icon: "Network",
      keywords: ["ports", "listening", "lsof", "dev server"],
      context: "global",
      onSelect(capabilities) {
        openMachineScreen(capabilities, { tab: "services" });
      },
    });
    client.addCommandCenterItem({
      id: "open-machine-docker",
      title: "Machine: Docker",
      icon: "Container",
      keywords: ["docker", "containers", "orbstack", "rancher"],
      context: "global",
      onSelect(capabilities) {
        openMachineScreen(capabilities, { tab: "docker" });
      },
    });
  }

  const removePills = contributePills(client, openWidgetSettings);
  return () => {
    removePills();
    removeSettings?.();
  };
}
