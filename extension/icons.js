// The pond's icons, for the whole system: an icon theme called KoiPond that the extension sets up in
// the user's icons folder and switches the desktop to, the way an icon pack does on a phone.
//
//   ~/.local/share/icons/KoiPond/
//     index.theme     written here; the theme inherits the icon theme that was in use before
//     pond            a link to the extension's pond-icons: the hand-drawn apps, folders and file types
//     tinted/apps     made here: every other app's own picture, turned into the pond's greens
//                     (tint-icons.js does the work, as a program of its own)
//
// Switched off, or with the extension, the earlier icon theme comes back and the folder goes.
//
// An icon theme can only stand in for icons that apps ask for by name. Some apps point at a picture
// file instead; the taskbar gets the pond's version of those from `picture`.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const SETTING = 'pond-icons';
const EARLIER = 'icons-previous';
const THEME = 'KoiPond';
const NOTE = 'The koi pond\'s icons. Made by the Koi Pond Wallpaper extension, which removes it again.';
const PARTS = [['pond/apps', 'Applications', 64], ['pond/places', 'Places', 64], ['pond/mimetypes', 'MimeTypes', 64],
    ['tinted/apps', 'Applications', 128]];
const TINT_DELAY_MS = 1500;   // apps are often installed several at a time

const DRAWN_SCALE = 1.17;     // a hand-drawn icon keeps a margin for its shadow, so it is shown a little larger

function exists(path) {
    return GLib.file_test(path, GLib.FileTest.EXISTS);
}

