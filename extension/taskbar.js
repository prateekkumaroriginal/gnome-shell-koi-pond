// The pond's taskbar, drawn by the shell itself so that it stays above every window and can take the
// dock's place: a pill floating at the bottom of the primary monitor, styled after the taskbar on the
// pond's web page (see stylesheet.css).
//
//   Start | pinned and running apps | Pond | Workspaces | settings and clock
//
// The bar sits in a strip that runs the full width of the monitor. The strip keeps windows off the
// bottom of the screen, so the water is always what shows behind the bar, and it lets the pointer
// through to the pond everywhere except on the bar.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {AppMenu} from 'resource:///org/gnome/shell/ui/appMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

const STRIP_HEIGHT = 70;   // the bar's 55 px, 8 px below it and 7 px above
const TIP_DELAY_MS = 450;
const LAST_HOUR = 23.95;

// A switch that leaves its menu open, so several things can be set in one visit.
const StaySwitch = GObject.registerClass(
class KoiStaySwitch extends PopupMenu.PopupSwitchMenuItem {
    activate() {
        if (this._switch.mapped)
            this.toggle();
    }
});

export class Taskbar {
    // `pond` is what the Pond menu can ask of the wallpaper: {feed()}.
    constructor(extension, settings, pond) {
        this._path = extension.path;
        this._settings = settings;
        this._pond = pond;
        this._appSystem = Shell.AppSystem.get_default();
        this._tracker = Shell.WindowTracker.get_default();
        this._favorites = AppFavorites.getAppFavorites();
        this._apps = new Map();   // app id → {app, button, dot, menu}
        this._unpinned = [];      // running apps that aren't pinned, in the order they were opened

        this._strip = new St.Widget({name: 'koiTaskbar', layout_manager: new Clutter.BinLayout()});
        this._bar = new St.BoxLayout({
            style_class: 'koi-bar', reactive: true,
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.END, x_expand: true, y_expand: true,
        });
        this._strip.add_child(this._bar);
        this._menus = new PopupMenu.PopupMenuManager(this._bar);
        this._tip = new St.Label({style_class: 'koi-tip', visible: false});
        Main.uiGroup.add_child(this._tip);

        this._bar.add_child(this._button(this._glyph('start', 20), 'Apps', () => this._toggleApps()));
        this._appBox = new St.BoxLayout({style_class: 'koi-apps'});
        this._bar.add_child(this._appBox);
        this._pondButton = this._button(this._glyph('pond', 20), 'Pond', () => this._pondMenu.toggle());
        this._bar.add_child(this._pondButton);
        this._bar.add_child(this._button(this._glyph('workspaces', 20), 'Workspaces', () => Main.overview.toggle()));
        this._bar.add_child(this._clockButton());
        this._buildPondMenu();

        this._favorites.connectObject('changed', () => this._syncApps(), this);
        this._appSystem.connectObject(
            'app-state-changed', () => this._syncApps(),
            'installed-changed', () => this._syncApps(), this);
        this._tracker.connectObject('notify::focus-app', () => this._syncFocus(), this);
        Main.overview.connectObject(
            'showing', () => {
                this._hideDash();
                this._syncFocus();
            },
            'hidden', () => this._syncFocus(), this);
        Main.overview.dash.connectObject('notify::visible', () => this._hideDash(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._place(), this);
        this._theme = St.ThemeContext.get_for_stage(global.stage);
        this._theme.connectObject('notify::scale-factor', () => this._place(), this);
        this._settings.connectObject('changed', () => this._syncPondMenu(), this);

        Main.layoutManager.addChrome(this._strip, {affectsStruts: true, trackFullscreen: true});
        this._place();
        this._syncApps();
        this._syncPondMenu();
        this._hideDash();
    }

    destroy() {
        for (const object of [this._favorites, this._appSystem, this._tracker, Main.overview, Main.overview.dash,
            Main.layoutManager, this._theme, this._settings, this._clock])
            object.disconnectObject(this);
        const dash = Main.overview.dash;
        dash.set_height(-1);
        dash.show();
        this._clock = null;
        this._hideTip();
        this._tip.destroy();
        for (const item of this._apps.values())
            item.menu?.destroy();
        this._apps.clear();
        this._pondMenu.destroy();
        Main.layoutManager.removeChrome(this._strip);
        this._strip.destroy();
    }

    // The overview's own dash would sit right on top of the bar, and the bar already does its job. A
    // dock extension puts the dash back as it is switched off, so this is asked again whenever it shows.
    _hideDash() {
        const dash = Main.overview.dash;
        if (dash.visible)
            dash.hide();
        dash.set_height(0);
    }

    _place() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        const height = STRIP_HEIGHT * this._theme.scale_factor;
        this._strip.set_position(monitor.x, monitor.y + monitor.height - height);
        this._strip.set_size(monitor.width, height);
    }

