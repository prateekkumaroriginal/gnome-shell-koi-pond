// Koi Pond Wallpaper: runs renderer/renderer.js (a WebKitGTK window showing the pond) and turns its
// window into the desktop: below every other window, including the desktop icons, on every
// workspace, and left out of the overview, the dash and Alt+Tab.
//
// The desktop icons window sits above the pond and takes the real clicks, so the extension
// watches the pointer itself and forwards it to the renderer whenever it is over bare desktop.
// It also pauses the pond whenever the desktop can't be seen.
//
// A drag across the desktop is the pond's: it leaves a wake or moves a lily pad. The desktop icons
// window answers the same drag with a selection rectangle, which the settings can hide while the
// drag lasts.
//
// The pond's taskbar (taskbar.js) is the shell's own and takes the dock's place, so while it is on
// the extension keeps the dock extension switched off.
//
// The apps on the taskbar have a menu in the pond's look (appmenu.js), and the desktop's own right-click
// menus are given the same look (deskmenu.js). The settings can also give the whole system the pond's
// icons (icons.js).
//
// The pond's settings (prefs.js) say when it may run: on battery, plugged in, and in which of the
// system's power modes. While it may not, the renderer is stopped and the normal wallpaper shows.
//
// The taskbar's fish button opens the Pond window, which is part of the wallpaper's page and so would
// be hidden by any app in front of it. While it is open the extension shows that piece of the wallpaper
// again above the apps (the "lift") and forwards the pointer over it like it does over bare desktop.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {DesktopMenus} from './deskmenu.js';
import {PondIcons} from './icons.js';
import {POWER_KEYS, Power} from './power.js';
import {BAR_TOP, Taskbar} from './taskbar.js';

const POINTER_INTERVAL_MS = 16;
const COVER_INTERVAL_MS = 500;
const STOP_GRACE_MS = 3000;
const SELECTION_LINGER_MS = 250;   // how long after a drag the selection rectangle stays hidden
const DOCKS = ['ubuntu-dock@ubuntu.com', 'dash-to-dock@micxgx.gmail.com'];
const encoder = new TextEncoder();

// Cuts an actor's corners round. `size` is the actor's size and `radius` its corner radius, in pixels.
const RoundCorners = GObject.registerClass(
class KoiRoundCorners extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Shell.SnippetHook.FRAGMENT,
            'uniform vec2 size;\nuniform float radius;\n',
            `vec2 fromCorner = abs(cogl_tex_coord_in[0].st * size - size * 0.5) - (size * 0.5 - vec2(radius));
             float outside = length(max(fromCorner, 0.0)) - radius;
             cogl_color_out *= 1.0 - smoothstep(-0.5, 0.5, outside);`,
            false);
    }

    setShape(width, height, radius) {
        this.set_uniform_float(this.get_uniform_location('size'), 2, [width, height]);
        this.set_uniform_float(this.get_uniform_location('radius'), 1, [radius]);
    }
});

// Takes the desktop icons' selection rectangle out of their window's picture. The rectangle is a flat
// fill at 60% opacity with a solid border of the same colour, so a pixel goes if enough of the pixels
// around it are that fill and it has their colour. The highlight behind a selected icon is the same
// fill and goes too; the icons and their names stay. `pixel` is one pixel in texture coordinates.
const NoSelection = GObject.registerClass(
class KoiNoSelection extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Shell.SnippetHook.FRAGMENT,
            'uniform vec2 pixel;\n',
            `vec2 at = cogl_tex_coord_in[0].st;
             vec4 here = texture2D(cogl_sampler0, at);
             if (here.a > 0.01) {
                 float fills = 0.0;
                 for (int dx = -2; dx <= 2; dx++) {
                     for (int dy = -2; dy <= 2; dy++) {
                         vec4 near = texture2D(cogl_sampler0, at + vec2(float(dx), float(dy)) * pixel);
                         if (abs(near.a - 0.6) < 0.02 && distance(near.rgb / 0.6 * here.a, here.rgb) < 0.04)
                             fills += 1.0;
                     }
                 }
                 if (fills >= 3.0)
                     cogl_color_out = vec4(0.0);
             }`,
            false);
    }

    setSize(width, height) {
        this.set_uniform_float(this.get_uniform_location('pixel'), 2, [1 / Math.max(1, width), 1 / Math.max(1, height)]);
    }
});

