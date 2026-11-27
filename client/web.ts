// The only module that touches the DOM. Every export is gated on Platform.OS === "web";
// native clients get no-ops (skins there are limited to the Paseo themes from addTheme).
import { Platform } from "react-native";
import { extensionOf, MIME, reachableBase, type SkinEntry } from "../shared/skins";
import { luminance, paseoTokens, SURFACES } from "./tokens";

// This plugin typechecks without the DOM library; declare only what this module uses.
interface Style {
  setProperty(name: string, value: string, priority?: string): void;
  removeProperty(name: string): string;
  getPropertyValue(name: string): string;
  backgroundColor: string;
  borderTopLeftRadius: string;
  display: string;
}
interface El {
  id: string;
  className: unknown;
  textContent: string | null;
  style: Style;
  children: Iterable<El>;
  parentElement: El | null;
  isConnected: boolean;
  matches(selector: string): boolean;
  closest(selector: string): El | null;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  hasAttribute(name: string): boolean;
  appendChild(node: El): void;
  prepend(node: El): void;
  remove(): void;
  getBoundingClientRect(): { width: number; height: number };
}
interface Media extends El {
  src: string;
  loop: boolean;
  muted: boolean;
  volume: number;
  autoplay: boolean;
  playsInline: boolean;
  preload: string;
  playbackRate: number;
  paused: boolean;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  addEventListener(name: string, fn: Listener, options?: object): void;
}
interface Listener { (): void }
declare const document: {
  head: El;
  body: El;
  documentElement: El;
  visibilityState: string;
  hasFocus(): boolean;
  getElementById(id: string): El | null;
  createElement(tag: string): El;
  addEventListener(name: string, fn: Listener, options?: object): void;
  removeEventListener(name: string, fn: Listener): void;
};
declare const window: {
  innerWidth: number;
  innerHeight: number;
  localStorage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  matchMedia(query: string): { matches: boolean; addEventListener(name: string, fn: Listener): void; removeEventListener(name: string, fn: Listener): void };
  addEventListener(name: string, fn: Listener, options?: object): void;
  removeEventListener(name: string, fn: Listener): void;
  setInterval(fn: Listener, ms: number): number;
  clearInterval(id: number): void;
  setTimeout(fn: Listener, ms: number): number;
  clearTimeout(id: number): void;
};
declare const getComputedStyle: (el: El) => Style;
declare const MutationObserver: new (fn: (records: Array<{ type: string; attributeName: string | null; target: El }>) => void) => { observe(node: El, options: object): void; disconnect(): void };
declare const fetch: (url: string, init?: object) => Promise<{ ok: boolean }>;
declare const AbortSignal: { timeout(ms: number): unknown };
declare const Blob: new (parts: Uint8Array[], options: { type: string }) => unknown;
declare const URL: { createObjectURL(blob: unknown): string; revokeObjectURL(url: string): void };
declare const Audio: new (src?: string) => Media;

const isWeb = Platform.OS === "web";

// ---------- preferences storage ----------

const STORAGE_KEY = "paseo-skin:prefs";
let memory: string | null = null;

