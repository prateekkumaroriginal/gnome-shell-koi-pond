// The pond's taskbar, drawn by the shell itself so that it can show above windows and take the dock's
// place: a pill floating at the bottom of the primary monitor, styled after the taskbar on the pond's
// web page (see stylesheet.css).
//
//   pinned and running apps | Pond
//
// The apps can be dragged into another order: pinned ones among the pinned, the rest among the rest.
// The settings can switch that off.
//
// It stays in view over bare desktop and in the overview. Where a window reaches into its place it
// slides away, and comes back while the pointer rests on the bottom edge of the screen. It can also be
// set to hide always, or never: then it keeps a strip of the screen to itself, like a dock.
//
// Two more things show it, each of which the settings can switch off. It is up while the shell's
// Alt+Tab or Super+Tab switcher is. And when Super and a number starts a pinned app, that app's icon
// says the keys were taken: it hops on the bar, or with the bar out of view comes up from the foot of
// the screen for a moment.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {AppMenu} from './appmenu.js';

// The bar is 55 px tall and floats 8 px above the foot of the screen.
export const BAR_TOP = 63;
const BAR_FOOT = 8;
const STRIP_HEIGHT = 70;
const TIP_DELAY_MS = 450;
const REVEAL_DELAY_MS = 90;   // how long the pointer rests on the bottom edge before the bar comes up
const HIDE_DELAY_MS = 350;    // how long after the pointer leaves it before it goes
const SLIDE_MS = 180;
const DRAG_THRESHOLD = 8;     // how far a pressed app has to move before it counts as a drag
const SHIFT_MS = 140;         // how long an app takes to slide into a slot
const SHORTCUT = 'switch-to-application-';   // the shell's shortcuts for the pinned apps: Super and 1 to 9
const SHORTCUTS = 9;
const HOP = 10;               // how far an app's button hops on the bar when a shortcut starts the app
const HOP_UP_MS = 120;
const HOP_DOWN_MS = 420;
const POP_RISE_MS = 240;      // the same app's icon coming up on its own, with the bar out of view,
const POP_STAY_MS = 520;      // staying,
const POP_SINK_MS = 200;      // and going back down
const WINDOW_TYPES = [Meta.WindowType.NORMAL, Meta.WindowType.DIALOG, Meta.WindowType.MODAL_DIALOG, Meta.WindowType.UTILITY];

