// DSH design tokens (skin.json `colors`) → Paseo theme tokens. Pure values; no platform APIs.
import type { PluginThemeContribution } from "@getpaseo/plugin";
import type { SkinEntry } from "../shared/skins";

/** Paseo CSS variable (without `--colors-`) ← the first DSH token the skin sets. */
const TOKEN_MAP: Array<[string, string[]]> = [
  ["surface0", ["bg-base"]],
  ["surface-workspace", ["bg-base"]],
  ["background", ["bg-base"]],
  ["surface1", ["bg-layer-1"]],
  ["surface2", ["bg-layer-2"]],
  ["surface3", ["bg-layer-3"]],
  ["surface4", ["bg-layer-4"]],
  ["surface-sidebar", ["specific-sidebar-fill", "bg-module-platform", "bg-base"]],
  ["surface-sidebar-hover", ["interactive-bg-hover"]],
  ["surface-sidebar-selected", ["specific-sidebar-nav-item-active", "interactive-bg-active"]],
  ["foreground", ["label-primary"]],
  ["popover-foreground", ["label-primary"]],
  ["foreground-muted", ["label-secondary"]],
  ["muted-foreground", ["label-secondary"]],
  ["foreground-extra-muted", ["label-tertiary"]],
  ["border", ["border-l2", "border-l1"]],
  ["border-accent", ["brand-primary"]],
  ["accent", ["brand-primary"]],
  ["accent-bright", ["brand-primary"]],
  ["ring", ["focus-ring-color", "brand-primary"]],
  ["primary", ["button-primary-fill"]],
  ["primary-foreground", ["label-primary-foreground"]],
  ["popover", ["specific-menu", "menu-surface-fill"]],
  ["success", ["state-success-primary"]],
  ["status-success", ["state-success-primary"]],
  ["status-warning", ["state-warn-primary"]],
  ["status-danger", ["state-error-primary"]],
  ["destructive", ["state-error-primary"]],
  ["diff-addition", ["code-diff-added"]],
  ["diff-deletion", ["code-diff-deleted"]],
];

/** Surfaces that get the panel-opacity treatment over a background. */
export const SURFACES = ["surface0", "surface-workspace", "background", "surface1", "surface2", "surface3", "surface4", "surface-sidebar"];

/** A skin colour under its short name or its `alias-` qualified name. */
function pick(colours: Record<string, string>, token: string): string | undefined {
  return colours[token] ?? colours[`alias-${token}`];
}

function rgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3,8})$/i.exec(hex.trim());
  if (m === null || ![3, 4, 6, 8].includes(m[1].length)) return null;
  const h = m[1].length <= 4 ? [...m[1].slice(0, 3)].map((c) => c + c).join("") : m[1].slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

export function luminance(colour: [number, number, number]): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(colour[0]) + 0.7152 * channel(colour[1]) + 0.0722 * channel(colour[2]);
}

/** White or near-black, whichever reads on `fill` (the 3:1 rule dsh-skin used for its send button). */
export function readableOn(fill: string): string | null {
  const c = rgb(fill);
  if (c === null) return null;
  return (1.05 / (luminance(c) + 0.05)) >= 3 ? "#ffffff" : "#0a0a0a";
}

/** `--colors-*` overrides for one mode. Keys written `colors-…` pass straight through. */
export function paseoTokens(colours: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [paseo, dsh] of TOKEN_MAP) {
    const value = dsh.map((token) => pick(colours, token)).find((v) => v !== undefined);
    if (value !== undefined) out[paseo] = value;
  }
  if (out.accent !== undefined) {
    const fg = readableOn(out.accent);
    if (fg !== null) out["accent-foreground"] = fg;
  }
  for (const [token, value] of Object.entries(colours)) {
    if (token.startsWith("colors-")) out[token.slice("colors-".length)] = value;
  }
  return out;
}

const isHex = (value: string | undefined): value is string => value !== undefined && rgb(value) !== null;

/** Paseo themes (Settings → Appearance) for a skin's `colors.dark` / `colors.light`, where the palette is complete hex. */
export function skinThemes(skin: SkinEntry): PluginThemeContribution[] {
  const themes: PluginThemeContribution[] = [];
  for (const appearance of ["dark", "light"] as const) {
    const colours = skin.manifest.colors?.[appearance];
    if (colours === undefined || skin.error !== null) continue;
    const get = (...tokens: string[]) => tokens.map((t) => pick(colours, t)).find(isHex);
    const required = {
      background: get("bg-base"),
      foreground: get("label-primary"),
      raised: get("bg-layer-1"),
      control: get("bg-layer-2"),
      border: get("border-l2", "border-l1"),
      mutedForeground: get("label-secondary"),
      ring: get("focus-ring-color", "brand-primary"),
    };
    if (Object.values(required).some((v) => v === undefined)) continue;
    const optional = {
      accent: get("brand-primary"),
      sidebar: get("specific-sidebar-fill", "bg-module-platform"),
      sidebarHover: get("interactive-bg-hover"),
      sidebarSelected: get("specific-sidebar-nav-item-active", "interactive-bg-active"),
      surface3: get("bg-layer-3"),
      surface4: get("bg-layer-4"),
      foregroundExtraMuted: get("label-tertiary"),
    };
    themes.push({
      id: `skin-${skin.id.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${appearance}`,
      name: `Skin: ${skin.manifest.name} (${appearance})`,
      appearance,
      colors: {
        ...(required as Record<keyof typeof required, string>),
        ...Object.fromEntries(Object.entries(optional).filter(([, v]) => v !== undefined)),
      },
    });
  }
  return themes;
}
