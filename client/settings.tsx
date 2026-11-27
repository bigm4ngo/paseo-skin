import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useRef, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, ScrollView, Text, View, type GestureResponderEvent } from "react-native";
import type { SkinEntry } from "../shared/skins";
import { effective, hasAudio, type SkinController } from "./controller";

const NONE = "__none__";
const ALL = "__all__";
const pct = (value: number) => `${Math.round(value * 100)}%`;

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  theme: PluginTheme;
  width: number;
  onChange(value: number): void;
}

function Slider({ label, value, min, max, step, display, theme, width, onChange }: SliderProps) {
  const origin = useRef(0);
  const share = Math.min(1, Math.max(0, (value - min) / (max - min)));
  const commit = (x: number) => {
    const raw = min + Math.min(1, Math.max(0, x / width)) * (max - min);
    onChange(Math.min(max, Math.max(min, Math.round(raw / step) * step)));
  };
  const nudge = (direction: number) => onChange(Math.min(max, Math.max(min, value + direction * step)));
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: display }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) => nudge(event.nativeEvent.actionName === "increment" ? 1 : -1)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(event: GestureResponderEvent) => {
          // Children ignore pointers, so locationX is relative to the track here.
          origin.current = event.nativeEvent.pageX - event.nativeEvent.locationX;
          commit(event.nativeEvent.locationX);
        }}
        onResponderMove={(event: GestureResponderEvent) => commit(event.nativeEvent.pageX - origin.current)}
        style={{ width, height: 28, justifyContent: "center" }}
      >
        <View pointerEvents="none" style={{ height: 4, borderRadius: 2, backgroundColor: theme.colors.surface2 }}>
          <View style={{ width: `${share * 100}%`, height: 4, borderRadius: 2, backgroundColor: theme.colors.accent }} />
        </View>
        <View
          pointerEvents="none"
          style={{ position: "absolute", left: share * (width - 16), width: 16, height: 16, borderRadius: 8, backgroundColor: theme.colors.accent }}
        />
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, minWidth: 52, textAlign: "right", fontVariant: ["tabular-nums"] }}>{display}</Text>
    </View>
  );
}

function Chip(props: { label: string; active?: boolean; theme: PluginTheme; onPress(): void; accessibilityLabel: string; onRemove?(): void }) {
  const { theme } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: props.active === true }}
      onPress={props.onPress}
      onLongPress={props.onRemove}
      accessibilityHint={props.onRemove ? "Long-press to remove from shortcuts" : undefined}
      accessibilityActions={props.onRemove ? [{ name: "remove", label: "Remove from shortcuts" }] : undefined}
      onAccessibilityAction={(event) => event.nativeEvent.actionName === "remove" && props.onRemove?.()}
      style={({ pressed }) => ({
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: props.active === true ? theme.colors.accent : theme.colors.border,
        backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1,
      })}
    >
      <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{props.label}</Text>
    </Pressable>
  );
}

const nameOf = (skin: SkinEntry) => skin.manifest.name ?? skin.id;