export class Taskbar {
    // `pond` is what the bar asks of the extension: {toggleWindow(x), openSettings()} for the fish button,
    // x being the button's centre, and picture(app, size) for an app's icon. From `settings` it takes when the bar hides, 'windows' (where a window is in
    // its place), 'always' or 'never', which holds for as long as the bar lives; and whether apps can
    // be dragged into another order, which it looks up each time.
    constructor(extension, pond, settings) {
        this._path = extension.path;
        this._pond = pond;
        this._settings = settings;
        this._hide = settings.get_string('taskbar-hide');
        this._appSystem = Shell.AppSystem.get_default();
        this._tracker = Shell.WindowTracker.get_default();
        this._favorites = AppFavorites.getAppFavorites();
        this._theme = St.ThemeContext.get_for_stage(global.stage);
        this._apps = new Map();   // app id → {app, button, dot, menu}
        this._unpinned = [];      // running apps that aren't pinned, in the order they were opened
        this._openMenus = 0;
        this._shown = true;

        // The strip only centres the bar; the pointer goes straight through it. The edge is the row
        // of pixels at the very bottom of the screen that calls the bar back.
        this._strip = new St.Widget({name: 'koiTaskbar', layout_manager: new Clutter.BinLayout()});
        this._bar = new St.BoxLayout({
            style_class: 'koi-bar', reactive: true, track_hover: true,
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.END, x_expand: true, y_expand: true,
        });
        this._strip.add_child(this._bar);
        this._edge = new St.Widget({name: 'koiTaskbarEdge', reactive: true, track_hover: true});
        this._menus = new PopupMenu.PopupMenuManager(this._bar);
        this._tip = new St.Label({style_class: 'koi-tip', visible: false});
        Main.uiGroup.add_child(this._tip);

        this._appBox = new St.BoxLayout({style_class: 'koi-apps'});
        this._bar.add_child(this._appBox);
        this._pondButton = this._button(this._glyph('pond'), 'Pond', which => {
            const [x] = this._pondButton.get_transformed_position();
            if (which === 3)
                this._pond.openSettings();
            else
                this._pond.toggleWindow(x + this._pondButton.get_transformed_size()[0] / 2);
        });
        this._bar.add_child(this._pondButton);

        this._favorites.connectObject('changed', () => this._syncApps(), this);
        this._appSystem.connectObject(
            'app-state-changed', () => this._syncApps(),
            'installed-changed', () => this._syncApps(), this);
        this._tracker.connectObject('notify::focus-app', () => this._syncFocus(), this);
        Main.overview.connectObject(
            'showing', () => {
                this._hideDash();
                this._syncFocus();
                this._syncShown();
            },
            'hidden', () => {
                this._syncFocus();
                this._syncShown();
            }, this);
        Main.overview.dash.connectObject('notify::visible', () => this._hideDash(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._place(), this);
        this._theme.connectObject('notify::scale-factor', () => this._place(), this);

        // The shell's shortcuts for the pinned apps come through here, so that one that starts an app
        // can be shown.
        for (let number = 1; number <= SHORTCUTS; number++)
            Meta.keybindings_set_custom_handler(`${SHORTCUT}${number}`, (...args) => this._onShortcut(args.at(-1)));
        Main.uiGroup.connectObject('child-added', (_group, actor) => this._onSwitcher(actor), this);

        // Anything that can put a window over the bar's place, or take one away.
        const check = () => this._queueCheck();
        global.display.connectObject('restacked', check, 'grab-op-end', check, this);
        global.window_manager.connectObject(
            'map', check, 'destroy', check, 'size-changed', check, 'minimize', check, 'unminimize', check,
            'switch-workspace', check, this);
        this._bar.connect('notify::hover', () => this._syncHot());
        this._bar.connect('notify::width', check);
        this._edge.connect('notify::hover', () => this._syncHot());

        Main.layoutManager.addChrome(this._strip, {trackFullscreen: true, affectsStruts: this._hide === 'never'});
        Main.layoutManager.addChrome(this._edge, {trackFullscreen: true});
        this._place();
        this._syncApps();
        this._hideDash();
        this._queueCheck();
    }

    destroy() {
        for (const object of [this._favorites, this._appSystem, this._tracker, Main.overview, Main.overview.dash,
            Main.layoutManager, Main.uiGroup, this._theme, global.display, global.window_manager, this._switcher])
            object?.disconnectObject(this);
        // The shortcuts go back to the shell's own handling.
        for (let number = 1; number <= SHORTCUTS; number++)
            Meta.keybindings_set_custom_handler(`${SHORTCUT}${number}`, null);
        this._popped?.destroy();
        for (const id of ['_checkId', '_revealId', '_hideId']) {
            if (this[id])
                GLib.Source.remove(this[id]);
            this[id] = 0;
        }
        this._endDrag(false);
        const dash = Main.overview.dash;
        dash.set_height(-1);
        dash.show();

        this._hideTip();
        this._tip.destroy();
        for (const item of this._apps.values())
            item.menu?.destroy();
        this._apps.clear();
        Main.layoutManager.removeChrome(this._edge);
        this._edge.destroy();
        Main.layoutManager.removeChrome(this._strip);
        this._strip.destroy();
    }

    // The fish button stays lit while the Pond window is open.
    setPondOpen(open) {
        if (open)
            this._pondButton.add_style_pseudo_class('checked');
        else
            this._pondButton.remove_style_pseudo_class('checked');
    }

    // The overview's own dash would sit right on top of the bar, and the bar already does its job. The
    // dash keeps its room, so the overview still leaves the bar's place clear. A dock extension puts
    // the dash back as it is switched off, so this is asked again whenever it shows.
    _hideDash() {
        const dash = Main.overview.dash;
        if (dash.visible)
            dash.hide();
        dash.set_height(STRIP_HEIGHT * this._theme.scale_factor);
    }

    _place() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        const height = STRIP_HEIGHT * this._theme.scale_factor;
        this._strip.set_position(monitor.x, monitor.y + monitor.height - height);
        this._strip.set_size(monitor.width, height);
        this._edge.set_position(monitor.x, monitor.y + monitor.height - 1);
        this._edge.set_size(monitor.width, 1);
        this._queueCheck();
    }

