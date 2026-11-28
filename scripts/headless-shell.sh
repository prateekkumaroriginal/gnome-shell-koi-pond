#!/bin/bash
# Run the extension in an isolated, headless GNOME Shell (1920x1200 virtual monitor, Ubuntu session
# mode so the dock and desktop icons run too). Nothing touches your own session.
#
#   scripts/headless-shell.sh DIR        start; DIR holds the session's config, data and logs
#   DBUS_SESSION_BUS_ADDRESS=$(cat DIR/bus) gdbus call --session -d org.gnome.Shell \
#     -o /org/gnome/Shell -m org.gnome.Shell.Eval 'Main.overview.hide()'
#   ... -o /org/gnome/Shell/Screenshot -m org.gnome.Shell.Screenshot.Screenshot false false DIR/shot.png
#
# A helper extension puts the test shell in unsafe mode so Eval and Screenshot work over D-Bus.
set -e
DIR=$(mkdir -p "$1" && cd "$1" && pwd)
cd "$(dirname "$0")/.."
make -s pack >/dev/null
scripts/test-install.sh "$DIR/data"
HELPER="$DIR/data/gnome-shell/extensions/koi-test@local"
mkdir -p "$HELPER" "$DIR/config" "$DIR/cache" "$DIR/state"
echo '{"uuid":"koi-test@local","name":"Test helper","description":"Unsafe mode","shell-version":["46"]}' > "$HELPER/metadata.json"
echo 'export default class { enable() { global.context.unsafe_mode = true; } disable() {} }' > "$HELPER/extension.js"
export XDG_CONFIG_HOME=$DIR/config XDG_DATA_HOME=$DIR/data XDG_CACHE_HOME=$DIR/cache XDG_STATE_HOME=$DIR/state
export KOI_POND_DEBUG=1
unset WAYLAND_DISPLAY DISPLAY
setsid dbus-run-session -- bash -c '
  echo "$DBUS_SESSION_BUS_ADDRESS" > "$XDG_CONFIG_HOME/../bus"
  gsettings set org.gnome.shell disable-user-extensions false
  gsettings set org.gnome.shell enabled-extensions "['"'"'koi-test@local'"'"', '"'"'koi-pond@prateekkumaroriginal.github.io'"'"']"
  gsettings set org.gnome.desktop.screensaver lock-enabled false
  exec gnome-shell --headless --wayland --no-x11 --virtual-monitor 1920x1200 --wayland-display=wayland-koi-test --mode=ubuntu
' > "$DIR/shell.log" 2>&1 < /dev/null &
echo "Started; log in $DIR/shell.log, bus address in $DIR/bus"
