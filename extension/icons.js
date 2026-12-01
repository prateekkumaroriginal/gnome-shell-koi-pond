// The pond's icons, for the whole system: an icon theme called KoiPond that the extension sets up in
// the user's icons folder and switches the desktop to, the way an icon pack does on a phone.
//
//   ~/.local/share/icons/KoiPond/
//     index.theme     written here; the theme inherits the icon theme that was in use before
//     pond            a link to the extension's pond-icons: the hand-drawn apps, Home and Trash
//     tinted/apps     made here: every other app's own picture, turned into the pond's greens
//                     (tint-icons.js does the work, as a program of its own)
//     launchers       made here: the same for launchers on the desktop that point at a picture file
//
// Folders and files are left to the earlier theme, so Files looks as it always did.
//
// Switched off, or with the extension, the earlier icon theme comes back and the folder goes.
//
// An icon theme can only stand in for icons that are asked for by name. Where an app points at a
// picture file instead, the taskbar gets the pond's version from `picture`. Where a launcher on the
// desktop does, the launcher is given the pond's version as its custom icon, which the desktop icons
// app shows in place of the launcher's own; that is taken off again with the rest.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const SETTING = 'pond-icons';
const EARLIER = 'icons-previous';
const THEME = 'KoiPond';
const NOTE = 'The koi pond\'s icons. Made by the Koi Pond Wallpaper extension, which removes it again.';
const PARTS = [['pond/apps', 'Applications', 64], ['pond/places', 'Places', 64], ['tinted/apps', 'Applications', 128]];
const CUSTOM_ICON = 'metadata::custom-icon';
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
        this._launcherIcons = `${this._folder}/launchers`;
        this._theme = new St.IconTheme();
        this._desktopFolder = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP);

        settings.connectObject(`changed::${SETTING}`, () => this._sync(), this);
        this._desktop.connectObject('changed::icon-theme', () => this._onThemePicked(), this);
        Shell.AppSystem.get_default().connectObject('installed-changed', () => this._queueTint(), this);
        // A launcher put on the desktop, or changed there, is looked at too.
        try {
            this._watch = Gio.File.new_for_path(this._desktopFolder).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
            this._watch.connect('changed', (_watch, file, _other, event) => {
                const changed = [Gio.FileMonitorEvent.CREATED, Gio.FileMonitorEvent.CHANGES_DONE_HINT,
                    Gio.FileMonitorEvent.MOVED_IN, Gio.FileMonitorEvent.RENAMED].includes(event);
                if (changed && file.get_basename().endsWith('.desktop'))
                    this._queueTint();
            });
        } catch {}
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
        this._watch?.cancel();
        this._watch = null;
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
            GLib.mkdir_with_parents(this._launcherIcons, 0o755);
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
    // Launchers on the desktop that point at a picture file are seen to in the same go.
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
            const target = `${this._tinted}/${name}.png`;
            if (!this._drawnAs(name) && !exists(target) && exists(source))
                jobs.set(target, {source, target});
        }
        const dress = new Map();   // launcher → the picture it is to show
        for (const [file, source] of this._launchers()) {
            // A launcher named after an app that has a hand-drawn icon gets that one.
            const name = file.get_basename().replace(/\.desktop$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
            if (!name)
                continue;
            const drawn = this._drawnAs(name), target = `${this._launcherIcons}/${name}.png`;
            dress.set(file, drawn ? drawn.replace(this._drawn, `${this._folder}/pond`) : target);
            if (!drawn && !exists(target) && exists(source))
                jobs.set(target, {source, target});
        }
        const finish = () => {
            for (const [file, picture] of dress) {
                const uri = Gio.File.new_for_path(picture).get_uri();
                try {
                    if (exists(picture) && this._customIcon(file) !== uri)
                        file.set_attribute_string(CUSTOM_ICON, uri, Gio.FileQueryInfoFlags.NONE, null);
                } catch {}
            }
            this._use();
        };
        if (!jobs.size) {
            finish();
            return;
        }
        try {
            const tinter = Gio.Subprocess.new(
                [GLib.find_program_in_path('gjs') ?? '/usr/bin/gjs', '-m', this._tinter],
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
                finish();
                if (this._again) {
                    this._again = false;
                    this._tint();
                }
            });
        } catch (error) {
            console.warn(`Koi pond: could not tint the other apps' icons: ${error.message}`);
            finish();
        }
    }

    // The launchers on the desktop that point at a picture file, each with that file's path.
    _launchers() {
        const found = [];
        try {
            const folder = Gio.File.new_for_path(this._desktopFolder);
            const children = folder.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            for (let info = children.next_file(null); info; info = children.next_file(null)) {
                if (!info.get_name().endsWith('.desktop'))
                    continue;
                const file = folder.get_child(info.get_name());
                const icon = Gio.DesktopAppInfo.new_from_filename(file.get_path())?.get_icon();
                if (icon instanceof Gio.FileIcon)
                    found.push([file, icon.get_file().get_path()]);
            }
            children.close(null);
        } catch {}
        return found;
    }

    _customIcon(file) {
        try {
            return file.query_info(CUSTOM_ICON, Gio.FileQueryInfoFlags.NONE, null).get_attribute_as_string(CUSTOM_ICON);
        } catch {
            return null;
        }
    }

    // Takes the pond's pictures off the desktop's launchers again; any other custom icon stays.
    _undress() {
        for (const [file] of this._launchers()) {
            const picture = this._customIcon(file);
            if (!picture || !Gio.File.new_for_uri(picture).get_path()?.startsWith(`${this._folder}/`))
                continue;
            try {
                Gio.Subprocess.new(['gio', 'set', '-t', 'unset', file.get_path(), CUSTOM_ICON], Gio.SubprocessFlags.NONE);
            } catch {}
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
        this._undress();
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
