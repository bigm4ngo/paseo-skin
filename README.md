<p align="center">
  <img src="./logo.png" width="160" alt="paseo-skin logo" />
</p>

# paseo-skin

Folder-based skins for [Paseo](https://paseo.sh): point it at a wallpaper or a video loop and the whole
interface sits on top of it, with translucent panels, your own colours, a logo and wordmark, and
optional ambient audio.

This is a port of **[dsh-skin](https://github.com/bigm4ngo/dsh-skin)**, the skin plugin for DeepSeek
Harness Web, to Paseo. It reads the same folders and the same `skin.json` format, so an existing
dsh-skin library works unchanged. Skin files are only ever read, never written.

![Paseo with the Gilded Harbour skin applied in dark mode](assets/screenshot-harbour.png)

<p align="center">
  <img src="assets/screenshot-light.png" width="49%" alt="Matcha Morning skin in light mode with translucent multi-pane layout">
  <img src="assets/screenshot-alpine.png" width="49%" alt="Alpine Dawn skin in dark mode with rounded frosted panels">
</p>

## Requirements

- Paseo **0.17.4** or later (daemon and app).
- Backgrounds, translucency and audio render in the Paseo **desktop app and web app**. On iOS and
  Android a skin contributes its colours as a Paseo theme only.
- Video backgrounds and ambient audio stream from the daemon over a loopback server, so they need the
  app and the daemon on the **same machine**. A client on another machine still gets image
  backgrounds, logos and colours (sent over the plugin connection).

## Install

```bash
paseo plugin install github:bigm4ngo/paseo-skin
# or, from a checkout
paseo plugin install /absolute/path/to/paseo-skin
```

Then open **Skins** in the sidebar, **Settings → Plugins → Skins**, or search "Skins" in the Command
Center (Ctrl/⌘ K).

## Where skins live

```
~/.config/dsh/skins/
├── harbour/                 ← a skin (has skin.json)
│   ├── skin.json
│   ├── background.jpg       (or .mp4 / .webm)
│   ├── logo.svg             (optional)
│   └── ambient.ogg          (optional)
└── nature/                  ← a collection (no skin.json)
    ├── forest/skin.json
    └── meadow/skin.json
```

The default folder is shared with dsh-skin on purpose. Set `PASEO_SKINS_DIR` (or `DSH_SKINS_DIR`) in
the daemon's environment to use another one. One level of collection folders is read; a folder with
its own `skin.json` is a skin, a folder without one is a collection.

## Make a skin

The format is unchanged from dsh-skin and is documented in full in
**[SKIN-FORMAT.md](https://github.com/bigm4ngo/dsh-skin/blob/main/SKIN-FORMAT.md)**: every field, the
colour tokens, the rules for drawing a logo, and validation. The short version:

```json
{
  "name": "Harbour",
  "background": { "file": "background.jpg", "dim": 0.5 },
  "colors": {
    "dark":  { "bg-base": "#0a0f16", "bg-layer-1": "#0b1524", "label-primary": "#e8eef7", "brand-primary": "#7ad1ff" },
    "light": { "bg-base": "#f6f8fb", "bg-layer-1": "#ffffff", "label-primary": "#101722", "brand-primary": "#1b6f9e" }
  }
}
```

A skin that fails validation (missing file, a value that is not a colour, a 700 MB video, and so on)
is listed but not applied, and the reason is shown under the picker. Press **Rescan** after adding or
editing a skin.

## Settings

![Skins settings screen with Blue Hour Café active, showing folder scoping, shortcuts, and live look sliders](assets/screenshot-settings.png)

| Control | What it does |
| --- | --- |
| Folder | Scopes the picker, the randomiser and the favourites to one collection. |
| Random skin on start | Picks a random skin from the selected folder each time Paseo starts. |
| Skin | The active skin, favourites first. **Favourite** pins it, **Shortcut** adds it to the quick row, **Random** switches now. |
| Shortcuts | Quick picks shown across all folders; long-press one to remove it (it stays a favourite). |
| Open skins folder | Reveals the skins folder in the file manager of the daemon's machine. |
| Background dim | 0–90 %. Veils the wallpaper in the skin's base colour (dark in dark mode, light in light mode). |
| Panel opacity | 30–100 %. How solid the sidebar, composer, bubbles and cards are. The chat area stays clear. |
| Panel blur | 0–30 px frosted-glass blur behind panels. |
| Corner radius | 0–24 px for panels, cards and inputs. |
| Ambient volume, Mute | Volume of `ambient.*` or the video's own track. |
| Loop audio when unfocused | Keeps audio playing while Paseo is in the background (defaults to the skin's `muteWhenUnfocused`). |

The sliders start at the active skin's own values and become your overrides once moved; **Use skin
values** clears them. Every preference is stored per device (browser storage) and never sent anywhere.

## How it maps onto Paseo

- **Colours.** Paseo's web UI paints from `--colors-*` CSS variables. The dsh tokens map onto them:
  `bg-base` → surface0, `bg-layer-1…4` → surface1…4, `specific-sidebar-fill` / `bg-module-platform`
  → sidebar, `label-primary/secondary/tertiary` → foreground / muted / extra muted, `border-l2` →
  border, `brand-primary` → accent and ring (accent text picks white or near-black for contrast),
  `button-primary-fill` → primary, `specific-menu` / `menu-surface-fill` → popover, the
  `state-*-primary` tokens → status colours, and `code-diff-added/deleted` → diff colours. A key written
  `colors-<name>` sets Paseo's `--colors-<name>` directly. Unknown tokens are ignored.
- **Themes.** Each skin's `colors.dark` / `colors.light` is also registered as a Paseo theme
  ("Skin: Name (dark)") in **Settings → Appearance**. That is how a skin's palette reaches the mobile
  apps; on desktop and web the active skin overrides the theme colours itself.
- **Branding.** Paseo has no product mark in its sidebar, so the skin's `mark` and `name` appear on the
  plugin's own sidebar row, painted as a mask in the row's text colour (`markSize`, `hideMark` and
  `hideName` apply). `deepDivingMark` and `deepDivingText` are validated but have no counterpart in
  Paseo.
- **Fonts.** `ui.font` / `ui.codeFont` set Paseo's UI and monospace families; a font file shipped in
  the skin folder (with its licence) is loaded with `@font-face`.
- **Audio.** Browsers block sound until the first click or key press, so audio starts then. A video's
  own track is used for `"file": "@video"` or `video.muted: false`.

## Notes and limits

- Paseo has no public background API, so `client/web.ts` adapts the app's layout from outside. It
  never edits Paseo's files: it adds one background layer, one stylesheet and `data-paseo-skin-*`
  attributes, and removes all of them when you pick **None**, disable the plugin or uninstall it. A
  future Paseo layout change can leave a surface opaque; that file is where to look.
- In the hosted web app (`https://app.paseo.sh`), Chrome may ask once for permission to reach the local
  network before it can stream video from the loopback server.
- The loopback server binds `127.0.0.1` on a random port, and every URL carries a random token that
  changes each time the plugin starts. It serves only media files inside skin folders.

## Development

```bash
npm install
npm run typecheck
npm test
paseo plugin install "$PWD"      # then `paseo plugin reload paseo-skin` after each change
```

## Licence

MIT.
