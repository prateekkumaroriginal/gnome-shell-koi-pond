// The menu of an app on the pond's taskbar, made to look like a small Pond window (see stylesheet.css):
//
//   the app's icon and name, and how many windows it has
//   its open windows, a dot on the one last used
//   New Window, and whatever else the app offers to do
//   Pin or unpin, App Details, Quit
//
// It does what the shell's own app menu does. It is filled each time it opens, and again if the app's
// windows change while it is open.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const SOFTWARE = 'org.gnome.Software';
const PANEL = '14, 49, 46';   // the Pond window's colour

export class AppMenu extends PopupMenu.PopupMenu {
    // `icons` is the folder that holds the rows' icons, menu-*.svg. From `settings` it takes how solid
    // its background is. `picture(app, size)` gives the app's own icon.
    constructor(sourceActor, app, icons, settings, picture) {
        super(sourceActor, 0.5, St.Side.BOTTOM);
        this.actor.add_style_class_name('koi-menu');
        this._app = app;
        this._icons = icons;
        this._settings = settings;
        this._picture = picture;
        this._favorites = AppFavorites.getAppFavorites();
        app.connectObject('windows-changed', () => {
            if (this.isOpen)
                this._fill();
        }, this);
    }

    destroy() {
        this._app.disconnectObject(this);
        super.destroy();
    }

    open(animate) {
        if (!this.isOpen)
            this._fill();
        super.open(animate);
    }

    _fill() {
        this.removeAll();
        this.box.set_style(`background-color: rgba(${PANEL}, ${this._settings.get_double('menu-opacity')});`);
        const app = this._app, info = app.app_info;
        const windows = app.get_windows().filter(window => !window.skip_taskbar);
        const running = app.state === Shell.AppState.RUNNING;

        const head = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false, style_class: 'koi-menu-head'});
        head.add_child(this._picture(app, 22));
        head.add_child(new St.Label({
            text: app.get_name(), style_class: 'koi-menu-name', x_expand: true, y_align: Clutter.ActorAlign.CENTER,
        }));
        if (windows.length) {
            head.add_child(new St.Label({
                text: windows.length === 1 ? '1 window' : `${windows.length} windows`,
                style_class: 'koi-menu-count', y_align: Clutter.ActorAlign.CENTER,
            }));
        }
        this.addMenuItem(head);

        // Each group of rows stands a little apart from the one before it.
        let first = true;
        const row = (icon, text, onClick, style = '') => {
            const item = new PopupMenu.PopupBaseMenuItem({style_class: `koi-menu-row ${style} ${first ? 'koi-menu-first' : ''}`});
            first = false;
            item.add_child(new St.Icon({
                gicon: Gio.icon_new_for_string(`${this._icons}/menu-${icon}.svg`), icon_size: 16,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            const label = new St.Label({text, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
            item.add_child(label);
            item.label_actor = label;
            item.connect('activate', (_item, event) => onClick(event));
            this.addMenuItem(item);
            return item;
        };
        const launch = start => {
            start();
            Main.overview.hide();
        };

        // The app lists the window it was last used in first: the one a click on its icon brings up.
        for (const window of windows) {
            const item = row('window', window.title || app.get_name(), () => Main.activateWindow(window));
            window.connectObject('notify::title', () => {
                item.label_actor.text = window.title || app.get_name();
            }, item);
            if (window === windows[0] && windows.length > 1)
                item.add_child(new St.Widget({style_class: 'koi-menu-front', y_align: Clutter.ActorAlign.CENTER}));
        }

        first = true;
        const actions = info?.list_actions() ?? [];
        if (app.can_open_new_window() && !actions.includes('new-window'))
            row('new', 'New Window', () => launch(() => app.open_new_window(-1)));
        for (const action of actions) {
            const icon = action === 'new-window' ? 'new' : /private|incognito/i.test(action) ? 'private' : 'action';
            row(icon, info.get_action_name(action), event => launch(() => app.launch_action(action, event.get_time(), -1)));
        }
        if (!running && global.get_switcheroo_control()?.get_cached_property('HasDualGpu')?.unpack()) {
            // The other graphics card than the one the app starts on by itself.
            const other = info?.get_boolean('PrefersNonDefaultGPU');
            row('action', `Launch using ${other ? 'Integrated' : 'Discrete'} Graphics Card`,
                () => launch(() => app.launch(0, -1, other ? Shell.AppLaunchGpu.DEFAULT : Shell.AppLaunchGpu.DISCRETE)));
        }

        first = true;
        if (info && global.settings.is_writable(this._favorites.FAVORITE_APPS_KEY)) {
            const id = app.get_id(), pinned = this._favorites.isFavorite(id);
            row('pin', pinned ? 'Unpin from taskbar' : 'Pin to taskbar', () => {
                if (pinned)
                    this._favorites.removeFavorite(id);
                else
                    this._favorites.addFavorite(id);
            });
        }
        if (Shell.AppSystem.get_default().lookup_app(`${SOFTWARE}.desktop`)) {
            row('details', 'App Details', () => launch(() => {
                Gio.DBus.session.call(SOFTWARE, '/org/gnome/Software', 'org.gtk.Actions', 'Activate',
                    new GLib.Variant('(sava{sv})', ['details', [new GLib.Variant('(ss)', [app.get_id(), ''])], {}]),
                    null, Gio.DBusCallFlags.NONE, -1, null, null);
            }));
        }
        if (running) {
            row('quit', windows.length > 1 ? `Quit ${windows.length} Windows` : 'Quit', () => app.request_quit(),
                'koi-menu-quit');
        }
    }
}