export function loadStored(): unknown {
  try {
    const raw = isWeb ? window.localStorage.getItem(STORAGE_KEY) : memory;
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

export function saveStored(value: unknown): void {
  const raw = JSON.stringify(value);
  if (!isWeb) return void (memory = raw);
  try {
    window.localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    // Storage disabled: the choice lasts for this session.
  }
}

// ---------- runtime ----------

export interface Effective {
  dim: number;
  panelOpacity: number;
  panelBlur: number;
  radius: number | null;
  volume: number;
  muted: boolean;
  playWhenUnfocused: boolean;
}

export interface RuntimeState {
  /** One-line problem shown under the picker; null when the skin rendered fully. */
  message: string | null;
  /** The mark can be painted (its URL resolved). */
  markReady: boolean;
}

export interface Runtime {
  apply(skin: SkinEntry | null, values: Effective): void;
  dispose(): void;
}

type ReadFile = (id: string, file: string) => Promise<Uint8Array>;
/** The daemon's loopback media base; `fresh` asks the daemon again instead of using the last answer. */
type MediaBase = (fresh: boolean) => Promise<string | null>;

const OWNER = Symbol.for("paseo-skin.runtime-owner");
const ROOT = "data-paseo-skin-root";
const CLEAR = "data-paseo-skin-clear";
const GLASS = "data-paseo-skin-glass";
const ROUND = "data-paseo-skin-round";
const LAYER_ID = "paseo-skin-layer";
/** Content that paints its own pixels: never inspected or restyled. */
const CONTENT = ".xterm,.monaco-editor,.cm-editor,iframe,canvas,pre,video,img,[contenteditable='true']";
/** A layer covering this share of the window is the app's backdrop, not a panel. */
const BACKDROP_SHARE = 0.4;

// The dim veil uses the mode's base colour: dark mode darkens the wallpaper, light mode lightens it under dark text.
const STYLES = `
[${ROOT}]{position:relative!important;isolation:isolate!important}
[${ROOT}]>:not(#${LAYER_ID}){position:relative;z-index:1}
#${LAYER_ID}{position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:0;background:var(--paseo-skin-fallback,#000)}
#${LAYER_ID}>.paseo-skin-media{position:absolute;inset:calc(var(--paseo-skin-blur,0px)*-3);width:calc(100% + var(--paseo-skin-blur,0px)*6);height:calc(100% + var(--paseo-skin-blur,0px)*6);filter:blur(var(--paseo-skin-blur,0px));object-fit:var(--paseo-skin-fit,cover);object-position:var(--paseo-skin-position,center)}
#${LAYER_ID}>.paseo-skin-dim{position:absolute;inset:0;background:color-mix(in srgb,var(--paseo-skin-fallback,#000) calc(var(--paseo-skin-dim,.4)*100%),transparent)}
[${CLEAR}]{background-color:transparent!important}
[${GLASS}]{backdrop-filter:var(--paseo-skin-backdrop,none);-webkit-backdrop-filter:var(--paseo-skin-backdrop,none)}
[${ROUND}]{border-radius:var(--paseo-skin-radius)!important}
#paseo-skin-mark{-webkit-mask:var(--paseo-skin-mark-url) center/contain no-repeat;mask:var(--paseo-skin-mark-url) center/contain no-repeat}
`;

function alphaOf(colour: string): number {
  if (colour === "transparent") return 0;
  const m = /rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/.exec(colour) ?? /\/\s*([\d.]+)\s*\)$/.exec(colour);
  return m === null ? 1 : Number(m[1]);
}

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})/i.exec(hex) ?? /^#([0-9a-f]{3})$/i.exec(hex);
  if (m === null) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");
const cssUrl = (url: string) => `url("${url.replace(/["\\\n]/g, "")}")`;

class WebRuntime implements Runtime {
  private style: El | null = null;
  private root: El | null = null;
  private layer: El | null = null;
  private media: El | null = null;
  private video: Media | null = null;
  private audio: Media | null = null;
  private bgKey: string | null = null;
  private applied: string[] = [];
  private originals = new Map<El, { bg: string; cls: unknown }>();
  private marked = new Set<El>();
  private observer: InstanceType<typeof MutationObserver> | null = null;
  private generation = 0;
  private blobs = new Map<string, string>();
  private fadeTimer: number | null = null;
  private retry: Listener | null = null;
  private current: { skin: SkinEntry; values: Effective } | null = null;
  /** The current media load is already a retry after a playback error. */
  private retried = false;
  private problems = new Set<string>();
  private markReady = false;
  private tokenKey: string | null = null;
  /**
   * Paseo's own backdrop colours as computed `rgb()` strings. Plugin surfaces get the theme as
   * literal hex (not our CSS variables), so a panel painted with one of these is backdrop too.
   */
  private literalBackdrops = new Set<string>();
  private scanTimer: number | null = null;
  private readonly cleanups: Listener[] = [];

