// What the pond needs to know about power: whether the computer is on battery (from UPower) and which
// power mode the system is in (from power-profiles-daemon). The extension uses it to stop the pond,
// the settings window to say what is happening. Nothing here belongs to the shell, so both can load it.

import Gio from 'gi://Gio';

export const POWER_MODES = {
    'power-saver': {key: 'run-power-saver', name: 'Power Saver'},
    'balanced': {key: 'run-balanced', name: 'Balanced'},
    'performance': {key: 'run-performance', name: 'Performance'},
};
export const POWER_KEYS = ['run-on-battery', 'run-plugged-in', ...Object.values(POWER_MODES).map(mode => mode.key)];

const SERVICES = {
    source: ['org.freedesktop.UPower', '/org/freedesktop/UPower'],
    modes: ['net.hadess.PowerProfiles', '/net/hadess/PowerProfiles'],
};

export class Power {
    // `onChange` is called once both services have answered, or turned out to be missing, and on
    // every change after that.
    constructor(onChange) {
        this._cancel = new Gio.Cancellable();
        this._waiting = Object.keys(SERVICES).length;
        this._proxies = {};
        this._handlers = [];
        const changed = () => {
            if (this.ready)
                onChange();
        };
        for (const [slot, [name, path]] of Object.entries(SERVICES)) {
            Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.DO_NOT_AUTO_START, null,
                name, path, name, this._cancel, (_source, result) => {
                    let proxy = null;
                    try {
                        proxy = Gio.DBusProxy.new_for_bus_finish(result);
                    } catch {}
                    if (this._cancel.is_cancelled())
                        return;
                    if (proxy) {
                        this._proxies[slot] = proxy;
                        for (const signal of ['g-properties-changed', 'notify::g-name-owner'])
                            this._handlers.push([proxy, proxy.connect(signal, changed)]);
                    }
                    this._waiting--;
                    changed();
                });
        }
    }

    destroy() {
        this._cancel.cancel();
        for (const [proxy, id] of this._handlers)
            proxy.disconnect(id);
        this._handlers = [];
        this._proxies = {};
    }

    get ready() {
        return this._waiting === 0;
    }

    get onBattery() {
        return this._proxies.source?.get_cached_property('OnBattery')?.unpack() ?? false;
    }

    // 'power-saver', 'balanced' or 'performance'; null where the system has no power modes.
    get mode() {
        const mode = this._proxies.modes?.get_cached_property('ActiveProfile')?.unpack();
        return mode in POWER_MODES ? mode : null;
    }

    // Why the pond may not run right now, in a few words, or null while it may. The power source and
    // the power mode both have to allow it.
    rest(settings) {
        if (!settings.get_boolean(this.onBattery ? 'run-on-battery' : 'run-plugged-in'))
            return this.onBattery ? 'Off on battery' : 'Off while plugged in';
        const mode = POWER_MODES[this.mode];
        if (mode && !settings.get_boolean(mode.key))
            return `Off in ${mode.name} mode`;
        return null;
    }
}
