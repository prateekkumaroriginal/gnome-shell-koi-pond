# Koi Pond Wallpaper

A GNOME Shell extension that makes a live koi pond your desktop wallpaper. It's the
[spring garden pond](https://notes.prateekkumar.site/fable-pond-1) from my notes, running as the
desktop itself: five fish and a shoal of fry, water lilies, drifting petals and a dragonfly.

- Hover over the desktop to stir the water and click to drop food; hold the button to keep
  sprinkling. Rest the pointer on the water and the nearest fish come over to look.
- Drag a lily pad to move it, or click one to rock it. Click a fish three times quickly to scare it
  away. Dragging across open water leaves a wake without dropping food.
- A middle click drops a pebble.
- The pond's own taskbar floats at the bottom, above the dock. Its fish button opens the Pond window:
  a time-of-day slider, **Follow my clock**, a timelapse, **Rain**, **Sound** and a feed button. The
  other buttons open the real thing: the app grid, Files, a text editor, the overview and Quick
  Settings.
- Desktop icons keep working. The pond sits underneath them and the extension forwards the pointer,
  so you get both.
- The pond pauses while the desktop can't be seen: a maximized or fullscreen window, the Activities
  overview, or the lock screen.
- It runs at 30 fps on battery and 60 fps on mains power.
- A **Koi pond** toggle in Quick Settings turns it on and off. It starts at login. The toggle's menu
  has three switches, **Follow the time of day**, **Rain** and **Sound**. They show the same settings
  as the Pond window, and what you choose in either place is kept across restarts.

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
- The taskbar and the Pond window are part of the page, but no real mouse event ever reaches them,
  so `scripts/bridge.js` stands in: it finds what is under the forwarded pointer, marks it hovered,
  clicks buttons, drags the slider and moves the window.
- The renderer reads UPower's `OnBattery` itself and caps the frame rate. It also reads and writes
  the extension's settings for the sky, the rain and the sound, and starts Files and the text editor.
  The page reaches it through a WebKit script message. What only the shell can do (the app grid, the
  overview, Quick Settings) the renderer passes on to the extension as a line on stdout.
- WebKit's bubblewrap sandbox can't start on Ubuntu 24.04 without an AppArmor profile, so the
  renderer runs without it. The page is a single local file with no network requests, and
  navigation away from it is blocked.

## Updating the pond

`pond.html` is built from the pond's sources in the `fable-pond` folder of the
[notes repo](https://github.com/prateekkumaroriginal/notes). The build takes the pond's own parts
(simulation, shaders, rendering, sound, pointer handling, frame loop, taskbar and windows) and adds
`scripts/bridge.js`, through which the renderer drives the page.

```sh
make page NOTES=../notes
```

## Debugging

Set `KOI_POND_DEBUG=1` in the shell's environment and the renderer logs the page's console and pond
state to the journal: `journalctl --user -f | grep 'Koi pond'`.

## Testing without logging out

`scripts/headless-shell.sh /tmp/koi-test` starts a separate headless GNOME Shell with the extension
installed, and the script's header shows how to drive it and take screenshots over D-Bus.
