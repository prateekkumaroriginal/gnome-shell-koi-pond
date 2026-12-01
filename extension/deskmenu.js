// The pond's look for the right-click menus of the desktop: the ones the desktop icons app (Desktop
// Icons NG) shows on bare desktop and on its icons. They are another program's menus, drawn by GTK 3,
// so they are reached in two ways:
//
//   - That app marks its menus with a style class of their own. desktop-menu.css restyles just those,
//     and one line in ~/.config/gtk-3.0/gtk.css imports it. GTK reads that file as an app starts, so
//     the desktop icons app is restarted when the line goes in or out. The line is taken out again
//     when the setting or the extension is switched off.
//   - GTK draws a frame around every menu that the stylesheet cannot reach: a grey outline with tight
//     corners. The shell cuts each of these menus to the rounded shape instead and gives it a shadow.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const SETTING = 'desktop-menus';
const ICONS_APP = 'ding@rastersoft.com';
const STYLESHEET = 'desktop-menu.css';
const NOTE = '/* Koi Pond Wallpaper: the pond\'s look for the desktop\'s right-click menus. The extension adds and removes these two lines. */';
const MENUS = [Meta.WindowType.DROPDOWN_MENU, Meta.WindowType.POPUP_MENU];
const RADIUS = 15;   // the menu's corner radius in desktop-menu.css
const EFFECT = 'koi-desktop-menu';

// Keeps what is inside a rounded box and paints a soft shadow around it. `box` is the box's left, top,
// width and height in the actor, `size` the actor's size, all in pixels.
const MenuShape = GObject.registerClass(
class KoiMenuShape extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Shell.SnippetHook.FRAGMENT,
            'uniform vec2 size;\nuniform vec4 box;\nuniform float radius;\n',
            `vec2 fromCorner = abs(cogl_tex_coord_in[0].st * size - (box.xy + box.zw * 0.5)) - (box.zw * 0.5 - vec2(radius));
             float outside = length(max(fromCorner, 0.0)) + min(max(fromCorner.x, fromCorner.y), 0.0) - radius;
             float shadow = 0.34 * exp(-max(outside, 0.0) / 2.6);
             cogl_color_out = mix(cogl_color_out, vec4(0.0, 0.0, 0.0, shadow), smoothstep(-0.5, 0.5, outside));`,
            false);
    }

    // The window's frame is the menu itself; the buffer around it also holds what GTK drew outside it.
    // The picture an effect works on is a little larger than its actor: Clutter adds two pixels on the
    // left and top and one on the right and bottom.
    fit(actor) {
        const frame = actor.meta_window.get_frame_rect(), buffer = actor.meta_window.get_buffer_rect();
        this.set_uniform_float(this.get_uniform_location('size'), 2, [actor.width + 3, actor.height + 3]);
        this.set_uniform_float(this.get_uniform_location('box'), 4,
            [frame.x - buffer.x + 2, frame.y - buffer.y + 2, frame.width, frame.height]);
        this.set_uniform_float(this.get_uniform_location('radius'), 1,
            [RADIUS * St.ThemeContext.get_for_stage(global.stage).scale_factor]);
    }
});

// Whether the window is a menu of the desktop icons app: a menu that hangs, through any menus it
// opened from, on that app's desktop window.
function isDesktopMenu(window) {
    if (!MENUS.includes(window.get_window_type()))
        return false;
    for (let parent = window.get_transient_for(), depth = 0; parent && depth < 8; parent = parent.get_transient_for(), depth++) {
        if (parent.customJS_ding)
            return true;
    }
    return false;
}

export class DesktopMenus {
    constructor(extension, settings) {
        this._sheet = Gio.File.new_for_path(`${extension.path}/${STYLESHEET}`);
        this._settings = settings;
        settings.connectObject(`changed::${SETTING}`, () => this._sync(), this);
        global.window_manager.connectObject('map', (_wm, actor) => this._shape(actor), this);
        this._sync();
    }

    destroy() {
        this._settings.disconnectObject(this);
        global.window_manager.disconnectObject(this);
        this._apply(false);
    }

    _sync() {
        this._apply(this._settings.get_boolean(SETTING));
    }

    _apply(on) {
        this._on = on;
        if (!this._setImport(on))
            return;
        // The app is started again by its extension as soon as it has gone.
        try {
            Main.extensionManager.lookup(ICONS_APP)?.stateObj?.data?.currentProcess?.subprocess?.send_signal(15);
        } catch (error) {
            console.warn(`Koi pond: could not restart the desktop icons, so their menus change at the next login: ${error.message}`);
        }
    }

    // Puts the line that imports the stylesheet into the user's GTK 3 stylesheet, or takes it out.
    // Returns whether the file had to change.
    _setImport(on) {
        const file = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_config_dir(), 'gtk-3.0', 'gtk.css']));
        let before = null;
        try {
            before = new TextDecoder().decode(file.load_contents(null)[1]);
        } catch {}
        const others = (before ?? '').split('\n')
            .filter(line => line !== NOTE && !(line.startsWith('@import') && line.includes(`/${STYLESHEET}"`) && line.includes('koi-pond')));
        // An import has to come before everything else in a stylesheet.
        const after = (on ? [NOTE, `@import url("${this._sheet.get_uri()}");`, ...others] : others).join('\n');
        if (after === (before ?? ''))
            return false;
        try {
            if (after.trim() === '') {
                file.delete(null);
            } else {
                GLib.mkdir_with_parents(file.get_parent().get_path(), 0o755);
                file.replace_contents(new TextEncoder().encode(after), null, false, Gio.FileCreateFlags.NONE, null);
            }
        } catch (error) {
            console.warn(`Koi pond: could not change ${file.get_path()}: ${error.message}`);
            return false;
        }
        return true;
    }

    _shape(actor) {
        if (!this._on || !isDesktopMenu(actor.meta_window) || actor.get_effect(EFFECT))
            return;
        const effect = new MenuShape();
        actor.add_effect_with_name(EFFECT, effect);
        effect.fit(actor);
        actor.connect('notify::allocation', () => effect.fit(actor));
    }
}
