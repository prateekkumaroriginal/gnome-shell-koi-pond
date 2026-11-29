// Koi pond renderer: a borderless WebKitGTK window that shows pond.html.
//
// The shell extension starts this process, turns its window into the desktop window, and talks to
// it over stdin with one JSON object per line:
//   {"p":[x,y,down,middle]}   pointer over the desktop, in window pixels; down is the primary
//                             button, middle the middle one (a middle click drops a pebble)
//   {"leave":true}     pointer left the desktop
//   {"pause":bool}     stop or resume rendering (desktop covered, overview, lock screen)
//   {"pond":[x,bottom]}   open or close the Pond window above the taskbar's fish button; both are
//                         fractions of the window. {"pond":null} closes it.
// It prints "ready" on stdout once the water has drawn, and "window X Y W H PAGEWIDTH" (or just
// "window") whenever the Pond window opens, moves or closes, in page pixels.
// The renderer itself watches UPower and caps the pond's frame rate, by default at 30 fps on battery
// and 60 fps on mains. It also reads the extension's own settings for those two rates, the sky (an
// hour to hold, the real clock, or a timelapse), the rain, the sound and its volume, and writes the
// ones that are changed in the Pond window.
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
const state = {
    pause: false, onBattery: false, fps: {battery: 30, plugged: 60},
    followClock: false, timelapse: false, hour: 10.4, rain: false, sound: false, volume: 1,
};

function run(script) {
    if (view && loaded)
        view.evaluate_javascript(script, -1, null, null, null, null);
}

// Debug aid: print whether WebGL came up, every few seconds.
function report() {
    view.evaluate_javascript(
        "JSON.stringify({ready:document.querySelector('.water').dataset.ready,fallback:document.querySelector('#desktop').dataset.fallback,size:[innerWidth,innerHeight,devicePixelRatio],gl:pondGL.renderer,programs:!!pondGL.programs,startMs:pondGL.compileMs,rate:Math.round(frameRate),vis:document.visibilityState,paused:loop.paused,fps:loop.fpsCap,sky:[sky.mode,+sky.hour.toFixed(1),sky.rain],sound:[audio.on,audio.ctx&&audio.ctx.state,audio.master&&+audio.master.gain.value.toFixed(3)],win:win.hidden?null:win.dataset.app,pellets:pond.pellets.length,stones:pond.stones.length,fed:pond.fed,flee:pond.school.map(k=>+k.flee.toFixed(2)),stick:!!pond.stick,fish:pond.school.map(k=>[k.x|0,k.y|0])})",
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
    run(`pondPause(${state.pause});pondFps(${state.onBattery ? state.fps.battery : state.fps.plugged});` +
        `pondVolume(${state.volume});` +
        `pondSettings(${state.followClock},${state.timelapse},${state.hour},${state.rain},${state.sound})`);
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
    if (Array.isArray(message.pond))
        run(`pondWindow(${message.pond.map(Number).join(',')})`);
    else if ('pond' in message)
        run('pondWindow()');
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
                state.onBattery = proxy.get_cached_property('OnBattery')?.unpack() ?? false;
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
        if (!['follow-clock', 'timelapse', 'hour', 'rain', 'sound', 'volume', 'battery-fps', 'plugged-in-fps']
            .every(key => schema?.has_key(key)))
            return;
        settings = new Gio.Settings({settings_schema: schema});
    } catch (error) {
        if (debug)
            print(`koi-pond: no settings: ${error.message}`);
        return;
    }
    const update = () => {
        state.followClock = settings.get_boolean('follow-clock');
        state.timelapse = settings.get_boolean('timelapse');
        state.hour = settings.get_double('hour');
        state.rain = settings.get_boolean('rain');
        state.sound = settings.get_boolean('sound');
        state.volume = settings.get_double('volume');
        state.fps = {battery: settings.get_int('battery-fps'), plugged: settings.get_int('plugged-in-fps')};
        applyState();
    };
    settings.connect('changed', update);
    update();
}

// The page reports through a script message: a change made in the Pond window that should be
// remembered, or where that window now is.
function fromPage(text) {
    let message;
    try {
        message = JSON.parse(text);
    } catch {
        return;
    }
    if ('window' in message)
        print(Array.isArray(message.window) ? `window ${message.window.map(Number).join(' ')}` : 'window');
    if (message.settings && settings) {
        const {follow, lapse, hour, rain, sound} = message.settings;
        for (const [key, value] of [['follow-clock', follow], ['timelapse', lapse], ['rain', rain], ['sound', sound]]) {
            if (settings.get_boolean(key) !== Boolean(value))
                settings.set_boolean(key, Boolean(value));
        }
        if (Number.isFinite(hour) && Math.abs(settings.get_double('hour') - hour) > .004)
            settings.set_double('hour', hour);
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
