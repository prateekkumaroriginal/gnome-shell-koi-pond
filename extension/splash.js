// A leap out of the water at the foot of the screen, for when the taskbar is out of view and has
// something to show (taskbar.js). A piece of the bar goes straight up from below the edge and falls
// back in, drawn out by its speed; a ring spreads on the edge and drops are flung up, once where it
// leaves and once where it lands.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// Sizes are in px before the display's scale; times in ms.
const WIDTH = 320;            // the patch of screen it all happens in, from the foot of the screen up
const HEIGHT = 190;
const LEAP_MS = 700;
const APEX = 46;              // how far above its place on the bar the piece gets
const TALLER = 0.22;          // how much it is drawn out at its fastest,
const NARROWER = 0.12;        // and thinned
const STILL_MS = 600;         // with animations switched off it only stands in its place for this long
// The rings: when each starts, how long it spreads, and how far across it gets.
const RINGS = [{at: 50, lasts: 600, across: 72}, {at: 630, lasts: 800, across: 116}];
const RING_START = 14;        // how far across a ring is as it appears
const RING_PICTURE = 124;     // the size of splash-ring.svg, whose ring is 116 across
const RING_OPACITY = 242;
// The drops of one spray, each with its speed sideways and upwards in px a second, and when the two
// sprays start.
const DROPS = [[-70, 150], [-34, 205], [6, 230], [40, 190], [78, 140]];
const SPRAYS = [60, 630];
const GRAVITY = 900;
const DROP = 7;               // how big a drop is, as stylesheet.css makes it

// `piece` leaps at `x` across the screen, out of `bottom`, the foot of the screen, and back in. The
// height of the leap is counted from `foot` px above that edge, which is where the bar keeps the
// piece. `scale` is the display's and `ring` the ring's picture file. Gives back the actor that holds
// it all, which goes by itself when the leap is over; destroying it earlier ends the leap.
export function splash(piece, x, bottom, foot, scale, ring) {
    const stage = new St.Widget({clip_to_allocation: true});
    stage.set_size(WIDTH * scale, HEIGHT * scale);
    stage.set_position(Math.round(x - WIDTH * scale / 2), bottom - HEIGHT * scale);
    Main.uiGroup.add_child(stage);
    // Everything is placed from the middle of the stage's foot.
    const middle = WIDTH * scale / 2, floor = HEIGHT * scale;
    const centred = (actor, size) => {
        actor.set_position(Math.round(middle - size / 2), Math.round(floor - size / 2));
        actor.set_pivot_point(0.5, 0.5);
        actor.opacity = 0;
        stage.add_child(actor);
        return actor;
    };

    const rings = RINGS.map(spec => ({
        ...spec,
        actor: centred(new St.Icon({gicon: Gio.icon_new_for_string(ring), icon_size: RING_PICTURE}), RING_PICTURE * scale),
    }));
    const drops = SPRAYS.flatMap(at => DROPS.map(([across, up]) => ({
        at, across, up, actor: centred(new St.Widget({style_class: 'koi-drop'}), DROP * scale),
    })));
    stage.add_child(piece);
    const [, width] = piece.get_preferred_width(-1);
    const [, height] = piece.get_preferred_height(-1);
    piece.set_position(Math.round(middle - width / 2), floor - foot * scale - height);
    // How far down it starts and ends: all under the edge, drawn out as it is there.
    const below = height * (1 + TALLER / 2) + foot * scale;
    piece.set_pivot_point(0.5, 0.5);

    // Like the shell's own animations, it can be switched off or slowed down.
    const still = !St.Settings.get().enable_animations, slow = St.Settings.get().slow_down_factor;
    const length = still ? STILL_MS
        : Math.max(...rings.map(spec => spec.at + spec.lasts), ...drops.map(drop => drop.at + 2000 * drop.up / GRAVITY));
    const show = ms => {
        if (still)
            return;
        // The piece: a thrown thing's height, and it is drawn out the faster it goes.
        const part = Math.min(1, ms / LEAP_MS), speed = Math.abs(1 - 2 * part);
        piece.translation_y = below - (APEX * scale + below) * 4 * part * (1 - part);
        piece.set_scale(1 - NARROWER * speed, 1 + TALLER * speed);
        piece.opacity = ms < LEAP_MS ? 255 : 0;
        for (const {at, lasts, across, actor} of rings) {
            const done = (ms - at) / lasts, spreading = done >= 0 && done <= 1;
            actor.opacity = spreading ? RING_OPACITY * (1 - done) : 0;
            if (spreading) {
                const size = (RING_START + (across - RING_START) * (1 - (1 - done) ** 2)) / 116;
                actor.set_scale(size, size);
            }
        }
        for (const {at, across, up, actor} of drops) {
            const time = (ms - at) / 1000, flight = 2 * up / GRAVITY, flying = time >= 0 && time <= flight;
            actor.opacity = flying ? 255 * (1 - 0.6 * time / flight) : 0;
            if (flying)
                actor.set_translation(across * time * scale, -(up * time - GRAVITY / 2 * time * time) * scale, 0);
        }
    };
    show(0);

    const timeline = new Clutter.Timeline({actor: stage, duration: length * slow});
    timeline.connect('new-frame', (_timeline, ms) => show(ms / slow));
    timeline.connect('completed', () => stage.destroy());
    stage.connect('destroy', () => timeline.stop());
    timeline.start();
    return stage;
}