export function createSkinSettings(controller: SkinController) {
  return function SkinSettings({ theme, layout }: PluginSurfaceProps) {
    const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
    const toast = useToast();
    const [folderStatus, setFolderStatus] = useState<string | null>(null);
    const { prefs } = snapshot;
    const chosen = controller.active(snapshot);
    const values = effective(chosen, prefs);
    const inScope = controller.scoped();
    const byId = new Map(snapshot.skins.map((skin) => [skin.id, skin]));
    const favourites = prefs.favourites.map((id) => byId.get(id)).filter((s): s is SkinEntry => s !== undefined && inScope.includes(s));
    const others = inScope.filter((skin) => !prefs.favourites.includes(skin.id));
    const shortcuts = prefs.shortcuts.map((id) => byId.get(id)).filter((s): s is SkinEntry => s !== undefined);
    const groups = controller.groups();
    const sliderWidth = layout.compact ? 150 : 220;
    const muted = { color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19 };
    const warn = { color: theme.colors.statusWarning, fontSize: 13, lineHeight: 19 };
    const label = (skin: SkinEntry) => `${prefs.favourites.includes(skin.id) ? "★ " : ""}${nameOf(skin)}${skin.group !== null && prefs.scope === null ? ` · ${skin.group}` : ""}${skin.error !== null ? " (invalid)" : ""}`;
    const options = [
      { value: NONE, label: "None (Paseo default)" },
      ...(chosen !== null && !inScope.includes(chosen) ? [chosen] : []).map((s) => ({ value: s.id, label: label(s) })),
      ...[...favourites, ...others].map((s) => ({ value: s.id, label: label(s) })),
    ];
    const slider = (key: "dim" | "panelOpacity" | "panelBlur" | "radius", title: string, min: number, max: number, step: number, value: number, display: string) => (
      <SettingsRow label={title} hint={prefs[key] === null ? "From the skin" : "Your override"}>
        <Slider label={title} value={value} min={min} max={max} step={step} display={display} theme={theme} width={sliderWidth} onChange={(v) => controller.setPrefs({ [key]: v })} />
      </SettingsRow>
    );

    return (
      <View style={{ gap: layout.compact ? 16 : 24 }}>
        <SettingsSection title="Skin">
          {Platform.OS !== "web" ? (
            <Text style={muted}>Backgrounds, translucency and audio render in Paseo desktop and web. On this device a skin only changes colours, through its theme in Settings, Appearance.</Text>
          ) : null}
          {snapshot.status === "error" ? <Text style={warn}>Skin library unavailable: {snapshot.error}</Text> : null}
          {groups.length > 0 ? (
            <SettingsSelect
              label="Folder"
              hint={`${inScope.length} skins`}
              value={prefs.scope ?? ALL}
              options={[{ value: ALL, label: "All folders" }, ...groups.map((g) => ({ value: g, label: g }))]}
              onValueChange={(value) => controller.setScope(value === ALL ? null : value)}
            />
          ) : null}
          <SettingsSwitch
            label="Random skin on start"
            hint="Picks a random skin from the selected folder every time Paseo starts."
            value={prefs.randomise}
            onValueChange={(value) => controller.setRandomise(value)}
          />
          <SettingsSelect
            label="Skin"
            hint={snapshot.status === "loading" ? "Loading…" : `${inScope.length} found`}
            value={prefs.skinId ?? NONE}
            options={options}
            onValueChange={(value) => controller.select(value === NONE ? null : value)}
          />
          <SettingsRow label="Active skin" hint={chosen?.manifest.description}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <Chip
                theme={theme}
                label={chosen !== null && prefs.favourites.includes(chosen.id) ? "★ Favourite" : "☆ Favourite"}
                active={chosen !== null && prefs.favourites.includes(chosen.id)}
                accessibilityLabel="Toggle favourite for the active skin"
                onPress={() => chosen !== null && controller.toggleFavourite(chosen.id)}
              />
              <Chip
                theme={theme}
                label={chosen !== null && prefs.shortcuts.includes(chosen.id) ? "✓ Shortcut" : "+ Shortcut"}
                active={chosen !== null && prefs.shortcuts.includes(chosen.id)}
                accessibilityLabel="Toggle shortcut for the active skin"
                onPress={() => chosen !== null && controller.toggleShortcut(chosen.id)}
              />
              <Chip theme={theme} label="⤮ Random" accessibilityLabel="Switch to a random skin" onPress={() => controller.random()} />
            </View>
          </SettingsRow>
          <SettingsRow label="Shortcuts" hint={shortcuts.length === 0 ? "None yet: press + Shortcut on the active skin." : "Shown across all folders. Long-press one to remove it."}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {shortcuts.map((skin) => (
                <Chip
                  key={skin.id}
                  theme={theme}
                  label={nameOf(skin)}
                  active={prefs.skinId === skin.id}
                  accessibilityLabel={`Use ${nameOf(skin)}`}
                  onPress={() => controller.select(skin.id)}
                  onRemove={() => controller.toggleShortcut(skin.id)}
                />
              ))}
            </View>
          </SettingsRow>
          {chosen?.error ? <Text style={warn}>{chosen.id}: {chosen.error}</Text> : null}
          {chosen?.warnings.map((w) => <Text key={w} style={muted}>⚠ {w}</Text>)}
          {snapshot.runtime.message !== null ? <Text style={warn}>{snapshot.runtime.message}</Text> : null}
          <SettingsAction
            label="Skins folder"
            hint={folderStatus ?? (snapshot.root || undefined)}
            actionLabel="Open skins folder"
            onPress={() => {
              setFolderStatus("Opening…");
              controller.openFolder().then(
                (path) => setFolderStatus(`Opened ${path}`),
                (error: unknown) => {
                  setFolderStatus(null);
                  toast.error(error instanceof Error ? error.message : String(error));
                },
              );
            }}
          />
          <SettingsAction label="Rescan" hint="Pick up skins added or edited since Paseo started." actionLabel="Rescan" onPress={() => void controller.load()} />
        </SettingsSection>

        <SettingsSection title="Look">
          {slider("dim", "Background dim", 0, 0.9, 0.05, values.dim, pct(values.dim))}
          {slider("panelOpacity", "Panel opacity", 0.3, 1, 0.02, values.panelOpacity, pct(values.panelOpacity))}
          {slider("panelBlur", "Panel blur", 0, 30, 1, values.panelBlur, `${values.panelBlur} px`)}
          {slider("radius", "Corner radius", 0, 24, 1, values.radius ?? 12, values.radius === null ? "default" : `${values.radius} px`)}
          <SettingsAction label="Slider overrides" hint="Return every slider to the active skin's own values." actionLabel="Use skin values" onPress={() => controller.resetSliders()} />
        </SettingsSection>

        <SettingsSection title="Audio">
          <SettingsRow label="Ambient volume" hint={hasAudio(chosen) ? undefined : "This skin has no audio."}>
            <Slider
              label="Ambient volume"
              value={values.volume}
              min={0}
              max={1}
              step={0.05}
              display={prefs.audioMuted ? "muted" : pct(values.volume)}
              theme={theme}
              width={sliderWidth}
              onChange={(v) => controller.setPrefs({ audioVolume: v, audioMuted: false })}
            />
          </SettingsRow>
          <SettingsSwitch label="Mute" value={prefs.audioMuted} onValueChange={(audioMuted) => controller.setPrefs({ audioMuted })} />
          <SettingsSwitch
            label="Loop audio when unfocused"
            hint="Keep ambient audio playing while Paseo is in the background. Browsers start sound only after your first click or key press."
            value={values.playWhenUnfocused}
            onValueChange={(playWhenUnfocused) => controller.setPrefs({ playWhenUnfocused })}
          />
        </SettingsSection>
      </View>
    );
  };
}

/** The same settings as a full screen (sidebar row, Command Center). */
export function createSkinScreen(controller: SkinController) {
  const Settings = createSkinSettings(controller);
  return function SkinScreen(props: PluginSurfaceProps) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: props.theme.colors.surface0 }} contentContainerStyle={{ padding: props.layout.compact ? 16 : 24, maxWidth: 820 }}>
        <Settings {...props} />
      </ScrollView>
    );
  };
}