    _glyph(name, size) {
        return new St.Icon({gicon: Gio.icon_new_for_string(`${this._path}/icons/bar-${name}.svg`), icon_size: size});
    }

    // `tip` is the name shown above the button while the pointer rests on it.
    _button(child, tip, onClick) {
        const button = new St.Button({
            style_class: 'koi-task', child, can_focus: true, track_hover: true, accessible_name: tip,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.TWO | St.ButtonMask.THREE,
        });
        button.connect('clicked', (_button, which) => {
            this._hideTip();
            onClick(which);
        });
        button.connect('notify::hover', () => {
            this._hideTip();
            if (!button.hover)
                return;
            this._tipId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TIP_DELAY_MS, () => {
                this._tipId = 0;
                this._showTip(button, tip);
                return GLib.SOURCE_REMOVE;
            });
        });
        return button;
    }

    _showTip(button, text) {
        const tip = this._tip;
        tip.text = text;
        tip.show();
        const [x, y] = button.get_transformed_position();
        const [width] = button.get_transformed_size();
        const [, tipWidth] = tip.get_preferred_width(-1);
        const [, tipHeight] = tip.get_preferred_height(-1);
        tip.set_position(Math.round(x + (width - tipWidth) / 2), Math.round(y - tipHeight - 12 * this._theme.scale_factor));
    }

    _hideTip() {
        if (this._tipId)
            GLib.Source.remove(this._tipId);
        this._tipId = 0;
        this._tip.hide();
    }

    _toggleApps() {
        if (Main.overview.visible && Main.overview.dash.showAppsButton.checked)
            Main.overview.hide();
        else
            Main.overview.showApps();
    }

    // ---- Apps ----

    // Pinned apps first, then whatever else is running. Buttons are kept while their app stays, so
    // nothing jumps about when another app opens or closes.
    _syncApps() {
        const pinned = this._favorites.getFavorites();
        const pinnedIds = new Set(pinned.map(app => app.get_id()));
        const running = this._appSystem.get_running();
        this._unpinned = this._unpinned.filter(app => running.includes(app) && !pinnedIds.has(app.get_id()));
        for (const app of running) {
            if (!pinnedIds.has(app.get_id()) && !this._unpinned.includes(app))
                this._unpinned.push(app);
        }
        const wanted = [...pinned, ...this._unpinned];
        const wantedIds = new Set(wanted.map(app => app.get_id()));
        for (const [id, item] of this._apps) {
            if (wantedIds.has(id))
                continue;
            item.menu?.destroy();
            item.button.destroy();
            this._apps.delete(id);
        }
        wanted.forEach((app, index) => {
            let item = this._apps.get(app.get_id());
            if (!item) {
                item = this._appItem(app);
                this._apps.set(app.get_id(), item);
                this._appBox.add_child(item.button);
            }
            this._appBox.set_child_at_index(item.button, index);
        });
        this._syncFocus();
    }

    _syncFocus() {
        const focused = Main.overview.visible ? null : this._tracker.focus_app;
        for (const {app, button, dot} of this._apps.values()) {
            dot.visible = app.state !== Shell.AppState.STOPPED;
            if (app === focused)
                button.add_style_pseudo_class('checked');
            else
                button.remove_style_pseudo_class('checked');
        }
    }

    _appItem(app) {
        const face = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true, y_expand: true});
        const icon = app.create_icon_texture(24);
        icon.set({x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER, x_expand: true, y_expand: true});
        const dot = new St.Widget({
            style_class: 'koi-dot',
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.END, x_expand: true, y_expand: true,
        });
        face.add_child(icon);
        face.add_child(dot);
        const item = {app, dot, menu: null};
        item.button = this._button(face, app.get_name(), which => {
            if (which === 1)
                this._activate(app);
            else if (which === 2)
                this._openNew(app);
            else
                this._appMenu(item).toggle();
        });
        item.button.add_style_class_name('koi-app');
        return item;
    }

    // A click starts the app or brings it forward. On the app already in front it steps through that
    // app's windows, or minimizes the only one.
    _activate(app) {
        const windows = app.get_windows().filter(window => !window.skip_taskbar);
        const inFront = !Main.overview.visible && this._tracker.focus_app === app;
        if (!windows.length)
            app.activate();
        else if (!inFront)
            app.activate();
        else if (windows.length > 1)
            Main.activateWindow(windows[windows.length - 1]);
        else
            windows[0].minimize();
        Main.overview.hide();
    }

    _openNew(app) {
        if (app.state === Shell.AppState.STOPPED || app.can_open_new_window())
            app.open_new_window(-1);
        Main.overview.hide();
    }

    // The shell's own app menu: open windows, new window, pin or unpin, quit.
    _appMenu(item) {
        if (!item.menu) {
            item.menu = new AppMenu(item.button, St.Side.BOTTOM, {favoritesSection: true, showSingleWindows: true});
            item.menu.setApp(item.app);
            Main.uiGroup.add_child(item.menu.actor);
            item.menu.actor.hide();
            this._menus.addMenu(item.menu);
        }
        return item.menu;
    }

    // ---- Clock ----

    _clockButton() {
        const time = new St.Label({style_class: 'koi-time', x_align: Clutter.ActorAlign.END});
        const date = new St.Label({style_class: 'koi-date', x_align: Clutter.ActorAlign.END});
        const stack = new St.BoxLayout({vertical: true, y_align: Clutter.ActorAlign.CENTER});
        stack.add_child(time);
        stack.add_child(date);
        const box = new St.BoxLayout({style_class: 'koi-tray-box'});
        box.add_child(this._glyph('settings', 16));
        box.add_child(stack);
        const button = this._button(box, 'Quick settings', () => Main.panel.statusArea.quickSettings.menu.toggle());
        button.add_style_class_name('koi-tray');

        this._clock = new GnomeDesktop.WallClock();
        const update = () => {
            const now = GLib.DateTime.new_now_local();
            time.text = now.format('%H:%M');
            date.text = now.format('%b %-e');
        };
        this._clock.connectObject('notify::clock', update, this);
        update();
        return button;
    }

    // ---- Pond menu ----

    _buildPondMenu() {
        const settings = this._settings;
        const menu = new PopupMenu.PopupMenu(this._pondButton, 0.5, St.Side.BOTTOM);
        menu.actor.add_style_class_name('koi-menu');
        Main.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        this._menus.addMenu(menu);
        this._pondMenu = menu;

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem('Time of day'));
        const row = new PopupMenu.PopupBaseMenuItem({activate: false});
        this._dial = new Slider(0);
        this._hour = new St.Label({style_class: 'koi-hour', y_align: Clutter.ActorAlign.CENTER});
        row.add_child(this._dial);
        row.add_child(this._hour);
        menu.addMenuItem(row);
        // Moving the dial holds the pond at that hour, so it lets go of the clock and the timelapse.
        this._dial.connect('notify::value', () => {
            if (this._syncing)
                return;
            // The hour first: each change comes straight back through _syncPondMenu, which would put
            // the dial back on the old hour.
            settings.set_double('hour', this._dial.value * LAST_HOUR);
            settings.set_boolean('follow-clock', false);
            settings.set_boolean('timelapse', false);
        });

        // The clock and the timelapse each take the sky over, so turning one on turns the other off.
        this._switches = [
            ['follow-clock', 'Follow my clock', 'timelapse'],
            ['timelapse', 'Timelapse', 'follow-clock'],
            ['rain', 'Rain'],
            ['sound', 'Sound'],
            ['enabled', 'Live pond'],
        ].map(([key, label, rival]) => {
            const item = new StaySwitch(label, settings.get_boolean(key));
            item.connect('toggled', (_item, on) => {
                if (on && rival)
                    settings.set_boolean(rival, false);
                settings.set_boolean(key, on);
            });
            return [key, item];
        });
        const [clock, lapse, rain, sound, live] = this._switches.map(([, item]) => item);
        for (const item of [clock, lapse])
            menu.addMenuItem(item);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        for (const item of [rain, sound])
            menu.addMenuItem(item);
        menu.addAction('Feed the koi', () => this._pond.feed());
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addMenuItem(live);
    }

    _syncPondMenu() {
        const settings = this._settings;
        this._syncing = true;
        for (const [key, item] of this._switches)
            item.setToggleState(settings.get_boolean(key));
        const hour = Math.min(Math.max(settings.get_double('hour'), 0), LAST_HOUR);
        this._dial.value = hour / LAST_HOUR;
        const minutes = Math.round(hour * 60);
        this._hour.text = settings.get_boolean('timelapse') ? 'All day'
            : settings.get_boolean('follow-clock') ? 'Now'
                : `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
        this._syncing = false;
    }
}