  constructor(
    private readonly readFile: ReadFile,
    private readonly mediaBase: MediaBase,
    private readonly report: (state: RuntimeState) => void,
  ) {
    const resync: Listener = () => this.syncAudio();
    const retheme: Listener = () => void (this.current !== null && this.applyTokens());
    const rescan: Listener = () => this.scan();
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    window.addEventListener("focus", resync);
    window.addEventListener("blur", resync);
    document.addEventListener("visibilitychange", resync);
    window.addEventListener("resize", rescan);
    dark.addEventListener("change", retheme);
    // Paseo switches themes by class on <html>; our own writes there are inline style only.
    const themeObserver = new MutationObserver(retheme);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    this.cleanups.push(
      () => window.removeEventListener("focus", resync),
      () => window.removeEventListener("blur", resync),
      () => document.removeEventListener("visibilitychange", resync),
      () => window.removeEventListener("resize", rescan),
      () => dark.removeEventListener("change", retheme),
      () => themeObserver.disconnect(),
    );
  }

  apply(skin: SkinEntry | null, values: Effective): void {
    if (skin === null || skin.error !== null) {
      this.current = null;
      this.restore();
      this.emit();
      return;
    }
    const sameSkin = this.current?.skin.id === skin.id;
    this.current = { skin, values };
    if (!this.ensureLayer()) return;
    const html = document.documentElement.style;
    html.setProperty("--paseo-skin-backdrop", values.panelBlur > 0 ? `blur(${values.panelBlur}px)` : "none");
    if (values.radius === null) html.removeProperty("--paseo-skin-radius");
    else html.setProperty("--paseo-skin-radius", `${values.radius}px`);
    this.layer!.style.setProperty("--paseo-skin-dim", String(values.dim));
    // Opacity restyles the whole app; dim, blur and radius only need the layer or a rescan.
    if (this.tokenKey !== `${skin.id}:${values.panelOpacity}`) this.applyTokens();
    else this.scan();
    if (!sameSkin) void this.loadMedia(skin);
    else this.syncAudio();
  }

  private emit(): void {
    this.report({ message: this.problems.size === 0 ? null : [...this.problems].join(" "), markReady: this.markReady });
  }

  private ensureLayer(): boolean {
    const root = document.getElementById("root");
    if (root === null) return false;
    if (this.root === root && this.layer?.isConnected === true && this.style?.isConnected === true) return true;
    this.detach();
    this.root = root;
    root.setAttribute(ROOT, "");
    this.style = document.createElement("style");
    this.style.id = "paseo-skin-style";
    this.style.textContent = STYLES;
    document.head.appendChild(this.style);
    this.layer = document.createElement("div");
    this.layer.id = LAYER_ID;
    this.layer.setAttribute("aria-hidden", "true");
    const dim = document.createElement("div");
    dim.className = "paseo-skin-dim";
    this.layer.appendChild(dim);
    if (this.media !== null) this.layer.prepend(this.media);
    root.prepend(this.layer);
    this.observer = new MutationObserver((records) => {
      const relevant = records.filter((record) => record.target.closest(`#${LAYER_ID}`) === null);
      if (relevant.length === 0) return;
      // Mounts, class changes and big layout nodes (panes shown or hidden) are adapted before
      // paint; inline-style churn on small nodes (animations) is batched.
      const urgent = relevant.some((record) => {
        if (record.type !== "attributes" || record.attributeName !== "style") return true;
        const box = record.target.getBoundingClientRect();
        return box.width >= 140 && box.height >= 40;
      });
      if (urgent) this.scan();
      else if (this.scanTimer === null) {
        this.scanTimer = window.setTimeout(() => {
          this.scanTimer = null;
          this.scan();
        }, 150);
      }
    });
    this.observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
    return true;
  }

