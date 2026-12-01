// The pond's settings window. It opens from the Extensions app, from "Pond settings" in the Quick
// Settings menu of the Koi pond toggle, and with a right-click on the taskbar's fish button.
//
//   Pond      on or off, the sky, the rain and the sound: what the Pond window on the desktop has too,
//             the desktop icons' selection rectangle and the look of the desktop's menus
//   Power     whether it runs on battery, plugged in, and in each of the system's power modes
//   Taskbar   the pond's taskbar, when it hides, and dragging its apps into another order
//
// Everything is kept in the extension's settings, which the extension and the renderer both watch, so
// a change here shows on the desktop straight away.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {POWER_KEYS, POWER_MODES, Power} from './power.js';

// The same names for the hours as the Pond window uses.
const SKY_NAMES = [[4.7, 'Night'], [6.6, 'Dawn'], [11, 'Morning'], [15, 'Midday'], [17, 'Afternoon'],
    [18.4, 'Golden hour'], [20.2, 'Dusk'], [24.1, 'Night']];
const FRAME_RATES = [60, 30, 15];
const HIDES = ['windows', 'always', 'never'];

function skyLabel(hour) {
    const h = Math.floor(hour) % 24, m = Math.floor((hour % 1) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} · ${SKY_NAMES.find(([until]) => hour < until)[1]}`;
}

function group(page, title, description, rows) {
    const box = new Adw.PreferencesGroup({title, description});
    rows.forEach(row => box.add(row));
    page.add(box);
}

export default class KoiPondPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(640, 780);
        // Handlers on the settings are dropped with the window: the settings object can outlive it.
        const handlers = [];
        const watch = (keys, show) => {
            keys.forEach(key => handlers.push(settings.connect(`changed::${key}`, show)));
            show();
        };
        const flip = (key, title, subtitle = '') => {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            return row;
        };
        // A row that picks one of `labels`. `read` gives the one the settings hold, `write` stores a pick.
        const pick = (title, subtitle, labels, keys, read, write) => {
            const row = new Adw.ComboRow({title, subtitle, model: Gtk.StringList.new(labels)});
            let showing = false;
            row.connect('notify::selected', () => {
                if (!showing)
                    write(row.selected);
            });
            watch(keys, () => {
                showing = true;
                row.selected = Math.max(0, read());
                showing = false;
            });
            return row;
        };
        // A row with a slider. `read` gives the slider's value from the settings, `write` stores it.
        const slide = (title, upper, step, keys, read, write) => {
            const scale = new Gtk.Scale({
                adjustment: new Gtk.Adjustment({lower: 0, upper, step_increment: step, page_increment: step * 10}),
                draw_value: false, hexpand: true, valign: Gtk.Align.CENTER, width_request: 260,
            });
            const row = new Adw.ActionRow({title, activatable_widget: scale});
            row.add_suffix(scale);
            let showing = false;
            scale.connect('value-changed', () => {
                if (!showing)
                    write(scale.get_value());
            });
            watch(keys, () => {
                showing = true;
                scale.set_value(read());
                showing = false;
            });
            return row;
        };

        // ---- Pond ----
        const pond = new Adw.PreferencesPage({title: 'Pond', icon_name: 'preferences-desktop-wallpaper-symbolic'});
        group(pond, '', '', [flip('enabled', 'Show the pond', 'A live koi pond in place of the wallpaper')]);

        const light = () => settings.get_boolean('timelapse') ? 2 : settings.get_boolean('follow-clock') ? 1 : 0;
        const setLight = which => {
            settings.set_boolean('timelapse', which === 2);
            settings.set_boolean('follow-clock', which === 1);
        };
        const hour = slide('Time of day', 23.95, 0.05, ['hour'], () => settings.get_double('hour'), value => {
            // Like the dial in the Pond window, moving it stops the clock and holds that hour.
            settings.set_double('hour', Math.round(value * 100) / 100);
            setLight(0);
        });
        watch(['hour', 'follow-clock', 'timelapse'], () => {
            hour.subtitle = ['', 'Following your clock', 'Running through the day'][light()] || skyLabel(settings.get_double('hour'));
        });
        group(pond, 'Sky', '', [
            pick('Light', '', ['Hold one time of day', 'Follow my clock', 'Timelapse'],
                ['follow-clock', 'timelapse'], light, setLight),
            hour,
        ]);

        const volume = slide('Volume', 100, 1, ['volume'],
            () => settings.get_double('volume') * 100, value => settings.set_double('volume', Math.round(value) / 100));
        settings.bind('sound', volume, 'sensitive', Gio.SettingsBindFlags.GET);
        group(pond, 'Weather and sound', '', [
            flip('rain', 'Rain'),
            flip('sound', 'Sound', 'Water, breeze, rain, crickets and splashes'),
            volume,
        ]);
        group(pond, 'Desktop', '', [
            flip('desktop-selection', 'Selection rectangle', 'Show it while dragging across the desktop'),
            flip('desktop-menus', 'Pond menus', 'The pond\'s look for the desktop\'s right-click menus. Changing it restarts the desktop icons'),
        ]);
        window.add(pond);

        // ---- Power ----
        const power = new Adw.PreferencesPage({title: 'Power', icon_name: 'battery-symbolic'});
        const now = new Adw.ActionRow();
        group(power, '',
            'The pond runs only while its power source and the power mode both allow it. The rest of the time it is stopped and your normal wallpaper shows.',
            [now]);
        const rate = (key, run) => {
            const row = pick('Frame rate', '', FRAME_RATES.map(fps => `${fps} frames a second`), [key],
                () => {
                    const fps = settings.get_int(key);
                    return FRAME_RATES.indexOf(FRAME_RATES.reduce((a, b) => Math.abs(b - fps) < Math.abs(a - fps) ? b : a));
                },
                which => settings.set_int(key, FRAME_RATES[which]));
            settings.bind(run, row, 'sensitive', Gio.SettingsBindFlags.GET);
            return row;
        };
        group(power, 'On battery', '', [flip('run-on-battery', 'Run the pond'), rate('battery-fps', 'run-on-battery')]);
        group(power, 'Plugged in', '', [flip('run-plugged-in', 'Run the pond'), rate('plugged-in-fps', 'run-plugged-in')]);
        const modes = new Adw.PreferencesGroup({title: 'Power mode', description: 'Run the pond while the system is in'});
        for (const mode of Object.values(POWER_MODES))
            modes.add(flip(mode.key, mode.name));
        power.add(modes);
        window.add(power);

        // What the rules above come to at this moment.
        const showNow = () => {
            if (!watcher.ready)
                return;
            const rest = watcher.rest(settings);
            now.title = !settings.get_boolean('enabled') ? 'The pond is switched off'
                : rest ? 'The pond is stopped for now' : 'The pond is running';
            const mode = POWER_MODES[watcher.mode];
            now.subtitle = (watcher.onBattery ? 'On battery' : 'Plugged in') + (mode ? `, ${mode.name} mode` : '');
            // Power modes are only offered where the system has them.
            modes.visible = Boolean(mode);
        };
        const watcher = new Power(showNow);
        watch(['enabled', ...POWER_KEYS], showNow);

        // ---- Taskbar ----
        const taskbar = new Adw.PreferencesPage({title: 'Taskbar', icon_name: 'view-app-grid-symbolic'});
        const hide = pick('Hide the taskbar', '', ['Under windows', 'Always', 'Never'], ['taskbar-hide'],
            () => HIDES.indexOf(settings.get_string('taskbar-hide')), which => settings.set_string('taskbar-hide', HIDES[which]));
        settings.bind('taskbar', hide, 'sensitive', Gio.SettingsBindFlags.GET);
        const reorder = flip('taskbar-reorder', 'Drag apps to reorder them', 'Pinned apps among the pinned, running ones among the rest');
        settings.bind('taskbar', reorder, 'sensitive', Gio.SettingsBindFlags.GET);
        group(taskbar, '', 'A hidden taskbar comes back while the pointer rests on the bottom edge of the screen. Set to hide under windows, it goes only where a window reaches into its place.',
            [flip('taskbar', 'Pond taskbar', 'In place of the dock, with your pinned and running apps'), hide, reorder]);
        window.add(taskbar);

        window.connect('close-request', () => {
            watcher.destroy();
            handlers.forEach(id => settings.disconnect(id));
            return false;
        });
    }
}
