// Koi pond renderer: a borderless WebKitGTK window that shows pond.html.
//
// The shell extension starts this process, turns its window into the desktop window, and talks to
// it over stdin with one JSON object per line:
//   {"p":[x,y,down,middle]}   pointer over the desktop, in window pixels; down is the primary
//                             button, middle the middle one (a middle click drops a pebble)
//   {"leave":true}     pointer left the desktop
//   {"pause":bool}     stop or resume rendering (desktop covered, overview, lock screen)
//   {"insets":[top,bottom]}   how much of the monitor's top and bottom the panels and dock take
// It prints "ready" on stdout once the water has drawn, and "action NAME" when a taskbar button asks
// for something only the shell can do (the app grid, the overview, Quick Settings).
// The renderer itself watches UPower and caps the pond at 30 fps on battery, 60 fps on mains. It also
// reads the extension's own settings for the sky (hold the morning, or follow the clock) and the rain.
// It exits when stdin closes, so it never outlives the extension.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import Gdk from 'gi://Gdk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';
import WebKit from 'gi://WebKit?version=6.0';

// WebKit's bubblewrap sandbox needs unprivileged user namespaces, which Ubuntu 24.04 denies to
// apps without their own AppArmor profile. The page is a single local file with no network
// access and navigation is blocked below, so the renderer runs without that sandbox.
GLib.setenv('WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS', '1', true);

const [width = 1920, height = 1080] = ARGV.map(Number);
const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const pageUri = GLib.filename_to_uri(GLib.build_filenamev([here, 'pond.html']), null);

const debug = Boolean(GLib.getenv('KOI_POND_DEBUG'));
let view = null, loaded = false;
const state = {pause: false, fps: 60, followClock: false, hour: 10.4, rain: false, sound: false, insets: null};

function run(script) {
    if (view && loaded)
        view.evaluate_javascript(script, -1, null, null, null, null);
}

// Debug aid: print whether WebGL came up, every few seconds.
function report() {
    view.evaluate_javascript(
        "JSON.stringify({ready:document.querySelector('.water').dataset.ready,fallback:document.querySelector('#desktop').dataset.fallback,size:[innerWidth,innerHeight,devicePixelRatio],gl:pondGL.renderer,programs:!!pondGL.programs,startMs:pondGL.compileMs,rate:Math.round(frameRate),vis:document.visibilityState,paused:loop.paused,fps:loop.fpsCap,sky:[sky.mode,+sky.hour.toFixed(1),sky.rain],sound:[audio.on,audio.ctx&&audio.ctx.state],win:win.hidden?null:win.dataset.app,bar:!!document.querySelector('.koi-bar'),insets:[desktop.style.getPropertyValue('--top'),desktop.style.getPropertyValue('--bottom')],pellets:pond.pellets.length,stones:pond.stones.length,fed:pond.fed,flee:pond.school.map(k=>+k.flee.toFixed(2)),stick:!!pond.stick,fish:pond.school.map(k=>[k.x|0,k.y|0])})",
        -1, null, null, null, (source, result) => {
            try {
                print(`koi-pond: ${source.evaluate_javascript_finish(result).to_string()}`);
            } catch (error) {
                print(`koi-pond: ${error.message}`);
            }
        });
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
        report();
        return GLib.SOURCE_REMOVE;
    });
}

// Tell the extension once the water has drawn, so it can fade the desktop in from the old wallpaper.
function reportWhenReady() {
    const check = () => view.evaluate_javascript(
        "document.querySelector('.water').dataset.ready==='true'||document.querySelector('#desktop').dataset.fallback==='true'",
        -1, null, null, null, (source, result) => {
            let ready = false;
            try {
                ready = source.evaluate_javascript_finish(result).to_boolean();
            } catch {}
            if (ready) {
                print('ready');
                return;
            }
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
                check();
                return GLib.SOURCE_REMOVE;
            });
        });
    check();
}

function applyState() {
    const [top, bottom] = state.insets ?? guessInsets();
    run(`pondPause(${state.pause});pondFps(${state.fps});pondInsets(${top},${bottom});` +
        `pondSettings(${state.followClock},${state.hour},${state.rain},${state.sound})`);
}

function handle(line) {
    let message;
    try {
        message = JSON.parse(line);
    } catch {
        return;
    }
    if (Array.isArray(message.p)) {
        const [x, y, down, middle] = message.p.map(Number);
        run(`pondPointer(${x},${y},${down ? 'true' : 'false'},${middle ? 'true' : 'false'})`);
    }
    if (message.leave)
        run('pondLeave()');
    if (Array.isArray(message.insets)) {
        state.insets = message.insets.map(Number);
        applyState();
    }
    if ('pause' in message) {
        state.pause = Boolean(message.pause);
        applyState();
    }
}

function readCommands(app) {
    const input = new Gio.DataInputStream({
        base_stream: new GioUnix.InputStream({fd: 0, close_fd: false}),
    });
    const next = () => input.read_line_async(GLib.PRIORITY_DEFAULT, null, (stream, result) => {
        let line;
        try {
            [line] = stream.read_line_finish_utf8(result);
        } catch {
            line = null;
        }
        if (line === null) {
            app.quit();
            return;
        }
        handle(line);
        next();
    });
    next();
}

function watchBattery() {
    Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.NONE, null,
        'org.freedesktop.UPower', '/org/freedesktop/UPower', 'org.freedesktop.UPower', null,
        (source, result) => {
            let proxy;
            try {
                proxy = Gio.DBusProxy.new_for_bus_finish(result);
            } catch {
                return;
            }
            const update = () => {
                const onBattery = proxy.get_cached_property('OnBattery')?.unpack() ?? false;
                state.fps = onBattery ? 30 : 60;
                applyState();
            };
            proxy.connect('g-properties-changed', update);
            update();
        });
}