  /** Map the skin's colours for the active mode onto Paseo's `--colors-*` variables. */
  private applyTokens(): void {
    const current = this.current;
    if (current === null) return;
    const html = document.documentElement;
    this.tokenKey = `${current.skin.id}:${current.values.panelOpacity}`;
    for (const name of this.applied) html.style.removeProperty(name);
    this.applied = [];
    const css = getComputedStyle(html);
    const original = (token: string) => css.getPropertyValue(`--colors-${token}`).trim();
    const base = hexToRgb(original("surface0"));
    this.literalBackdrops = new Set(
      ["surface0", "surface-workspace", "background"]
        .map((token) => hexToRgb(original(token)))
        .filter((rgb) => rgb !== null)
        .map(([r, g, b]) => `rgb(${r}, ${g}, ${b})`),
    );
    const dark = base === null ? window.matchMedia("(prefers-color-scheme: dark)").matches : luminance(base) < 0.4;
    const { manifest } = current.skin;
    const tokens = paseoTokens(manifest.colors?.[dark ? "dark" : "light"] ?? {});
    const set = (name: string, value: string) => {
      html.style.setProperty(name, value);
      this.applied.push(name);
    };
    const alpha = Math.round(current.values.panelOpacity * 100);
    for (const [token, value] of Object.entries(tokens)) if (!SURFACES.includes(token)) set(`--colors-${token}`, value);
    for (const token of SURFACES) {
      const value = tokens[token] ?? original(token);
      if (value !== "") set(`--colors-${token}`, `color-mix(in srgb, ${value} ${alpha}%, transparent)`);
    }
    // Menus and dialogs stay solid so their text reads over any wallpaper.
    if (tokens.popover === undefined) set("--colors-popover", tokens.surface0 ?? original("surface0"));
    set("--paseo-skin-fallback", tokens.surface0 ?? original("surface0"));
    const ui = manifest.ui ?? {};
    for (const [key, variables] of [["font", ["--fontFamily-ui", "--paseo-ui-font"]], ["codeFont", ["--fontFamily-mono"]]] as const) {
      const font = ui[key];
      if (font === undefined || font === "") continue;
      const family = MIME[extensionOf(font)]?.startsWith("font/") ? `"paseo-skin-${key}"` : font;
      for (const variable of variables) set(variable, `${family}, ${css.getPropertyValue(variable).trim() || "system-ui"}`);
    }
    // New colours change which layers are redundant: re-measure in this same task, before paint.
    this.unmarkAll();
    this.scan();
  }

  /**
   * Make the app's backdrop layers transparent and frost its panels.
   * Full-window layers and layers repeating their panel's colour are cleared (otherwise
   * nested translucent layers compound back to opaque); remaining translucent panels get
   * the backdrop blur, and rounded ones the skin's corner radius.
   */
  private scan(): void {
    if (this.current === null || this.root === null) return;
    const area = window.innerWidth * window.innerHeight;
    const rounding = this.current.values.radius !== null;
    const keep = new Set<El>();
    const mark = (el: El, attr: string) => {
      keep.add(el);
      if (!el.hasAttribute(attr)) el.setAttribute(attr, "");
    };
    const visit = (el: El, panel: string | null, inRoot: boolean) => {
      if (el === this.layer || el === this.style || el.matches(CONTENT)) return;
      const cs = getComputedStyle(el);
      if (cs.display === "none") return;
      const box = el.getBoundingClientRect();
      const empty = box.width === 0 || box.height === 0;
      if (!empty && (box.width < 140 || box.height < 40)) return;
      let next = panel;
      if (!empty) {
        const bg = this.backgroundOf(el, cs);
        const alpha = alphaOf(bg);
        if (alpha > 0) {
          if (inRoot && (box.width * box.height >= area * BACKDROP_SHARE || bg === panel || this.literalBackdrops.has(bg))) {
            mark(el, CLEAR);
            this.originals.set(el, { bg, cls: el.className });
          } else {
            next = bg;
            if (alpha < 1) mark(el, GLASS);
          }
        }
        const radius = parseFloat(cs.borderTopLeftRadius);
        if (!rounding) el.removeAttribute(ROUND);
        else if (el.hasAttribute(ROUND) || (radius > 0 && radius < 100)) mark(el, ROUND);
      }
      for (const child of el.children) visit(child, next, inRoot);
    };
    for (const child of document.body.children) visit(child, null, child === this.root);
    for (const el of this.marked) if (!keep.has(el)) this.unmark(el);
    this.marked = keep;
  }