// The toggle switches the pond on and off; its menu holds the sky, the weather and the taskbar.
const PondToggle = GObject.registerClass(
class PondToggle extends QuickSettings.QuickMenuToggle {
    _init(extension, settings) {
        const gicon = Gio.icon_new_for_string(`${extension.path}/icons/koi-pond-symbolic.svg`);
        super._init({title: 'Koi pond', gicon, toggleMode: true});
        this._settings = settings;
        settings.bind('enabled', this, 'checked', Gio.SettingsBindFlags.DEFAULT);
        this.menu.setHeader(gicon, 'Koi pond');
        for (const [key, label] of [['follow-clock', 'Follow the time of day'], ['rain', 'Rain'], ['sound', 'Sound'],
            ['taskbar', 'Pond taskbar instead of the dock']]) {
            const item = new PopupMenu.PopupSwitchMenuItem(label, settings.get_boolean(key));
            item.connect('toggled', (_item, on) => settings.set_boolean(key, on));
            settings.connectObject(`changed::${key}`, () => item.setToggleState(settings.get_boolean(key)), this);
            this.menu.addMenuItem(item);
        }
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('Pond settings', () => {
            Main.panel.closeQuickSettings();
            extension.openPreferences();
        });
    }

    destroy() {
        this._settings.disconnectObject(this);
        super.destroy();
    }
});

const PondIndicator = GObject.registerClass(
class PondIndicator extends QuickSettings.SystemIndicator {
    _init(extension, settings) {
        super._init();
        this.toggle = new PondToggle(extension, settings);
        this.quickSettingsItems.push(this.toggle);
    }

    destroy() {
        this.quickSettingsItems.forEach(item => item.destroy());
        super.destroy();
    }
});

// Windows that count as bare desktop: the pond itself and the desktop icons (DING) window.
function isDesktopWindow(window, pond) {
    if (window === pond || window.get_window_type() === Meta.WindowType.DESKTOP)
        return true;
    return Boolean(window.customJS_ding) || (window.skip_taskbar && window.get_title()?.startsWith('@!'));
}

