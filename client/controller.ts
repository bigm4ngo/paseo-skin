// Skin library + per-device preferences. Platform-neutral: rendering is delegated to web.ts.
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { listSkins, openSkinsFolder, readSkinFile, type SkinEntry } from "../shared/skins";
import { createRuntime, loadStored, saveStored, type Effective, type RuntimeState } from "./web";

export interface Prefs {
  skinId: string | null;
  /** Collection folder the picker, randomiser and favourites are scoped to; null = all. */
  scope: string | null;
  randomise: boolean;
  favourites: string[];
  shortcuts: string[];
  /** Slider overrides; null uses the skin's own value. */
  dim: number | null;
  panelOpacity: number | null;
  panelBlur: number | null;
  radius: number | null;
  audioVolume: number | null;
  audioMuted: boolean;
  playWhenUnfocused: boolean | null;
}

export interface Snapshot {
  status: "loading" | "ready" | "error";
  error: string | null;
  root: string;
  skins: SkinEntry[];
  prefs: Prefs;
  runtime: RuntimeState;
}

const DEFAULTS: Prefs = {
  skinId: null,
  scope: null,
  randomise: false,
  favourites: [],
  shortcuts: [],
  dim: null,
  panelOpacity: null,
  panelBlur: null,
  radius: null,
  audioVolume: null,
  audioMuted: false,
  playWhenUnfocused: null,
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const ids = (value: unknown) => (Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === "string" && v !== ""))] : []);
const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

/** Stored prefs are user-editable browser storage: check the shape instead of trusting it. */
function readPrefs(): Prefs {
  const raw = loadStored();
  if (typeof raw !== "object" || raw === null) return { ...DEFAULTS };
  const p = raw as Record<string, unknown>;
  return {
    skinId: text(p.skinId),
    scope: text(p.scope),
    randomise: p.randomise === true,
    favourites: ids(p.favourites),
    shortcuts: ids(p.shortcuts),
    dim: num(p.dim),
    panelOpacity: num(p.panelOpacity),
    panelBlur: num(p.panelBlur),
    radius: num(p.radius),
    audioVolume: num(p.audioVolume),
    audioMuted: p.audioMuted === true,
    playWhenUnfocused: typeof p.playWhenUnfocused === "boolean" ? p.playWhenUnfocused : null,
  };
}

/** The values a skin renders with: slider overrides, else skin.json, else the format's defaults. */
export function effective(skin: SkinEntry | null, prefs: Prefs): Effective {
  const m = skin?.manifest;
  return {
    dim: clamp(prefs.dim ?? m?.background?.dim ?? 0.4, 0, 0.9),
    panelOpacity: clamp(prefs.panelOpacity ?? m?.ui?.panelOpacity ?? 0.78, 0, 1),
    panelBlur: clamp(prefs.panelBlur ?? m?.ui?.panelBlur ?? 0, 0, 30),
    radius: prefs.radius ?? (m?.ui?.radius === undefined ? null : clamp(m.ui.radius, 0, 24)),
    volume: clamp(prefs.audioVolume ?? m?.audio?.volume ?? 0.3, 0, 1),
    muted: prefs.audioMuted,
    playWhenUnfocused: prefs.playWhenUnfocused ?? !(m?.audio?.muteWhenUnfocused ?? true),
  };
}

export const hasAudio = (skin: SkinEntry | null) =>
  skin?.manifest.audio?.enabled === true || skin?.manifest.background?.video?.muted === false;

export class SkinController {
  private snapshot: Snapshot;
  private listeners = new Set<() => void>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly runtime;
  /** Loopback media server of the daemon, as last reported. */
  private base: Promise<string | null> = Promise.resolve(null);
  /** Called with the library after every load (themes are registered from it). */
  onLibrary: ((skins: SkinEntry[]) => void) | null = null;

  constructor(private readonly client: PluginClientContext) {
    this.snapshot = { status: "loading", error: null, root: "", skins: [], prefs: readPrefs(), runtime: { message: null, markReady: false } };
    this.runtime = createRuntime(
      (id, file) => client.rpc(readSkinFile, { id, file }),
      (fresh) => {
        if (fresh) this.base = client.rpc(listSkins, {}).then((library) => library.mediaBase, () => null);
        return this.base;
      },
      (runtime) => this.emit({ runtime }),
    );
  }

  getSnapshot = (): Snapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private emit(next: Partial<Snapshot>): void {
    this.snapshot = { ...this.snapshot, ...next };
    for (const listener of this.listeners) listener();
  }

  active(snapshot = this.snapshot): SkinEntry | null {
    return snapshot.skins.find((skin) => skin.id === snapshot.prefs.skinId) ?? null;
  }