// Deletes a folder and what is in it. Links are removed, never followed.
function deleteTree(file) {
    const type = file.query_file_type(Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    if (type === Gio.FileType.DIRECTORY) {
        const children = file.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        for (let info = children.next_file(null); info; info = children.next_file(null))
            deleteTree(file.get_child(info.get_name()));
        children.close(null);
    }
    file.delete(null);
}

export class PondIcons {
    // `onChange` is called whenever the pictures `picture` gives may have changed.
    constructor(extension, settings, onChange) {
        this._drawn = `${extension.path}/pond-icons`;
        this._tinter = `${extension.path}/tint-icons.js`;
        this._settings = settings;
        this._onChange = onChange;
        this._desktop = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._folder = GLib.build_filenamev([GLib.get_user_data_dir(), 'icons', THEME]);
        this._tinted = `${this._folder}/tinted/apps`;
        this._theme = new St.IconTheme();

        settings.connectObject(`changed::${SETTING}`, () => this._sync(), this);
        this._desktop.connectObject('changed::icon-theme', () => this._onThemePicked(), this);
        Shell.AppSystem.get_default().connectObject('installed-changed', () => this._queueTint(), this);
        // Looking up every app's icon is not for the middle of the shell's own start.
        if (Main.layoutManager._startingUp)
            Main.layoutManager.connectObject('startup-complete', () => this._sync(), this);
        else
            this._sync();
    }

    destroy() {
        this._settings.disconnectObject(this);
        this._desktop.disconnectObject(this);
        Shell.AppSystem.get_default().disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        this._destroyed = true;
        this._remove();
    }

    // The app's icon for the taskbar and its menu. For an app that points at a picture file, that is
    // the pond's version of it, kept under the app's own name.
    picture(app, size) {
        if (!this._on)
            return app.create_icon_texture(size);
        const icon = app.get_icon(), larger = Math.round(size * DRAWN_SCALE);
        if (icon instanceof Gio.ThemedIcon)
            return app.create_icon_texture(this._drawnAs(icon.get_names()[0]) ? larger : size);
        const name = app.get_id().replace(/\.desktop$/, '');
        const drawn = this._drawnAs(name), file = drawn ?? `${this._tinted}/${name}.png`;
        if (!exists(file))
            return app.create_icon_texture(size);
        return new St.Icon({gicon: Gio.icon_new_for_string(file), icon_size: drawn ? larger : size});
    }

    // The hand-drawn icon of that name, if there is one.
    _drawnAs(name) {
        return ['apps', 'places', 'mimetypes'].map(part => `${this._drawn}/${part}/${name}.svg`).find(exists);
    }

    _sync() {
        if (this._settings.get_boolean(SETTING))
            this._install();
        else
            this._remove();
    }

    _install() {
        this._on = true;
        try {
            const inUse = this._desktop.get_string('icon-theme');
            if (inUse !== THEME)
                this._settings.set_string(EARLIER, inUse);
            GLib.mkdir_with_parents(this._tinted, 0o755);
            const link = Gio.File.new_for_path(`${this._folder}/pond`);
            let target = null;
            try {
                target = link.query_info('standard::symlink-target', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null).get_symlink_target();
            } catch {}
            if (target !== this._drawn) {
                if (target !== null)
                    link.delete(null);
                link.make_symbolic_link(this._drawn, null);
            }
            this._writeIndex();
        } catch (error) {
            console.warn(`Koi pond: could not set up its icons: ${error.message}`);
            return;
        }
        this._tint();
    }

    // The theme's own description. Writing it anew also tells everything that shows icons to look again.
    _writeIndex() {
        const earlier = this._settings.get_string(EARLIER) || 'Adwaita';
        const text = [
            '[Icon Theme]', `Name=${THEME}`, `Comment=${NOTE}`, `Inherits=${earlier},hicolor`,
            `Directories=${PARTS.map(([folder]) => folder).join(',')}`,
            ...PARTS.flatMap(([folder, context, size]) =>
                ['', `[${folder}]`, `Size=${size}`, 'MinSize=8', 'MaxSize=512', 'Type=Scalable', `Context=${context}`]),
            '',
        ].join('\n');
        Gio.File.new_for_path(`${this._folder}/index.theme`)
            .replace_contents(new TextEncoder().encode(text), null, false, Gio.FileCreateFlags.NONE, null);
    }

    // Every app without a hand-drawn icon gets a tinted one, once. With the theme not yet in use the
    // lookups give the earlier theme's pictures; with it in use they fall through to the same ones.
    _tint() {
        if (this._tinting) {
            this._again = true;
            return;
        }
        const jobs = new Map();
        for (const app of Gio.AppInfo.get_all()) {
            const icon = app.get_icon();
            let name, source;
            if (icon instanceof Gio.ThemedIcon) {
                [name] = icon.get_names();
                source = this._theme.lookup_icon(name, 128, 0)?.get_filename();
            } else if (icon instanceof Gio.FileIcon) {
                name = app.get_id()?.replace(/\.desktop$/, '');
                source = icon.get_file().get_path();
            }
            if (!name || !source || name.includes('/') || name.endsWith('-symbolic') || source.startsWith(`${this._folder}/`))
                continue;
            if (this._drawnAs(name) || exists(`${this._tinted}/${name}.png`) || !exists(source))
                continue;
            jobs.set(name, {source, name});
        }
        if (!jobs.size) {
            this._use();
            return;
        }
        try {
            const tinter = Gio.Subprocess.new(
                [GLib.find_program_in_path('gjs') ?? '/usr/bin/gjs', '-m', this._tinter, this._tinted],
                Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
            this._tinting = true;
            tinter.communicate_utf8_async(`${JSON.stringify([...jobs.values()])}\n`, null, (_tinter, result) => {
                try {
                    tinter.communicate_utf8_finish(result);
                } catch {}
                this._tinting = false;
                if (this._destroyed || !this._on)
                    return;
                this._writeIndex();
                this._use();
                if (this._again) {
                    this._again = false;
                    this._tint();
                }
            });
        } catch (error) {
            console.warn(`Koi pond: could not tint the other apps' icons: ${error.message}`);
            this._use();
        }
    }

    _use() {
        if (this._desktop.get_string('icon-theme') !== THEME)
            this._desktop.set_string('icon-theme', THEME);
        this._onChange();
    }

    _queueTint() {
        if (!this._on || this._tintId)
            return;
        this._tintId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TINT_DELAY_MS, () => {
            this._tintId = 0;
            if (this._on)
                this._tint();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Something else chose an icon theme, such as the accent colour in Settings. The pond's icons
    // stay, over that theme instead of the one before it.
    _onThemePicked() {
        const picked = this._desktop.get_string('icon-theme');
        if (!this._on || picked === THEME)
            return;
        this._settings.set_string(EARLIER, picked);
        this._writeIndex();
        this._use();
    }

    _remove() {
        const was = this._on;
        this._on = false;
        if (this._tintId)
            GLib.Source.remove(this._tintId);
        this._tintId = 0;
        if (this._desktop.get_string('icon-theme') === THEME) {
            const earlier = this._settings.get_string(EARLIER);
            if (earlier)
                this._desktop.set_string('icon-theme', earlier);
            else
                this._desktop.reset('icon-theme');
        }
        try {
            // Only a folder this extension made.
            const [, index] = GLib.file_get_contents(`${this._folder}/index.theme`);
            if (new TextDecoder().decode(index).includes(NOTE))
                deleteTree(Gio.File.new_for_path(this._folder));
        } catch {}
        if (was && !this._destroyed)
            this._onChange();
    }
}