export default class KoiPondExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._indicator = new PondIndicator(this, this._settings);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);

        this._settings.connectObject(
            'changed::enabled', () => this._sync(),
            'changed::taskbar', () => {
                this._syncDock(true);
                this._syncTaskbar();
            },
            'changed::taskbar-hide', () => {
                this._taskbar?.destroy();
                this._taskbar = null;
                this._syncTaskbar();
            },
            ...POWER_KEYS.flatMap(key => [`changed::${key}`, () => this._sync()]), this);
        // The shell's own start-up is waited for below.
        this._power = new Power(() => {
            if (!Main.layoutManager._startingUp)
                this._sync();
        });
        this._desktopMenus = new DesktopMenus(this, this._settings);
        // The taskbar draws some apps' icons itself, so it is made again when those change.
        this._icons = new PondIcons(this, this._settings, () => {
            if (!this._taskbar)
                return;
            this._taskbar.destroy();
            this._taskbar = null;
            this._syncTaskbar();
        });
        Main.layoutManager.connectObject('monitors-changed', () => this._restart(), this);
        Main.overview.connectObject(
            'showing', () => {
                this._send({pond: null});
                this._updatePause();
            },
            'hidden', () => this._updatePause(), this);
        Main.sessionMode.connectObject('updated', () => this._sync(), this);
        global.display.connectObject('window-created', (_display, window) => this._onCreated(window), this);
        global.window_manager.connectObject('map', (_wm, actor) => this._onMap(actor), this);
        global.workspace_manager.connectObject('active-workspace-changed', () => this._updatePause(), this);

        this._failures = 0;
        if (Main.layoutManager._startingUp)
            Main.layoutManager.connectObject('startup-complete', () => this._sync(), this);
        else
            this._sync();
        // Not from inside enable(): switching another extension off makes the shell restart every
        // extension loaded after it, this one included.
        this._dockId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._dockId = null;
            this._syncDock(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        if (this._dockId)
            GLib.Source.remove(this._dockId);
        this._dockId = null;
        this._taskbar?.destroy();
        this._taskbar = null;
        this._power.destroy();
        this._power = null;
        this._desktopMenus.destroy();
        this._desktopMenus = null;
        this._icons.destroy();
        this._icons = null;
        this._stop();
        for (const object of [this._settings, Main.layoutManager, Main.overview, Main.sessionMode,
            global.display, global.window_manager, global.workspace_manager])
            object.disconnectObject(this);
        this._indicator.destroy();
        this._indicator = null;
        this._settings = null;
    }

    _sync() {
        // The toggle stays out of the lock screen's quick settings; the pond keeps running, paused.
        this._indicator.toggle.visible = !Main.sessionMode.isLocked;
        if (Main.sessionMode.isLocked)
            this._send({pond: null});
        this._syncTaskbar();
        // Not before it is known whether the pond may run: it would start only to stop again.
        if (!this._power.ready)
            return;
        const enabled = this._settings.get_boolean('enabled'), rest = this._power.rest(this._settings);
        this._indicator.toggle.subtitle = enabled ? rest : null;
        if (enabled && !rest)
            this._start();
        else
            this._stop();
        this._updatePause();
    }

    // The taskbar stays off the lock screen.
    _syncTaskbar() {
        const wanted = this._settings.get_boolean('taskbar') && !Main.sessionMode.isLocked;
        if (wanted && !this._taskbar) {
            this._taskbar = new Taskbar(this, {
                toggleWindow: x => this._togglePondWindow(x),
                openSettings: () => this.openPreferences(),
                picture: (app, size) => this._icons.picture(app, size),
            }, this._settings);
            this._taskbar.setPondOpen(Boolean(this._lift));
        } else if (!wanted && this._taskbar) {
            this._taskbar.destroy();
            this._taskbar = null;
        }
    }

    // One bar along the bottom at a time. The dock goes while the taskbar is on, and comes back when
    // the taskbar is switched off (`changed`), but is never forced on at startup: it may be off by choice.
    _syncDock(changed) {
        const manager = Main.extensionManager;
        const wanted = this._settings.get_boolean('taskbar');
        const off = global.settings.get_strv('disabled-extensions');
        for (const uuid of DOCKS) {
            if (!manager.lookup(uuid))
                continue;
            if (wanted && !off.includes(uuid))
                manager.disableExtension(uuid);
            else if (!wanted && changed && off.includes(uuid))
                manager.enableExtension(uuid);
        }
    }

    _restart() {
        this._stop();
        this._sync();
    }

    // One run of the renderer. The Wayland client must outlive its process: if it were garbage
    // collected first, mutter would tear the connection down in the middle of a GC sweep.
    _start() {
        if (this._run || this._respawnId)
            return;
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        this._monitor = {index: monitor.index, x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height};

        const launcher = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE,
        });
        launcher.setenv('WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS', '1', true);
        const client = Meta.WaylandClient.new(global.context, launcher);
        const gjs = GLib.find_program_in_path('gjs') ?? '/usr/bin/gjs';
        let process;
        try {
            process = client.spawnv(global.display,
                [gjs, '-m', `${this.path}/renderer/renderer.js`, `${monitor.width}`, `${monitor.height}`]);
        } catch (error) {
            console.error(`Koi pond: could not start the renderer: ${error.message}`);
            return;
        }
        const run = {
            client, process,
            stdin: process.get_stdin_pipe(),
            startedAt: GLib.get_monotonic_time(),
            windows: new Set(),
            exited: false,
        };
        this._run = run;
        this._sentPause = null;
        this._readOutput(run);
        process.wait_async(null, () => {
            run.exited = true;
            if (run.killId)
                GLib.Source.remove(run.killId);
            if (this._run === run)
                this._onExit(run);
            this._release(run);
        });
    }

    // Drop the client only after its process has exited and mutter has unmanaged all its windows.
    _release(run) {
        if (run.exited && run.windows.size === 0)
            run.client = null;
    }

    // The renderer prints "ready" once the water has drawn and "window ..." when the Pond window opens,
    // moves or closes; anything else is a log line.
    _readOutput(run) {
        const output = new Gio.DataInputStream({base_stream: run.process.get_stdout_pipe()});
        const next = () => output.read_line_async(GLib.PRIORITY_DEFAULT, null, (stream, result) => {
            let line = null;
            try {
                [line] = stream.read_line_finish_utf8(result);
            } catch {}
            if (line === null || run !== this._run)
                return;
            if (line === 'ready') {
                this._ready = true;
                this._reveal();
            } else if (/^window( \d+){5}$|^window$/.test(line)) {
                this._setLift(line.split(' ').slice(1).map(Number));
            } else {
                console.log(`Koi pond: ${line}`);
            }
            next();
        });
        next();
    }

    // The fish button: open or close the Pond window just above the taskbar, centred on the button.
    // With the pond switched off there is nothing to open, so the button switches it on; and while the
    // pond is kept off by the power settings, it opens those.
    _togglePondWindow(x) {
        const m = this._monitor;
        if (!this._settings.get_boolean('enabled'))
            this._settings.set_boolean('enabled', true);
        else if (this._power.rest(this._settings))
            this.openPreferences();
        else if (this._window && m)
            this._send({pond: [(x - m.x) / m.width, (BAR_TOP + 10) * St.ThemeContext.get_for_stage(global.stage).scale_factor / m.height]});
    }

    // Show the piece of the wallpaper that holds the Pond window above everything else, or stop
    // showing it. `place` is the window's [x, y, width, height] in page pixels and the page's width.
    _setLift(place) {
        const actor = this._window?.get_compositor_private();
        if (place.length < 5 || !actor) {
            if (this._lift) {
                Main.layoutManager.removeChrome(this._lift);
                this._lift.destroy();
                this._lift = null;
            }
        } else {
            const m = this._monitor;
            const [x, y, width, height] = place.slice(0, 4).map(value => Math.round(value * m.width / place[4]));
            if (!this._lift) {
                // A clone of the pond's window, clipped down to the Pond window and rounded off.
                const piece = new Clutter.Actor({clip_to_allocation: true});
                piece.add_child(new Clutter.Clone({source: actor}));
                piece.add_effect_with_name('corners', new RoundCorners());
                this._lift = new St.Widget({name: 'koiPondWindow', style_class: 'koi-lift', reactive: true});
                this._lift.add_child(piece);
                Main.layoutManager.addChrome(this._lift);
            }
            const piece = this._lift.get_first_child();
            this._lift.set_position(m.x + x, m.y + y);
            this._lift.set_size(width, height);
            piece.set_size(width, height);
            piece.get_first_child().set_position(-x, -y);
            piece.get_effect('corners').setShape(width, height, 15 * m.width / place[4]);
        }
        this._taskbar?.setPondOpen(Boolean(this._lift));
        this._updatePause();
    }

    // Fade the pond in over the old wallpaper once both the window is placed and the water has drawn.
    _reveal() {
        const actor = this._window?.get_compositor_private();
        if (actor && this._ready)
            actor.ease({opacity: 255, duration: 600, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    _stop() {
        if (this._respawnId)
            GLib.Source.remove(this._respawnId);
        this._respawnId = null;
        const run = this._run;
        this._run = null;
        this._forget();
        if (!run)
            return;
        // Closing stdin asks the renderer to quit cleanly (it saves the feeding count); kill it if it lingers.
        try {
            run.stdin.close(null);
        } catch {}
        run.killId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, STOP_GRACE_MS, () => {
            run.killId = null;
            run.process.force_exit();
            return GLib.SOURCE_REMOVE;
        });
    }

    // The renderer died on its own: start it again, backing off if it keeps crashing.
    _onExit(run) {
        const ranFor = (GLib.get_monotonic_time() - run.startedAt) / 1e6;
        this._run = null;
        this._forget();
        this._failures = ranFor > 60 ? 0 : this._failures + 1;
        if (this._failures > 5) {
            console.error('Koi pond: the renderer keeps crashing; giving up until the toggle is switched again');
            this._failures = 0;
            this._settings.set_boolean('enabled', false);
            return;
        }
        this._respawnId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000 * 2 ** this._failures, () => {
            this._respawnId = null;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Hide the desktop icons' selection rectangle, or stop hiding it. The icons redraw a moment after
    // the button is let go, so the hiding outlasts the drag by that moment.
    _hideSelection(hide, atOnce = false) {
        if (this._selectionId)
            GLib.Source.remove(this._selectionId);
        this._selectionId = null;
        // Not global.get_window_actors(): the desktop icons extension keeps its window out of that.
        const icons = global.display.list_all_windows()
            .filter(window => window !== this._window && isDesktopWindow(window, this._window))
            .map(window => window.get_compositor_private()).filter(Boolean);
        if (hide) {
            for (const actor of icons) {
                if (actor.get_effect('koi-no-selection'))
                    continue;
                const effect = new NoSelection();
                actor.add_effect_with_name('koi-no-selection', effect);
                effect.setSize(actor.width, actor.height);
            }
            return;
        }
        const show = () => {
            this._selectionId = null;
            for (const window of global.display.list_all_windows())
                window.get_compositor_private()?.remove_effect_by_name('koi-no-selection');
            return GLib.SOURCE_REMOVE;
        };
        if (atOnce)
            show();
        else if (icons.some(actor => actor.get_effect('koi-no-selection')))
            this._selectionId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SELECTION_LINGER_MS, show);
    }

    _forget() {
        this._setLift([]);
        this._hideSelection(false, true);
        this._window?.disconnectObject(this);
        this._window = null;
        for (const id of ['_pointerId', '_coverId']) {
            if (this[id])
                GLib.Source.remove(this[id]);
            this[id] = null;
        }
        this._hovering = false;
        this._dragging = false;
        this._ready = false;
        this._last = {};
    }

    // Making it a desktop window before it maps also skips the shell's open animation.
    _onCreated(window) {
        const run = this._run, client = run?.client;
        if (!client?.owns_window(window))
            return;
        run.windows.add(window);
        const id = window.connect('unmanaged', () => {
            window.disconnect(id);
            run.windows.delete(window);
            this._release(run);
        });
        client.make_desktop(window);
        client.hide_from_window_list(window);
    }

    _onMap(actor) {
        const window = actor.get_meta_window();
        if (!window || !this._run?.client.owns_window(window))
            return;
        this._window = window;
        this._last = {};
        // Not 0: Clutter skips painting a fully transparent actor, and an unpainted window gets no
        // frame callbacks, so the page would never draw (or take its full-screen size).
        if (!this._ready)
            actor.opacity = 1;
        window.stick();
        this._place();
        window.connectObject(
            'notify::fullscreen', () => this._place(),
            'unmanaged', () => this._forget(), this);

        // Mapping the pond can steal focus; hand it back to the window the user was in.
        if (global.display.focus_window === window) {
            const workspace = global.workspace_manager.get_active_workspace();
            const top = global.display.get_tab_list(Meta.TabList.NORMAL, workspace)[0];
            if (top)
                Main.activateWindow(top);
        }

        this._coverId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, COVER_INTERVAL_MS, () => {
            this._updatePause();
            return GLib.SOURCE_CONTINUE;
        });
        this._pointerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POINTER_INTERVAL_MS, () => {
            this._pollPointer();
            return GLib.SOURCE_CONTINUE;
        });
        this._updatePause();
        this._reveal();
    }

    // A plain resize is clamped to the work area (the screen minus the top bar and dock), so the pond
    // fills its monitor by going fullscreen. As a desktop window it stays below everything and
    // doesn't hide the top bar or dock the way a fullscreen app would.
    _place() {
        const window = this._window;
        if (!window || window.is_fullscreen())
            return;
        if (window.get_monitor() !== this._monitor.index)
            window.move_to_monitor(this._monitor.index);
        window.make_fullscreen();
    }

    // Pause whenever the desktop can't be seen: the overview, the lock screen, or a maximized or
    // fullscreen window on the pond's monitor. An open Pond window shows a piece of it regardless.
    _updatePause() {
        if (!this._window)
            return;
        const workspace = global.workspace_manager.get_active_workspace();
        // The desktop icons window is itself a maximized normal window, so it's excluded.
        const covered = global.display.list_all_windows().some(window =>
            window.get_window_type() === Meta.WindowType.NORMAL &&
            !window.skip_taskbar &&
            !isDesktopWindow(window, this._window) &&
            window.get_monitor() === this._monitor.index &&
            !window.minimized &&
            window.located_on_workspace(workspace) &&
            window.showing_on_its_workspace() &&
            (window.is_fullscreen() || window.get_maximized() === Meta.MaximizeFlags.BOTH));
        const paused = (covered && !this._lift) || Main.overview.visible || Main.sessionMode.isLocked;
        if (paused !== this._sentPause && this._send({pause: paused}))
            this._sentPause = paused;
    }

    _pollPointer() {
        if (this._sentPause !== false) {
            if (this._dragging)
                this._hideSelection(false);
            this._dragging = false;
            return;
        }
        const [x, y, mods] = global.get_pointer();
        const down = (mods & Clutter.ModifierType.BUTTON1_MASK) !== 0;
        const middle = (mods & Clutter.ModifierType.BUTTON2_MASK) !== 0;
        const last = this._last;
        if (x === last.x && y === last.y && down === last.down && middle === last.middle)
            return;
        this._last = {x, y, down, middle};

        const m = this._monitor;
        const inside = x >= m.x && y >= m.y && x < m.x + m.width && y < m.y + m.height;
        // A press decides whether this is a pond gesture; a drag that started on a window never is.
        if (down && !last.down) {
            this._dragging = inside && this._overDesktop(x, y);
            if (this._dragging && !this._settings.get_boolean('desktop-selection'))
                this._hideSelection(true);
        }
        if (this._dragging || (!down && inside && this._overDesktop(x, y))) {
            this._send({p: [x - m.x, y - m.y, down ? 1 : 0, middle ? 1 : 0]});
            this._hovering = true;
        } else if (this._hovering) {
            this._send({leave: true});
            this._hovering = false;
        }
        if (!down && this._dragging) {
            this._dragging = false;
            this._hideSelection(false);
        }
    }

    _overDesktop(x, y) {
        if (Main.overview.visible || Main.modalCount > 0)
            return false;
        for (let actor = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y); actor; actor = actor.get_parent()) {
            if (actor === this._lift)
                return true;
            if (actor instanceof Meta.WindowActor)
                return isDesktopWindow(actor.get_meta_window(), this._window);
        }
        return false;
    }

    // Never block the compositor on a busy renderer: a message that doesn't fit in the pipe is dropped.
    _send(message) {
        if (!this._run)
            return false;
        try {
            this._run.stdin.write_nonblocking(encoder.encode(`${JSON.stringify(message)}\n`), null);
            return true;
        } catch {
            return false;
        }
    }
}
