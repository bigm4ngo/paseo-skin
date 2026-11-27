import type { PluginClientContext, PluginIconProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useSyncExternalStore } from "react";
import { Platform, View } from "react-native";
import { SkinController } from "./client/controller";
import { createSkinScreen, createSkinSettings } from "./client/settings";
import { skinThemes } from "./client/tokens";

const SCREEN = "skins";

export default function contribute(client: PluginClientContext) {
  const controller = new SkinController(client);

  // The skin's mark, painted by client/web.ts as a CSS mask filled with the row's text colour.
  function Mark({ color }: PluginIconProps) {
    const size = Math.min(48, Math.max(16, controller.active()?.manifest.branding?.markSize ?? 26));
    return <View nativeID="paseo-skin-mark" style={{ width: size, height: size, backgroundColor: color }} />;
  }

  function SkinRow({ currentScreen, openScreen }: PluginSidebarItemProps) {
    const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
    const skin = controller.active(snapshot);
    const branding = skin?.manifest.branding;
    const label = skin === null ? "Skins" : branding?.hideName === true ? "" : (branding?.name ?? skin.manifest.name);
    return (
      <SidebarRow
        icon={Platform.OS === "web" && snapshot.runtime.markReady ? Mark : "Palette"}
        label={label}
        active={currentScreen?.screenId === SCREEN}
        onPress={() => openScreen({ screenId: SCREEN })}
      />
    );
  }

  let themes: Array<() => void> = [];
  controller.onLibrary = (skins) => {
    for (const remove of themes) remove();
    themes = skins.flatMap(skinThemes).map((theme) => client.addTheme(theme));
  };

  client.addSettingsScreen({ id: SCREEN, title: "Skins", icon: "Palette", Component: createSkinSettings(controller) });
  client.addScreen({ id: SCREEN, title: "Skins", Component: createSkinScreen(controller) });
  client.addSidebarHeaderItem({ id: SCREEN, title: "Skins", Component: SkinRow });
  client.addCommandCenterItem({
    id: "open-skins",
    title: "Skins: open settings",
    icon: "Palette",
    keywords: ["skin", "theme", "wallpaper", "background"],
    context: "global",
    onSelect: ({ openScreen }) => openScreen({ screenId: SCREEN }),
  });
  client.addCommandCenterItem({
    id: "random-skin",
    title: "Skins: random skin",
    icon: "Shuffle",
    keywords: ["skin", "random", "wallpaper"],
    context: "global",
    onSelect: () => controller.random(),
  });
  client.addCommandCenterItem({
    id: "skin-off",
    title: "Skins: turn off",
    icon: "CircleOff",
    keywords: ["skin", "none", "default"],
    context: "global",
    onSelect: () => controller.select(null),
  });

  void controller.load(true);
  return () => {
    for (const remove of themes) remove();
    controller.dispose();
  };
}
