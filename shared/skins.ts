import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** `skin.json`, format v1 (see SKIN-FORMAT.md of dsh-skin). Validated by the daemon on read. */
export interface SkinManifest {
  name: string;
  author?: string;
  description?: string;
  version?: number;
  background?: {
    file?: string;
    fit?: "cover" | "contain" | "fill" | "repeat";
    position?: string;
    dim?: number;
    blur?: number;
    video?: { loop?: boolean; muted?: boolean; playbackRate?: number };
  };
  audio?: { enabled?: boolean; file?: string; volume?: number; fadeMs?: number; muteWhenUnfocused?: boolean };
  branding?: {
    mark?: string;
    markSize?: number;
    hideMark?: boolean;
    name?: string;
    hideName?: boolean;
    deepDivingMark?: string;
    deepDivingText?: string;
  };
  ui?: { panelOpacity?: number; panelBlur?: number; radius?: number; font?: string; codeFont?: string };
  colors?: { dark?: Record<string, string>; light?: Record<string, string> };
}

export interface SkinEntry {
  /** `skin` or `collection/skin`, relative to the skins root. */
  id: string;
  group: string | null;
  manifest: SkinManifest;
  error: string | null;
  warnings: string[];
}

const entry = z.object({
  id: z.string(),
  group: z.string().nullable(),
  // The daemon validates the manifest against the skin format before it is listed.
  manifest: z.custom<SkinManifest>((value) => typeof value === "object" && value !== null),
  error: z.string().nullable(),
  warnings: z.array(z.string()),
});

export const listSkins = defineRpc({
  name: "skins.list",
  input: z.object({}),
  output: z.object({
    root: z.string(),
    /** Loopback range server for this daemon's machine; null when it could not start. */
    mediaBase: z.string().nullable(),
    skins: z.array(entry),
  }),
});

/** Fallback for clients that cannot reach the loopback server: images and logos only. */
export const readSkinFile = defineRpc({
  name: "skins.file",
  input: z.object({ id: z.string(), file: z.string() }),
  output: z.instanceof(Uint8Array),
});

export const openSkinsFolder = defineRpc({
  name: "skins.open-folder",
  input: z.object({}),
  output: z.object({ path: z.string() }),
});

export const MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

export function extensionOf(file: string): string {
  const dot = file.lastIndexOf(".");
  return dot < 0 ? "" : file.slice(dot).toLowerCase();
}

/**
 * The loopback base to stream from. Its port and token change whenever the plugin's server
 * process restarts, so a base that stopped answering is read again from the daemon once.
 */
export async function reachableBase(
  base: (fresh: boolean) => Promise<string | null>,
  ping: (base: string) => Promise<boolean>,
): Promise<string | null> {
  const known = await base(false);
  if (known !== null && (await ping(known))) return known;
  const fresh = await base(true);
  return fresh !== null && fresh !== known && (await ping(fresh)) ? fresh : null;
}