  groups(): string[] {
    return [...new Set(this.snapshot.skins.flatMap((skin) => (skin.group === null ? [] : [skin.group])))].sort();
  }

  scoped(scope = this.snapshot.prefs.scope): SkinEntry[] {
    return scope === null ? this.snapshot.skins : this.snapshot.skins.filter((skin) => skin.group === scope);
  }

  /** Load (or re-scan) the library. `start` applies "random skin on start". */
  async load(start = false): Promise<void> {
    this.emit({ status: "loading", error: null });
    try {
      const library = await this.client.rpc(listSkins, {});
      const known = new Set(library.skins.map((skin) => skin.id));
      const groups = new Set(library.skins.flatMap((skin) => (skin.group === null ? [] : [skin.group])));
      const prefs = this.snapshot.prefs;
      // A favourite or shortcut whose folder is gone is dropped; a failed load never prunes.
      const favourites = prefs.favourites.filter((id) => known.has(id));
      const shortcuts = prefs.shortcuts.filter((id) => favourites.includes(id));
      const scope = prefs.scope !== null && groups.has(prefs.scope) ? prefs.scope : null;
      const inScope = library.skins.filter((skin) => scope === null || skin.group === scope);
      let skinId = prefs.skinId !== null && known.has(prefs.skinId) ? prefs.skinId : null;
      if (start && prefs.randomise) skinId = pickRandom(inScope.filter((skin) => skin.error === null)) ?? skinId;
      this.base = Promise.resolve(library.mediaBase);
      this.emit({ status: "ready", root: library.root, skins: library.skins });
      this.setPrefs({ favourites, shortcuts, scope, skinId });
      this.onLibrary?.(library.skins);
    } catch (error) {
      this.emit({ status: "error", error: error instanceof Error ? error.message : String(error) });
    }
  }

  setPrefs(patch: Partial<Prefs>): void {
    this.emit({ prefs: { ...this.snapshot.prefs, ...patch } });
    if (this.persistTimer !== null) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => this.flush(), 250);
    this.render();
  }

  private flush(): void {
    if (this.persistTimer !== null) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    saveStored(this.snapshot.prefs);
  }

  private render(): void {
    if (this.snapshot.status !== "ready") return;
    const skin = this.active();
    this.runtime.apply(skin, effective(skin, this.snapshot.prefs));
  }

  select(skinId: string | null): void {
    this.setPrefs({ skinId });
  }

  setScope(scope: string | null): void {
    const candidates = this.scoped(scope);
    const current = this.snapshot.prefs.skinId;
    const skinId = candidates.some((skin) => skin.id === current)
      ? current
      : this.snapshot.prefs.randomise
        ? pickRandom(candidates)
        : (candidates[0]?.id ?? null);
    this.setPrefs({ scope, skinId });
  }

  setRandomise(randomise: boolean): void {
    this.setPrefs({ randomise, skinId: randomise ? (pickRandom(this.scoped()) ?? this.snapshot.prefs.skinId) : this.snapshot.prefs.skinId });
  }

  random(): void {
    const others = this.scoped().filter((skin) => skin.error === null && skin.id !== this.snapshot.prefs.skinId);
    this.select(pickRandom(others) ?? this.snapshot.prefs.skinId);
  }

  toggleFavourite(id: string): void {
    const { favourites, shortcuts } = this.snapshot.prefs;
    this.setPrefs(favourites.includes(id)
      ? { favourites: favourites.filter((f) => f !== id), shortcuts: shortcuts.filter((s) => s !== id) }
      : { favourites: [...favourites, id] });
  }

  /** Adding a shortcut also pins the skin as a favourite; removing keeps it a favourite. */
  toggleShortcut(id: string): void {
    const { favourites, shortcuts } = this.snapshot.prefs;
    this.setPrefs(shortcuts.includes(id)
      ? { shortcuts: shortcuts.filter((s) => s !== id) }
      : { favourites: favourites.includes(id) ? favourites : [...favourites, id], shortcuts: [...shortcuts, id] });
  }

  resetSliders(): void {
    this.setPrefs({ dim: null, panelOpacity: null, panelBlur: null, radius: null, audioVolume: null, playWhenUnfocused: null });
  }

  async openFolder(): Promise<string> {
    return (await this.client.rpc(openSkinsFolder, {})).path;
  }

  dispose(): void {
    if (this.persistTimer !== null) this.flush();
    this.runtime.dispose();
    this.listeners.clear();
  }
}

function pickRandom(skins: SkinEntry[]): string | null {
  return skins.length === 0 ? null : skins[Math.floor(Math.random() * skins.length)].id;
}
