// Skin library: scan and validate `skin.json` folders. Read-only; skin files are never written.
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import type { SkinEntry, SkinManifest } from "../shared/skins";

const IMAGE = [".jpg", ".jpeg", ".png", ".webp", ".gif"];
const VIDEO = [".mp4", ".webm"];
const AUDIO = [".mp3", ".ogg", ".wav"];
const FONT = [".woff2", ".woff", ".ttf"];
const LOGO = [".svg", ".png", ".webp"];

const MB = 1024 * 1024;
const LIMITS = { image: 20 * MB, video: 512 * MB, audio: 128 * MB, logo: 512 * 1024 };

const COLOUR = /^(#[0-9a-f]{3,8}|rgba?\(|hsla?\(|transparent$|color-mix\()/i;

export function skinsRoot(): string {
  return process.env.PASEO_SKINS_DIR ?? process.env.DSH_SKINS_DIR ?? join(homedir(), ".config", "dsh", "skins");
}

/** One path segment of a skin id or collection; no traversal. */
function validSegment(name: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name) && !name.includes("..");
}

/** A skin id is one segment, or `collection/skin`. */
export function validId(id: string): boolean {
  const parts = id.split("/");
  return parts.length <= 2 && parts.every(validSegment);
}

/** Absolute path of a file inside a skin folder, or null when it escapes the skins root. */
export function skinFilePath(id: string, file: string): string | null {
  if (!validId(id)) return null;
  const root = resolve(skinsRoot());
  const target = resolve(root, id, file);
  return target.startsWith(resolve(root, id) + sep) ? target : null;
}

async function checkFile(dir: string, rel: string, allowed: string[], limit: number): Promise<string | null> {
  if (!allowed.includes(extname(rel).toLowerCase())) return `"${rel}" is not a supported file (${allowed.join(", ")})`;
  try {
    const info = await stat(resolve(dir, rel));
    if (!info.isFile()) return `"${rel}" not found`;
    if (info.size > limit) return `"${rel}" is ${Math.round(info.size / MB)} MB; the limit is ${Math.round(limit / MB)} MB`;
    return null;
  } catch {
    return `"${rel}" not found`;
  }
}

/** Errors block a skin, warnings do not (SKIN-FORMAT.md §8). */
export async function validate(dir: string, manifest: Record<string, unknown>): Promise<{ error: string | null; warnings: string[] }> {
  const warnings: string[] = [];
  const fail = (error: string) => ({ error, warnings });
  if (typeof manifest.name !== "string" || manifest.name.trim() === "") return fail("skin.json has no name");

  const bg = (manifest.background ?? {}) as Record<string, unknown>;
  if (typeof bg.file === "string" && bg.file !== "") {
    const isVideo = VIDEO.includes(extname(bg.file).toLowerCase());
    const problem = await checkFile(dir, bg.file, [...IMAGE, ...VIDEO], isVideo ? LIMITS.video : LIMITS.image);
    if (problem !== null) return fail(problem);
  }

  const audio = (manifest.audio ?? {}) as Record<string, unknown>;
  if (typeof audio.file === "string" && audio.file !== "" && audio.file !== "@video") {
    const problem = await checkFile(dir, audio.file, AUDIO, LIMITS.audio);
    if (problem !== null) return fail(problem);
  }

  const branding = (manifest.branding ?? {}) as Record<string, unknown>;
  for (const key of ["mark", "deepDivingMark"] as const) {
    const file = branding[key];
    if (typeof file !== "string" || file === "") continue;
    const problem = await checkFile(dir, file, LOGO, LIMITS.logo);
    if (problem !== null) return fail(problem);
    if (key === "mark" && extname(file).toLowerCase() === ".svg") {
      // The mark is only ever used as a CSS mask image, where SVG scripts cannot run.
      const svg = await readFile(resolve(dir, file), "utf8").catch(() => null);
      if (svg === null) warnings.push(`${file} could not be read`);
      else if (/<script|on[a-z]+\s*=/i.test(svg)) warnings.push(`${file} contained script and was sanitised`);
    }
  }
  if (branding.deepDivingText !== undefined) {
    if (typeof branding.deepDivingText !== "string") return fail("branding.deepDivingText must be text");
    if (branding.deepDivingText.length > 120) return fail("branding.deepDivingText is longer than 120 characters");
  }

  const ui = (manifest.ui ?? {}) as Record<string, unknown>;
  for (const key of ["font", "codeFont"] as const) {
    const font = ui[key];
    if (typeof font !== "string" || !FONT.includes(extname(font).toLowerCase())) continue;
    const files = await readdir(dir).catch(() => [] as string[]);
    if (!files.some((name) => /^(licen[cs]e|ofl|copying)/i.test(name))) return fail(`font "${font}" needs a licence file`);
    const problem = await checkFile(dir, font, FONT, Infinity);
    if (problem !== null) return fail(problem);
  }

  const colours = (manifest.colors ?? {}) as Record<string, Record<string, unknown> | null | undefined>;
  for (const mode of ["dark", "light"]) {
    for (const [token, value] of Object.entries(colours[mode] ?? {})) {
      if (typeof value !== "string" || !COLOUR.test(value.trim())) {
        return fail(`colors.${mode}["${token}"] = "${String(value)}" is not a colour`);
      }
    }
  }
  return { error: null, warnings };
}

/** Read one skin folder, or null when it has no `skin.json` (then it may be a collection). */
async function readSkin(root: string, id: string, group: string | null): Promise<SkinEntry | null> {
  const dir = join(root, id);
  let raw: string;
  try {
    raw = await readFile(join(dir, "skin.json"), "utf8");
  } catch {
    return null;
  }
  let manifest: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
    manifest = parsed as Record<string, unknown>;
  } catch {
    return { id, group, manifest: { name: id }, error: "skin.json could not be read", warnings: [] };
  }
  const { error, warnings } = await validate(dir, manifest);
  return { id, group, manifest: manifest as unknown as SkinManifest, error, warnings };
}

async function folders(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory() && validSegment(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

/** Top-level skins, plus skins one collection folder deep (SKIN-FORMAT.md §1). */
export async function listSkins(): Promise<SkinEntry[]> {
  const root = skinsRoot();
  const skins: SkinEntry[] = [];
  for (const name of await folders(root)) {
    const top = await readSkin(root, name, null);
    if (top !== null) {
      skins.push(top);
      continue;
    }
    for (const child of await folders(join(root, name))) {
      const skin = await readSkin(root, `${name}/${child}`, name);
      if (skin !== null) skins.push(skin);
    }
  }
  return skins;
}
