// Makes the pond's version of app icons that have no hand-drawn one: the app's own picture with its
// light and dark turned into the pond's greens. The extension runs this as a program of its own
// (icons.js), so the shell never waits on it:
//
//   gjs -m tint-icons.js FOLDER
//
// It reads one line of JSON from standard input, a list of {source, name}, and writes FOLDER/name.png
// for each. A picture it cannot read is skipped.

import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';

const SIZE = 128;
// The pond's colours from the darkest part of a picture to the lightest, as red, green and blue.
const RAMP = [[26, 66, 59], [77, 133, 107], [161, 235, 201], [242, 255, 247]];

// For each of the 256 levels of brightness, the colour it turns into.
const TABLE = new Uint8Array(256 * 3);
for (let level = 0; level < 256; level++) {
    const at = level / 255 * (RAMP.length - 1), low = Math.min(RAMP.length - 2, Math.floor(at)), part = at - low;
    for (let c = 0; c < 3; c++)
        TABLE[level * 3 + c] = Math.round(RAMP[low][c] + (RAMP[low + 1][c] - RAMP[low][c]) * part);
}

function tint(source, target) {
    let picture = GdkPixbuf.Pixbuf.new_from_file_at_size(source, SIZE, SIZE);
    if (!picture.get_has_alpha())
        picture = picture.add_alpha(false, 0, 0, 0);
    const width = picture.get_width(), height = picture.get_height(), stride = picture.get_rowstride();
    const pixels = picture.get_pixels();
    for (let y = 0; y < height; y++) {
        for (let at = y * stride, end = at + width * 4; at < end; at += 4) {
            const level = Math.round(0.33 * pixels[at] + 0.5 * pixels[at + 1] + 0.17 * pixels[at + 2]) * 3;
            pixels[at] = TABLE[level];
            pixels[at + 1] = TABLE[level + 1];
            pixels[at + 2] = TABLE[level + 2];
        }
    }
    GdkPixbuf.Pixbuf.new_from_bytes(new GLib.Bytes(pixels), GdkPixbuf.Colorspace.RGB, true, 8, width, height, stride)
        .savev(target, 'png', [], []);
}

const [folder] = ARGV;
const input = new Gio.DataInputStream({base_stream: new GioUnix.InputStream({fd: 0, close_fd: false})});
const [line] = input.read_line_utf8(null);
let done = 0;
for (const {source, name} of JSON.parse(line ?? '[]')) {
    try {
        tint(source, GLib.build_filenamev([folder, `${name}.png`]));
        done++;
    } catch (error) {
        printerr(`${name}: ${error.message}`);
    }
}
print(done);