  /** The element's own background, read past our CLEAR override (re-read when its class changes). */
  private backgroundOf(el: El, cs: Style): string {
    const known = this.originals.get(el);
    if (known === undefined || !el.hasAttribute(CLEAR)) return cs.backgroundColor;
    if (known.cls === el.className) return known.bg;
    el.removeAttribute(CLEAR);
    const bg = getComputedStyle(el).backgroundColor;
    el.setAttribute(CLEAR, "");
    return bg;
  }

  private unmark(el: El): void {
    for (const attr of [CLEAR, GLASS, ROUND]) el.removeAttribute(attr);
    this.originals.delete(el);
  }

  private unmarkAll(): void {
    for (const el of this.marked) this.unmark(el);
    this.marked.clear();
  }

  // ---------- media ----------

  /** A URL for a skin file: the loopback server when reachable, else RPC bytes for small files. */
  private async url(skin: SkinEntry, file: string, mediaBase: string | null): Promise<string | null> {
    if (mediaBase !== null) return `${mediaBase}/${encodePath(skin.id)}/${encodePath(file)}`;
    const type = MIME[extensionOf(file)] ?? "";
    if (!type.startsWith("image/")) return null;
    const key = `${skin.id}/${file}`;
    const cached = this.blobs.get(key);
    if (cached !== undefined) return cached;
    const url = URL.createObjectURL(new Blob([await this.readFile(skin.id, file)], { type }));
    this.blobs.set(key, url);
    return url;
  }