// The extension's settings live in its own schemas folder, next to this renderer's. The Settings object
// is kept at module level: left to a local, it would be collected and its change signal with it.
let settings = null;
function watchSettings() {
    try {
        const source = Gio.SettingsSchemaSource.new_from_directory(
            GLib.build_filenamev([GLib.path_get_dirname(here), 'schemas']),
            Gio.SettingsSchemaSource.get_default(), false);
        const schema = source.lookup('org.gnome.shell.extensions.koi-pond', false);
        if (!['follow-clock', 'hour', 'rain', 'sound'].every(key => schema?.has_key(key)))
            return;
        settings = new Gio.Settings({settings_schema: schema});
    } catch (error) {
        if (debug)
            print(`koi-pond: no settings: ${error.message}`);
        return;
    }
    const update = () => {
        state.followClock = settings.get_boolean('follow-clock');
        state.hour = settings.get_double('hour');
        state.rain = settings.get_boolean('rain');
        state.sound = settings.get_boolean('sound');
        applyState();
    };
    settings.connect('changed', update);
    update();
}

// Until the extension says how much room the top bar and dock take, go by the dock's own settings, so
// the taskbar is not drawn underneath a dock that runs along the bottom.
function guessInsets() {
    let bottom = 0;
    try {
        const schema = Gio.SettingsSchemaSource.get_default().lookup('org.gnome.shell.extensions.dash-to-dock', true);
        if (schema) {
            const dock = new Gio.Settings({settings_schema: schema});
            if (dock.get_boolean('dock-fixed') && dock.get_string('dock-position') === 'BOTTOM')
                bottom = dock.get_int('dash-max-icon-size') + 16;
        }
    } catch {}
    return [32, bottom];
}

// The page asks for things through a script message: a taskbar button that opens something real, or a
// change made in the Pond window that should be remembered.
function launch(...ids) {
    for (const id of ids) {
        const info = (GioUnix.DesktopAppInfo ?? Gio.DesktopAppInfo).new(id);
        if (info) {
            try {
                info.launch([], null);
            } catch {}
            return;
        }
    }
}

function fromPage(text) {
    let message;
    try {
        message = JSON.parse(text);
    } catch {
        return;
    }
    if (message.action === 'files')
        launch('org.gnome.Nautilus.desktop', 'nemo.desktop', 'thunar.desktop');
    else if (message.action === 'notes')
        launch('org.gnome.TextEditor.desktop', 'org.gnome.gedit.desktop');
    else if (['apps', 'overview', 'quick'].includes(message.action))
        print(`action ${message.action}`);
    if (message.settings && settings) {
        const {follow, hour, rain, sound} = message.settings;
        if (settings.get_boolean('follow-clock') !== Boolean(follow))
            settings.set_boolean('follow-clock', Boolean(follow));
        if (!follow && Number.isFinite(hour) && Math.abs(settings.get_double('hour') - hour) > .004)
            settings.set_double('hour', hour);
        if (settings.get_boolean('rain') !== Boolean(rain))
            settings.set_boolean('rain', Boolean(rain));
        if (settings.get_boolean('sound') !== Boolean(sound))
            settings.set_boolean('sound', Boolean(sound));
    }
}

const app = new Gtk.Application({
    application_id: 'io.github.prateekkumaroriginal.KoiPond',
    flags: Gio.ApplicationFlags.NON_UNIQUE,
});

app.connect('activate', () => {
    const window = new Gtk.ApplicationWindow({
        application: app,
        title: 'Koi pond',
        decorated: false,
        default_width: width,
        default_height: height,
    });

    const content = new WebKit.UserContentManager();
    content.register_script_message_handler('pond', null);
    content.connect('script-message-received::pond', (_content, value) => fromPage(value.to_string()));

    view = new WebKit.WebView({
        user_content_manager: content,
        // Sound is switched on from the Pond window by a forwarded click, which the page cannot tell
        // from a script, so it is allowed to play without a real one.
        website_policies: new WebKit.WebsitePolicies({autoplay: WebKit.AutoplayPolicy.ALLOW}),
        settings: new WebKit.Settings({
            enable_webgl: true,
            hardware_acceleration_policy: WebKit.HardwareAccelerationPolicy.ALWAYS,
            enable_developer_extras: false,
            enable_back_forward_navigation_gestures: false,
            enable_smooth_scrolling: false,
            enable_write_console_messages_to_stdout: debug,
        }),
        // Input arrives from the extension instead, so the page never sees a click twice.
        can_target: false,
        can_focus: false,
    });
    const water = new Gdk.RGBA();
    water.parse('#0c171d');
    view.set_background_color(water);
    view.connect('context-menu', () => true);
    view.connect('decide-policy', (_view, decision, type) => {
        if (type === WebKit.PolicyDecisionType.NAVIGATION_ACTION &&
            decision.get_navigation_action().get_request().get_uri() !== pageUri) {
            decision.ignore();
            return true;
        }
        return false;
    });
    view.connect('load-changed', (_view, event) => {
        if (event === WebKit.LoadEvent.FINISHED) {
            loaded = true;
            applyState();
            reportWhenReady();
            if (debug)
                report();
        }
    });
    view.connect('web-process-terminated', () => app.quit());

    window.set_child(view);
    view.load_uri(pageUri);
    window.present();

    readCommands(app);
    watchBattery();
    watchSettings();
});

app.run([]);
