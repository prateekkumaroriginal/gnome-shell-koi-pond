# Koi Pond Wallpaper

A GNOME Shell extension that makes a live koi pond your desktop wallpaper. It's the
[koi pond](https://notes.prateekkumar.site/koi-pond) from my notes, running as the desktop itself.

- Hover over the desktop to stir the water, click to drop food, and click a fish three times quickly
  to scare it away. Dragging leaves a wake without dropping food.
- Desktop icons keep working. The pond sits underneath them and the extension forwards the pointer,
  so you get both.
- The pond pauses while the desktop can't be seen: a maximized or fullscreen window, the Activities
  overview, or the lock screen.
- It runs at 30 fps on battery and 60 fps on mains power.
- A **Koi pond** toggle in Quick Settings turns it on and off. It starts at login.

Built for GNOME 46 on Wayland (Ubuntu 24.04).

## Install

```sh
make install
```

Then log out and back in. GNOME on Wayland only picks up a new extension at login. If it isn't
enabled after that, run `gnome-extensions enable koi-pond@prateekkumaroriginal.github.io`.

## How it works

- `extension/renderer/renderer.js` is a small GJS app: a borderless GTK 4 window with a WebKitGTK
  view showing `pond.html`. The page renders the water with WebGL2.
- `extension/extension.js` starts the renderer through `Meta.WaylandClient`, which lets it pick out
  the renderer's window and make it a desktop window. That puts it below every app window and below
  the desktop icons. It also shows the window on every workspace and keeps it out of the dock,
  Alt+Tab and the overview. The window goes fullscreen to cover the panel and dock areas; as a
  desktop window that doesn't hide the top bar or dock.
- The desktop icons window takes the real clicks, so the extension polls the pointer, checks that
  it's over bare desktop, and sends it to the renderer on stdin as JSON lines. Pause state goes the
  same way.
- The renderer reads UPower's `OnBattery` itself and caps the frame rate.
- WebKit's bubblewrap sandbox can't start on Ubuntu 24.04 without an AppArmor profile, so the
  renderer runs without it. The page is a single local file with no network requests, and
  navigation away from it is blocked.

## Updating the pond

`pond.html` is generated from `koi-pond.html` in the
[notes repo](https://github.com/prateekkumaroriginal/notes). The generator drops the page's mock
taskbar and windows and adds the input bridge.

```sh
make page NOTES=../notes
```

## Debugging

Set `KOI_POND_DEBUG=1` in the shell's environment and the renderer logs the page's console and pond
state to the journal: `journalctl --user -f | grep 'Koi pond'`.

## Testing without logging out

`scripts/headless-shell.sh /tmp/koi-test` starts a separate headless GNOME Shell with the extension
installed, and the script's header shows how to drive it and take screenshots over D-Bus.
