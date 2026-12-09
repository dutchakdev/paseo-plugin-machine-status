import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import React, { useState } from "react";
import { Image, Platform, StyleSheet, View } from "react-native";
import type { WidgetSettings } from "./widget-model";

export function LayoutThumbnail({ layout, active, colors }: {
  layout: WidgetSettings["layout"];
  active: boolean;
  colors: PluginHostProps["theme"]["colors"];
}) {
  const [width, setWidth] = useState(0);
  const artwork = {
    meters: `<rect x="12" y="12" width="14" height="5" rx="1" fill="${colors.accent}"></rect><rect x="30" y="11" width="22" height="7" rx="1" fill="${colors.foreground}" opacity=".8"></rect>
                  <rect x="12" y="22" width="44" height="5" rx="2" fill="${colors.accent}"></rect><rect x="57" y="22" width="10" height="5" fill="${colors.statusWarning}"></rect><rect x="68" y="22" width="14" height="5" fill="${colors.statusSuccess}"></rect><rect x="83" y="22" width="35" height="5" rx="2" fill="${colors.surface2}"></rect>
                  <rect x="12" y="35" width="14" height="5" rx="1" fill="${colors.statusWarning}"></rect><rect x="12" y="44" width="40" height="5" rx="2" fill="${colors.statusWarning}"></rect><rect x="53" y="44" width="65" height="5" rx="2" fill="${colors.surface2}"></rect>
                  <rect x="12" y="57" width="30" height="3" rx="1" fill="${colors.foregroundMuted}"></rect><rect x="62" y="57" width="34" height="3" rx="1.5" fill="${colors.statusSuccess}"></rect><rect x="96" y="57" width="22" height="3" rx="1.5" fill="${colors.surface2}"></rect>
                  <rect x="12" y="64" width="30" height="3" rx="1" fill="${colors.foregroundMuted}"></rect><rect x="62" y="64" width="22" height="3" rx="1.5" fill="${colors.statusSuccess}"></rect><rect x="84" y="64" width="34" height="3" rx="1.5" fill="${colors.surface2}"></rect>
                  <rect x="12" y="74" width="60" height="3" rx="1" fill="${colors.border}"></rect>`,
    history: `<rect x="8" y="8" width="114" height="34" rx="4" fill="${colors.surface1}"></rect>
                  <path d="M12 38 L30 34 L48 30 L66 26 L84 24 L102 22 L118 21 L118 38 Z" fill="${colors.accent}"></path>
                  <path d="M12 38 L30 36 L48 34 L66 33 L84 32 L102 31 L118 31 L118 38 Z" fill="${colors.statusSuccess}"></path>
                  <rect x="8" y="46" width="36" height="32" rx="4" fill="${colors.surface1}"></rect><rect x="47" y="46" width="36" height="32" rx="4" fill="${colors.surface1}"></rect><rect x="86" y="46" width="36" height="32" rx="4" fill="${colors.surface1}"></rect>
                  <path d="M11 70 L20 68 L29 68 L41 67" stroke="${colors.statusWarning}" stroke-width="1.5" fill="none"></path>
                  <path d="M50 74 L59 66 L68 60 L80 58" stroke="${colors.statusSuccess}" stroke-width="1.5" fill="none"></path>
                  <path d="M89 74 L98 70 L107 66 L119 65" stroke="${colors.statusSuccess}" stroke-width="1.5" fill="none"></path>`,
    rings: `<rect x="8" y="8" width="28" height="34" rx="4" fill="${colors.surface1}"></rect>
                  <circle cx="22" cy="22" r="9" fill="none" stroke="${colors.surface2}" stroke-width="3"></circle><circle cx="22" cy="22" r="9" fill="none" stroke="${colors.accent}" stroke-width="3" stroke-dasharray="22 57" transform="rotate(-90 22 22)"></circle>
                  <circle cx="51" cy="22" r="9" fill="none" stroke="${colors.surface2}" stroke-width="3"></circle><circle cx="51" cy="22" r="9" fill="none" stroke="${colors.statusWarning}" stroke-width="3" stroke-dasharray="19 57" transform="rotate(-90 51 22)"></circle>
                  <circle cx="80" cy="22" r="9" fill="none" stroke="${colors.surface2}" stroke-width="3"></circle><circle cx="80" cy="22" r="9" fill="none" stroke="${colors.statusSuccess}" stroke-width="3" stroke-dasharray="49 57" transform="rotate(-90 80 22)"></circle>
                  <circle cx="109" cy="22" r="9" fill="none" stroke="${colors.surface2}" stroke-width="3"></circle><circle cx="109" cy="22" r="9" fill="none" stroke="${colors.statusSuccess}" stroke-width="3" stroke-dasharray="36 57" transform="rotate(-90 109 22)"></circle>
                  <rect x="8" y="46" width="114" height="18" rx="4" fill="${colors.surface1}"></rect><rect x="14" y="56" width="50" height="3" rx="1.5" fill="${colors.accent}"></rect><rect x="64" y="56" width="10" height="3" fill="${colors.statusSuccess}"></rect>
                  <rect x="12" y="70" width="60" height="3" rx="1" fill="${colors.foregroundMuted}"></rect><rect x="12" y="76" width="44" height="3" rx="1" fill="${colors.foregroundMuted}"></rect>`,
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="130" height="86" viewBox="0 0 130 86">${artwork[layout]}</svg>`;
  return <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{
    height: 86, alignSelf: "stretch", alignItems: "center", justifyContent: "center",
    borderRadius: 8, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface0, overflow: "hidden",
  }}>
    {Platform.OS === "web"
      ? <Image style={{ width: "100%", height: 86 }} resizeMode="contain" accessible={false}
          source={{ uri: `data:image/svg+xml,${encodeURIComponent(svg)}` }} />
      : width > 0 ? <Icon size={Math.min(width, 130)}
          icon={{ svg: `<svg viewBox="0 0 130 130"><g transform="translate(0 22)">${artwork[layout]}</g></svg>` }} /> : null}
    {active ? <View style={[StyleSheet.absoluteFill, { alignItems: "flex-end", padding: 6 }]} pointerEvents="none">
      <View style={{ alignItems: "center", justifyContent: "center", width: 18, height: 18,
        backgroundColor: colors.foreground, borderRadius: 9 }}>
        <Icon name="Check" size={11} color={colors.surface0} />
      </View>
    </View> : null}
  </View>;
}