  private async loadMedia(skin: SkinEntry, retry = false): Promise<void> {
    const generation = ++this.generation;
    this.retried = retry;
    const stale = () => generation !== this.generation || this.current?.skin.id !== skin.id;
    const html = document.documentElement.style;
    const { background = {}, branding = {}, ui = {}, audio = {} } = skin.manifest;
    this.problems.clear();
    this.markReady = false;
    html.removeProperty("--paseo-skin-mark-url");
    this.stopAudio(true);
    // Probed on every load, not cached: a restart of the plugin's server retires the old base.
    const ping = (base: string) => fetch(`${base}/ping`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false);
    const mediaBase = await reachableBase(this.mediaBase, ping);
    const resolve = async (file: string, what: string) => {
      try {
        const url = await this.url(skin, file, mediaBase);
        if (url === null) this.problems.add(`${what} "${file}" needs the Paseo daemon on this machine.`);
        return url;
      } catch (error) {
        this.problems.add(`${what} "${file}" could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      }
    };

    const fonts: string[] = [];
    for (const key of ["font", "codeFont"] as const) {
      const font = ui[key];
      if (font === undefined || !MIME[extensionOf(font)]?.startsWith("font/")) continue;
      const url = await resolve(font, "Font");
      if (url !== null) fonts.push(`@font-face{font-family:"paseo-skin-${key}";src:${cssUrl(url)};font-weight:100 900}`);
    }
    const file = background.file ?? "";
    const bgUrl = file === "" ? null : await resolve(file, "Background");
    const markFile = branding.mark ?? "";
    const markUrl = markFile === "" || branding.hideMark === true ? null : await resolve(markFile, "Logo");
    const audioFile = audio.enabled === true && audio.file !== undefined && audio.file !== "@video" ? audio.file : null;
    const audioUrl = audioFile === null ? null : await resolve(audioFile, "Audio");
    if (stale()) return;

    if (this.style !== null) this.style.textContent = STYLES + fonts.join("\n");
    if (markUrl !== null) {
      html.setProperty("--paseo-skin-mark-url", cssUrl(markUrl));
      this.markReady = true;
    }
    const key = `${skin.id}:${bgUrl}`;
    if (key !== this.bgKey) this.mountBackground(bgUrl, file, background);
    else this.syncBackground(background);
    this.bgKey = key;
    for (const [k, url] of this.blobs) {
      if (k.startsWith(`${skin.id}/`)) continue;
      URL.revokeObjectURL(url);
      this.blobs.delete(k);
    }
    if (audioUrl !== null) {
      this.audio = new Audio(audioUrl);
      this.audio.loop = true;
      this.audio.preload = "auto";
      this.audio.volume = 0;
      const audioEl = this.audio;
      audioEl.addEventListener("error", () => void (this.audio === audioEl && this.mediaFailed(audioFile ?? "")));
    }
    this.syncAudio();
    this.emit();
  }

  private mountBackground(url: string | null, file: string, background: NonNullable<SkinEntry["manifest"]["background"]>): void {
    this.teardownBackground();
    if (url === null || this.layer === null) return;
    const fit = background.fit ?? "cover";
    const position = background.position ?? "center";
    const blur = Math.min(30, Math.max(0, background.blur ?? 0));
    this.layer.style.setProperty("--paseo-skin-blur", `${blur}px`);
    this.layer.style.setProperty("--paseo-skin-fit", fit === "repeat" ? "cover" : fit);
    this.layer.style.setProperty("--paseo-skin-position", position);
    if (MIME[extensionOf(file)]?.startsWith("video/")) {
      const video = document.createElement("video") as Media;
      video.className = "paseo-skin-media";
      video.muted = true;
      video.volume = 0;
      video.autoplay = true;
      video.playsInline = true;
      video.preload = "auto";
      video.addEventListener("error", () => void (this.video === video && this.mediaFailed(file)));
      video.src = url;
      this.video = video;
      this.media = video;
      this.syncBackground(background);
      void video.play().catch(() => this.waitForGesture());
    } else {
      const image = document.createElement("div");
      image.className = "paseo-skin-media";
      image.style.setProperty("background-image", cssUrl(url));
      this.media = image;
      this.syncBackground(background);
    }
    this.layer.prepend(this.media);
  }

  /** A stream broke (often: the plugin's server restarted mid-loop). Re-resolve once, then report it. */
  private mediaFailed(file: string): void {
    const skin = this.current?.skin;
    if (skin === undefined) return;
    if (!this.retried) return void this.loadMedia(skin, true);
    this.problems.add(`"${file}" could not be played.`);
    this.emit();
  }

  private syncBackground(background: NonNullable<SkinEntry["manifest"]["background"]>): void {
    if (this.video !== null) {
      this.video.loop = background.video?.loop ?? true;
      this.video.playbackRate = Math.min(2, Math.max(0.5, background.video?.playbackRate ?? 1));
    } else if (this.media !== null) {
      const repeat = background.fit === "repeat";
      this.media.style.setProperty("background-size", repeat ? "auto" : background.fit === "fill" ? "100% 100%" : background.fit ?? "cover");
      this.media.style.setProperty("background-repeat", repeat ? "repeat" : "no-repeat");
      this.media.style.setProperty("background-position", background.position ?? "center");
    }
  }

  private teardownBackground(): void {
    if (this.video !== null) {
      this.video.pause();
      this.video.removeAttribute("src");
      this.video.load();
    }
    this.video = null;
    this.media?.remove();
    this.media = null;
    this.bgKey = null;
  }

  // ---------- audio ----------

  /** The element carrying the skin's sound: its ambient file, or the video's own track (`@video`). */
  private soundSource(): Media | null {
    const manifest = this.current?.skin.manifest;
    const audio = manifest?.audio;
    if (audio?.enabled === true && this.audio !== null) return this.audio;
    // A video track is heard when the skin opts in: `audio.file: "@video"` (or no file), or `video.muted: false`.
    const ownTrack = audio?.enabled === true && (audio.file === undefined || audio.file === "" || audio.file === "@video");
    return ownTrack || manifest?.background?.video?.muted === false ? this.video : null;
  }

  private syncAudio(): void {
    const current = this.current;
    const source = this.soundSource();
    if (current === null || source === null) return;
    const focused = document.visibilityState !== "hidden" && document.hasFocus();
    const wanted = !current.values.muted && current.values.volume > 0 && (focused || current.values.playWhenUnfocused);
    const fadeMs = Math.max(0, current.skin.manifest.audio?.fadeMs ?? 800);
    if (wanted) {
      if (source === this.video) source.muted = false;
      if (source.paused || source === this.video) {
        void source.play().then(
          () => this.fade(source, current.values.volume, fadeMs),
          () => {
            // Unmuted autoplay is blocked until the user interacts; keep the video running muted.
            if (source === this.video) {
              source.muted = true;
              void source.play().catch(() => undefined);
            }
            this.waitForGesture();
          },
        );
      } else this.fade(source, current.values.volume, fadeMs);
    } else {
      this.fade(source, 0, fadeMs, () => {
        if (source === this.video) source.muted = true;
        else source.pause();
      });
    }
  }

  private fade(el: Media, to: number, ms: number, done?: () => void): void {
    if (this.fadeTimer !== null) window.clearInterval(this.fadeTimer);
    this.fadeTimer = null;
    const from = el.volume;
    const steps = Math.max(1, Math.round(ms / 40));
    let step = 0;
    const tick = () => {
      step += 1;
      el.volume = Math.min(1, Math.max(0, from + ((to - from) * step) / steps));
      if (step < steps) return;
      if (this.fadeTimer !== null) window.clearInterval(this.fadeTimer);
      this.fadeTimer = null;
      done?.();
    };
    if (ms === 0 || from === to) {
      el.volume = to;
      done?.();
      return;
    }
    this.fadeTimer = window.setInterval(tick, 40);
  }

  private waitForGesture(): void {
    if (this.retry !== null) return;
    const retry: Listener = () => {
      document.removeEventListener("pointerdown", retry);
      document.removeEventListener("keydown", retry);
      this.retry = null;
      if (this.video?.paused === true) void this.video.play().catch(() => undefined);
      this.syncAudio();
    };
    this.retry = retry;
    document.addEventListener("pointerdown", retry);
    document.addEventListener("keydown", retry);
  }

  private stopAudio(immediate = false): void {
    if (this.fadeTimer !== null) window.clearInterval(this.fadeTimer);
    this.fadeTimer = null;
    if (this.audio !== null) {
      this.audio.pause();
      this.audio.removeAttribute("src");
      if (!immediate) this.audio.load();
    }
    this.audio = null;
  }

  // ---------- teardown ----------

  private detach(): void {
    if (this.scanTimer !== null) window.clearTimeout(this.scanTimer);
    this.scanTimer = null;
    this.tokenKey = null;
    this.observer?.disconnect();
    this.observer = null;
    this.unmarkAll();
    this.root?.removeAttribute(ROOT);
    this.layer?.remove();
    this.style?.remove();
    this.root = null;
    this.layer = null;
    this.style = null;
  }

  private restore(): void {
    ++this.generation;
    this.stopAudio();
    this.teardownBackground();
    this.detach();
    const html = document.documentElement.style;
    for (const name of [...this.applied, "--paseo-skin-backdrop", "--paseo-skin-radius", "--paseo-skin-mark-url"]) html.removeProperty(name);
    this.applied = [];
    for (const url of this.blobs.values()) URL.revokeObjectURL(url);
    this.blobs.clear();
    this.problems.clear();
    this.markReady = false;
    if (this.retry !== null) {
      document.removeEventListener("pointerdown", this.retry);
      document.removeEventListener("keydown", this.retry);
      this.retry = null;
    }
  }

  dispose(): void {
    this.current = null;
    this.restore();
    for (const cleanup of this.cleanups) cleanup();
  }
}

/** One runtime per document owns the DOM; a second host's copy of the plugin stays inert. */
export function createRuntime(readFile: ReadFile, mediaBase: MediaBase, report: (state: RuntimeState) => void): Runtime {
  const scope = globalThis as unknown as Record<symbol, unknown>;
  if (!isWeb || scope[OWNER] !== undefined) return { apply() {}, dispose() {} };
  const runtime = new WebRuntime(readFile, mediaBase, report);
  scope[OWNER] = runtime;
  return {
    apply: (skin, values) => runtime.apply(skin, values),
    dispose() {
      runtime.dispose();
      if (scope[OWNER] === runtime) delete scope[OWNER];
    },
  };
}
