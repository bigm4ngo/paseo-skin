Skins turns a folder into a look for Paseo: an image or video background behind the whole app, translucent frosted panels, your own colours for dark and light mode, a logo and name in the sidebar, and optional looping ambient audio.

It is a port of [dsh-skin](https://github.com/bigm4ngo/dsh-skin) and reads the same `skin.json` format, so existing dsh-skin skins work unchanged. Skins live in `~/.config/dsh/skins/` on the daemon's machine, one folder per skin, optionally grouped one level deep into collections. The plugin only reads that folder.

## Settings

Open Skins from the sidebar, from Settings, Plugins, or from the Command Center. You can scope the picker to one collection, pick a random skin on every start, keep favourites and a row of shortcuts, and open the skins folder. Live sliders adjust background dim, panel opacity, panel blur and corner radius, starting from each skin's own values. Ambient audio has a volume slider, a mute switch, and a switch to keep playing while Paseo is in the background. These preferences are stored on each device.

Each skin's palette is also added as a theme under Settings, Appearance, which is how its colours reach the mobile apps.

## Limits

Backgrounds, translucency and audio render in the desktop and web apps; iOS and Android get the colours only. Video and audio stream from a server bound to 127.0.0.1, so they need the app on the same machine as the daemon; other clients still get image backgrounds and logos. Browsers start audio only after your first click or key press. Paseo has no public background API, so the plugin adapts the app layout from outside and a future Paseo release may need an update.