    _glyph(name) {
        return new St.Icon({gicon: Gio.icon_new_for_string(`${this._path}/icons/bar-${name}.svg`), icon_size: 20});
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
            if (!button.hover || this._drag)
                return;
            this._tipId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TIP_DELAY_MS, () => {
                this._tipId = 0;
                if (!this._drag)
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

    // ---- Showing and hiding ----

    _queueCheck() {
        if (this._checkId)
            return;
        this._checkId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._checkId = 0;
            this._checkCovered();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Whether a window on this workspace reaches into the bar's place. Set to hide always, the bar
    // behaves as if one did; set to never, windows are kept clear of it.
    _checkCovered() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        if (this._hide !== 'windows') {
            this._covered = this._hide === 'always';
            this._syncShown();
            return;
        }
        const scale = this._theme.scale_factor;
        const [, width] = this._bar.get_preferred_width(-1);
        const place = new Mtk.Rectangle({
            x: Math.round(monitor.x + (monitor.width - width) / 2), y: monitor.y + monitor.height - BAR_TOP * scale,
            width: Math.round(width), height: BAR_TOP * scale,
        });
        const workspace = global.workspace_manager.get_active_workspace();
        this._covered = global.get_window_actors().some(actor => {
            const window = actor.meta_window;
            return WINDOW_TYPES.includes(window.get_window_type()) && !window.skip_taskbar && !window.minimized &&
                window.located_on_workspace(workspace) && window.showing_on_its_workspace() &&
                window.get_frame_rect().overlap(place);
        });
        this._syncShown();
    }

    // "Hot" is the bar called up by the pointer: from the moment the pointer has rested on the bottom
    // edge until a little after it has left both the edge and the bar.
    _syncHot() {
        const over = this._bar.hover || this._edge.hover || this._openMenus > 0 || Boolean(this._drag);
        for (const id of ['_revealId', '_hideId']) {
            if (this[id])
                GLib.Source.remove(this[id]);
            this[id] = 0;
        }
        if (over && !this._hot) {
            this._revealId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REVEAL_DELAY_MS, () => {
                this._revealId = 0;
                this._hot = true;
                this._syncShown();
                return GLib.SOURCE_REMOVE;
            });
        } else if (!over && this._hot) {
            this._hideId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HIDE_DELAY_MS, () => {
                this._hideId = 0;
                this._hot = false;
                this._syncShown();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _syncShown() {
        const shown = !this._covered || this._hot || this._switching || Main.overview.visible;
        if (shown === this._shown)
            return;
        this._shown = shown;
        this._hideTip();
        const bar = this._bar;
        bar.remove_all_transitions();
        if (shown) {
            bar.show();
            bar.ease({translation_y: 0, opacity: 255, duration: SLIDE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        } else {
            bar.ease({
                translation_y: STRIP_HEIGHT * this._theme.scale_factor, opacity: 0,
                duration: SLIDE_MS, mode: Clutter.AnimationMode.EASE_IN_QUAD,
                onComplete: () => bar.hide(),
            });
        }
    }

    // Alt+Tab and Super+Tab: the bar is up while the shell's switcher shows. The switcher holds back
    // for a moment before it does, so a quick tap of the keys brings up neither.
    _onSwitcher(popup) {
        if (!(popup instanceof AltTab.AppSwitcherPopup) && !(popup instanceof AltTab.WindowSwitcherPopup))
            return;
        const sync = showing => {
            this._switching = showing && this._settings.get_boolean('taskbar-with-switcher');
            this._syncShown();
        };
        this._switcher?.disconnectObject(this);
        this._switcher = popup;
        popup.connectObject(
            'notify::opacity', () => sync(popup.opacity === 255),
            'destroy', () => {
                this._switcher = null;
                sync(false);
            }, this);
    }

    // ---- Apps ----

    // Pinned apps first, then whatever else is running. Buttons are kept while their app stays, so
    // nothing jumps about when another app opens or closes.
    _syncApps() {
        this._endDrag(false);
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
        const icon = this._pond.picture(app, 24);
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
        item.button.connect('button-press-event', (_button, event) => {
            if (event.get_button() === Clutter.BUTTON_PRIMARY)
                this._press = {item, x: event.get_coords()[0]};
            return Clutter.EVENT_PROPAGATE;
        });
        item.button.connect('motion-event', (_button, event) => this._onAppMotion(item, event));
        item.button.connect('button-release-event', () => {
            this._press = null;
            if (this._drag?.item !== item)
                return Clutter.EVENT_PROPAGATE;
            this._endDrag(true);
            return Clutter.EVENT_STOP;
        });
        item.button.connect('destroy', () => {
            if (this._press?.item === item)
                this._press = null;
            if (this._drag?.item === item) {
                this._drag.grab.dismiss();
                this._drag = null;
            }
        });
        return item;
    }

    // ---- Dragging an app to another place ----

    _onAppMotion(item, event) {
        const [x] = event.get_coords();
        if (this._drag?.item === item) {
            this._dragTo(x);
            return Clutter.EVENT_STOP;
        }
        const press = this._press;
        if (press?.item !== item)
            return Clutter.EVENT_PROPAGATE;
        if (!(event.get_state() & Clutter.ModifierType.BUTTON1_MASK)) {
            this._press = null;
        } else if (!this._settings.get_boolean('taskbar-reorder')) {
            this._press = null;
        } else if (Math.abs(x - press.x) > DRAG_THRESHOLD * this._theme.scale_factor) {
            this._startDrag(item, press.x);
            this._dragTo(x);
        }
        return Clutter.EVENT_PROPAGATE;
    }

    // A pinned app keeps to the pinned ones and a running one to the rest: `lo` and `hi` are the first
    // and last slot it may take. `slot` is the distance from one app to the next.
    _startDrag(item, x) {
        const button = item.button, children = this._appBox.get_children();
        const index = children.indexOf(button), pinnedCount = children.length - this._unpinned.length;
        const pinned = index < pinnedCount;
        this._press = null;
        this._hideTip();
        // No click when the button is let go, and the pointer stays with the button wherever it goes.
        button.fake_release();
        button.add_style_class_name('koi-dragging');
        this._drag = {
            item, x, pinned, start: index, index,
            lo: pinned ? 0 : pinnedCount, hi: pinned ? pinnedCount - 1 : children.length - 1,
            slot: children.length > 1 ? Math.abs(children[1].x - children[0].x) : button.width,
            grab: global.stage.grab(button),
        };
        this._syncHot();
    }

    // The app follows the pointer, and the ones it passes step aside into the slot it left.
    _dragTo(x) {
        const drag = this._drag, button = drag.item.button;
        const moved = Math.max((drag.lo - drag.start) * drag.slot, Math.min((drag.hi - drag.start) * drag.slot, x - drag.x));
        const index = drag.start + Math.round(moved / drag.slot);
        while (index !== drag.index) {
            const step = Math.sign(index - drag.index);
            const other = this._appBox.get_child_at_index(drag.index + step);
            this._appBox.set_child_at_index(button, drag.index + step);
            other.remove_transition('translation-x');
            other.translation_x += step * drag.slot;
            other.ease({translation_x: 0, duration: SHIFT_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            drag.index += step;
        }
        button.translation_x = moved - (drag.index - drag.start) * drag.slot;
    }

    // Let go: the app settles into its slot and, with `keep`, the new order is remembered. For pinned
    // apps that is the shell's own list of pinned apps, written in one go.
    _endDrag(keep) {
        const drag = this._drag;
        if (!drag)
            return;
        this._drag = null;
        const button = drag.item.button, id = drag.item.app.get_id();
        drag.grab.dismiss();
        button.remove_style_class_name('koi-dragging');
        button.ease({translation_x: 0, duration: SHIFT_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        this._syncHot();
        if (!keep || drag.index === drag.start)
            return;
        if (drag.pinned) {
            // The stored list can hold apps that aren't installed, so the app goes in front of the
            // pinned app that now follows it on the bar, wherever that one is in the list.
            const next = this._appBox.get_child_at_index(drag.index + 1);
            const nextId = drag.index < drag.hi ? [...this._apps].find(([, other]) => other.button === next)?.[0] : null;
            const ids = global.settings.get_strv(this._favorites.FAVORITE_APPS_KEY).filter(other => other !== id);
            ids.splice(nextId && ids.includes(nextId) ? ids.indexOf(nextId) : ids.length, 0, id);
            global.settings.set_strv(this._favorites.FAVORITE_APPS_KEY, ids);
        } else {
            this._unpinned = this._unpinned.filter(app => app !== drag.item.app);
            this._unpinned.splice(drag.index - drag.lo, 0, drag.item.app);
        }
    }

    // A click starts the app or brings it forward. On the app already in front it steps through that
    // app's windows, or minimizes the only one.
    _activate(app) {
        const windows = app.get_windows().filter(window => !window.skip_taskbar);
        const inFront = !Main.overview.visible && this._tracker.focus_app === app;
        if (!windows.length || !inFront)
            app.activate();
        else if (windows.length > 1)
            Main.activateWindow(windows[windows.length - 1]);
        else
            windows[0].minimize();
        Main.overview.hide();
    }

    // Super and a number: what the shell does with it, start the pinned app of that number or bring it
    // forward. An app takes a while to show once started, so its icon says at once that the keys were
    // taken.
    _onShortcut(binding) {
        const number = Number(binding.get_name().slice(SHORTCUT.length));
        const app = Main.sessionMode.hasOverview ? this._favorites.getFavorites()[number - 1] : null;
        if (!app)
            return;
        const starts = app.state === Shell.AppState.STOPPED;
        Main.overview.hide();
        app.activate();
        if (starts && this._settings.get_boolean('taskbar-launch-pop'))
            this._pop(app);
    }

    // The app's button hops on the bar. With the bar out of view, a piece of bar with only that app
    // on it comes up from the foot of the screen, right where the app is on the bar, and goes again.
    _pop(app) {
        const button = this._apps.get(app.get_id())?.button, monitor = Main.layoutManager.primaryMonitor;
        if (!button || !monitor)
            return;
        const scale = this._theme.scale_factor;
        if (this._shown && this._strip.visible) {
            button.ease({
                translation_y: -HOP * scale, duration: HOP_UP_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => button.ease({translation_y: 0, duration: HOP_DOWN_MS, mode: Clutter.AnimationMode.EASE_OUT_BOUNCE}),
            });
            return;
        }
        this._popped?.destroy();
        const icon = this._pond.picture(app, 24);
        icon.set({x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        const face = new St.Bin({style_class: 'koi-task', child: icon});
        face.add_style_pseudo_class('checked');
        const piece = this._popped = new St.Bin({style_class: 'koi-bar koi-pop', child: face});
        piece.connect('destroy', () => {
            if (this._popped === piece)
                this._popped = null;
        });
        Main.uiGroup.add_child(piece);
        const [, width] = piece.get_preferred_width(-1);
        const [, height] = piece.get_preferred_height(-1);
        const below = height + BAR_FOOT * scale;
        piece.set_position(Math.round(this._middleOf(button, monitor) - width / 2), monitor.y + monitor.height - below);
        piece.translation_y = below;
        piece.ease({
            translation_y: 0, duration: POP_RISE_MS, mode: Clutter.AnimationMode.EASE_OUT_BACK,
            onComplete: () => piece.ease({
                translation_y: below, opacity: 0,
                delay: POP_STAY_MS, duration: POP_SINK_MS, mode: Clutter.AnimationMode.EASE_IN_QUAD,
                onComplete: () => piece.destroy(),
            }),
        });
    }

    // Where across the screen the middle of an app's button is. Worked out from the sizes, because a
    // bar that is out of view is not laid out.
    _middleOf(button, monitor) {
        const bar = this._bar.get_theme_node(), gap = this._appBox.get_theme_node().get_length('spacing');
        let x = monitor.x + Math.floor((monitor.width - this._bar.get_preferred_width(-1)[1]) / 2) +
            bar.get_border_width(St.Side.LEFT) + bar.get_padding(St.Side.LEFT);
        for (const other of this._appBox.get_children()) {
            const [, width] = other.get_preferred_width(-1);
            if (other === button)
                return x + width / 2;
            x += width + gap;
        }
        return monitor.x + monitor.width / 2;
    }

    _openNew(app) {
        if (app.state === Shell.AppState.STOPPED || app.can_open_new_window())
            app.open_new_window(-1);
        Main.overview.hide();
    }

    // The app's menu: open windows, new window, pin or unpin, quit (appmenu.js). The bar stays up
    // while one is open.
    _appMenu(item) {
        if (!item.menu) {
            item.menu = new AppMenu(item.button, item.app, `${this._path}/icons`, this._settings, this._pond.picture);
            item.menu.connect('open-state-changed', (_menu, open) => {
                this._openMenus = Math.max(0, this._openMenus + (open ? 1 : -1));
                this._syncHot();
            });
            item.menu.connect('destroy', () => {
                if (item.menu.isOpen)
                    this._openMenus = Math.max(0, this._openMenus - 1);
            });
            Main.uiGroup.add_child(item.menu.actor);
            item.menu.actor.hide();
            this._menus.addMenu(item.menu);
        }
        return item.menu;
    }
}
