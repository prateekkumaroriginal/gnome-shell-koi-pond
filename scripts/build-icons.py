#!/usr/bin/env python3
"""Draw the pond's icons: extension/pond-icons, the hand-drawn part of the "KoiPond" icon theme.

Every icon is a solid pale-mint shape with its detail cut out of it, lit from the top and lifted off
the water by a soft shadow. A glyph is a list of steps on a 24 by 24 grid, applied in order:

    ('f', path)           fill the path
    ('s', path, width)    draw the path as a round stroke
    ('cf', path)          cut the path's inside away
    ('c', path, width)    cut a round stroke away

One glyph can be written under several names, for the apps and file types that share it. Apps that
have no glyph here get a tinted copy of their own picture, made on the user's machine (tint-icons.js).

Usage: scripts/build-icons.py extension/pond-icons [contact-sheet.html]
"""
import math, pathlib, shutil, sys


def circle(cx, cy, r):
    return f'M{cx + r:g} {cy:g}a{r:g} {r:g} 0 1 1 {-2 * r:g} 0 {r:g} {r:g} 0 0 1 {2 * r:g} 0Z'


def box(x, y, w, h, r):
    return (f'M{x + r:g} {y:g}h{w - 2 * r:g}a{r:g} {r:g} 0 0 1 {r:g} {r:g}v{h - 2 * r:g}a{r:g} {r:g} 0 0 1 {-r:g} {r:g}'
            f'h{-(w - 2 * r):g}a{r:g} {r:g} 0 0 1 {-r:g} {-r:g}v{-(h - 2 * r):g}a{r:g} {r:g} 0 0 1 {r:g} {-r:g}Z')


def spokes(count, inner, outer):
    """Lines from a ring of radius `inner` out to radius `outer`, leaving the ring at a tangent."""
    reach = math.sqrt(outer * outer - inner * inner)
    lines = []
    for i in range(count):
        a = 2 * math.pi * i / count
        cos, sin = math.cos(a), math.sin(a)
        turn = lambda x, y: (12 + x * cos - y * sin, 12 + x * sin + y * cos)
        (x0, y0), (x1, y1) = turn(0, -inner), turn(reach, -inner)
        lines.append(f'M{x0:.2f} {y0:.2f}L{x1:.2f} {y1:.2f}')
    return lines


FOLDER = 'M3 6.5A2.5 2.5 0 0 1 5.5 4h3.3a2 2 0 0 1 1.6.8l1.2 1.7h6.9A2.5 2.5 0 0 1 21 9v8.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5Z'
PAGE = 'M6.5 2h7.3a2 2 0 0 1 1.4.6l4.2 4.2a2 2 0 0 1 .6 1.4v11.3a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z'
SCREEN = box(2.5, 4.5, 19, 15, 2.5)
TILE = box(3, 3, 18, 18, 3)
DISC = circle(12, 12, 8.7)
HOUSE = 'M12 2.8 2.8 10.6V19a2 2 0 0 0 2 2h14.4a2 2 0 0 0 2-2v-8.4Z'
SHIELD = 'M12 3.2l2.6 1 2.8-.5 2 2.7-.8 1.9 1 2.9-1.7 5.3L12 21l-5.9-4.5-1.7-5.3 1-2.9-.8-1.9 2-2.7 2.8.5Z'
NOTE = [('c', 'M10.3 16.6v-5.6l4.6-1v5.6', 1.5), ('cf', circle(9.2, 16.6, 1.25)), ('cf', circle(13.8, 15.6, 1.25))]


def folder(*detail):
    return [('f', FOLDER), *detail]


def page(*detail):
    return [('f', PAGE), *detail]


def lines(width, *paths):
    return [('c', path, width) for path in paths]


GLYPHS = {
    # ---- places
    'folder': folder(*lines(1.5, 'M3.4 10.5h17.2')),
    'folder-documents': folder(*lines(1.5, 'M8.3 12.2h7.4', 'M8.3 15.6h5')),
    'folder-download': folder(*lines(1.6, 'M12 10.3v6.4', 'M9.2 14.2l2.8 2.8 2.8-2.8')),
    'folder-music': folder(('c', 'M10.4 16.6v-5.3l4.6-1v5.3', 1.5), ('cf', circle(9.3, 16.6, 1.25)), ('cf', circle(13.9, 15.6, 1.25))),
    'folder-pictures': folder(('c', 'M7.6 17.2l3.1-3.8 2.2 2.5 1.4-1.5 2.1 2.8', 1.5), ('cf', circle(15.3, 11.4, 1.05))),
    'folder-videos': folder(('cf', 'M10.2 10.8v6.4l5.4-3.2Z')),
    'folder-desktop': folder(*lines(1.4, box(8.2, 10.8, 7.6, 4.6, .6), 'M10.4 17.6h3.2')),
    'home': [('f', HOUSE), ('cf', 'M9.7 21v-5.5a1 1 0 0 1 1-1h2.6a1 1 0 0 1 1 1V21Z')],
    'trash': [('f', 'M6.2 8.5h11.6l-.9 10.7a2 2 0 0 1-2 1.8H9.1a2 2 0 0 1-2-1.8Z'), ('s', 'M4.5 5.8h15', 2.3),
              ('s', 'M9.6 5.5V4.2a1 1 0 0 1 1-1h2.8a1 1 0 0 1 1 1v1.3', 1.7), *lines(1.4, 'M10.2 11.5v6', 'M13.8 11.5v6')],
    # ---- kinds of file
    'text': page(*lines(1.7, 'M8 8.2h3', 'M8 12.2h8', 'M8 16.2h8')),
    'image': page(('c', 'M7.4 17.6l3-3.8 2.2 2.6 1.3-1.4 2.7 2.6', 1.5), ('cf', circle(14.6, 10.6, 1.2))),
    'video': page(('cf', 'M9.8 10.2v7l5.9-3.5Z')),
    'audio': page(*NOTE),
    'archive': page(*lines(1.6, 'M12 3.8v1.6', 'M12 8v1.6', 'M12 12.2v1.6'), ('cf', box(10.4, 16, 3.2, 3.6, .7))),
    'script': page(*lines(1.6, 'm8 11 2.6 2.3L8 15.6', 'M12.3 16.2h3.7')),
    'html': page(*lines(1.6, 'M10.3 10.8 7.8 13.4l2.5 2.6', 'M13.7 10.8l2.5 2.6-2.5 2.6')),
    'pdf': page(*lines(1.7, 'M8 8.2h3'), ('cf', box(6.6, 12, 10.8, 5.6, .9))),
    'program': page(('cf', 'M12 9.4l4.2 4.2-4.2 4.2-4.2-4.2Z')),
    'sheet': page(*lines(1.3, box(8, 11, 8, 6.5, .5), 'M8 14.2h8', 'M12 11v6.5')),
    'slides': page(*lines(1.9, 'M8.5 17.2v-2.6', 'M12 17.2v-5.8', 'M15.5 17.2v-4.2')),
    'font': page(*lines(1.6, 'M9 17.2l3-7.6 3 7.6', 'M10.2 14.6h3.6')),
    # ---- apps
    'files': folder(*lines(1.5, 'M3.4 10.5h17.2'), ('c', 'M9.5 15h5', 1.7)),
    't3': [('s', 'M3.5 7.5h7.5', 3.1), ('s', 'M7.2 7.5v9.5', 3.1), ('s', 'M14.2 7.5h5.3l-3.2 3.9a3 3 0 1 1-2.7 4.5', 2.9)],
    'brave': [('f', SHIELD), *lines(1.7, 'M8.6 10l3.4 2.2 3.4-2.2', 'M12 12.2v3.3')],
    'chrome': [('f', DISC), ('c', circle(12, 12, 3.9), 1.5), *[('c', spoke, 1.5) for spoke in spokes(3, 3.9, 8.7)]],
    'firefox': [('f', DISC), ('cf', circle(13.6, 10.4, 4.7)), ('f', circle(13.6, 10.4, 2.8))],
    'zen': [('s', circle(12, 12, 8), 3), ('f', circle(12, 12, 3))],
    'youtube': [('f', box(2, 5.5, 20, 13, 3.6)), ('cf', 'M10 9.2v5.6l5-2.8Z')],
    'terminal': [('f', SCREEN), *lines(1.8, 'm7 9.5 3 2.5-3 2.5', 'M12.5 14.5h4')],
    'settings': [('s', 'M4 7h16', 2.8), ('s', 'M4 17h16', 2.8), ('cf', circle(8, 7, 5.1)), ('cf', circle(16, 17, 5.1)),
                 ('f', circle(8, 7, 3.5)), ('f', circle(16, 17, 3.5))],
    'editor': page(('c', 'M8.2 16.4l.7-2.7 5.2-5.2 2 2-5.2 5.2Z', 1.4)),
    'calculator': [('f', box(4.5, 2.5, 15, 19, 2.5)), ('cf', box(7.6, 5.4, 8.8, 3.8, .8)),
                   *[('cf', circle(x, y, 1.15)) for y in (13, 17) for x in (8.8, 12, 15.2)]],
    'extensions': [('f', 'M4.5 8.5h4.3a2.7 2.7 0 1 1 5.4 0h4.3v4.3a2.7 2.7 0 1 1 0 5.4V21h-14Z')],
    'store': [('f', 'M5.3 8h13.4l-.9 11.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8Z'),
              ('s', 'M8.8 8.5V7.2a3.2 3.2 0 0 1 6.4 0v1.3', 1.8), ('c', 'M9.3 12.2a2.7 2.7 0 0 0 5.4 0', 1.6)],
    'downloader': [('f', TILE), *lines(1.8, 'M12 6.8v7.4', 'M8.7 11.2l3.3 3.3 3.3-3.3', 'M8 17.5h8')],
    'monitor': [('f', SCREEN), ('c', 'M5.5 12.5h3l1.8-3.6 3 6.8 1.9-3.2h3.3', 1.6)],
    'mail': [('f', box(2.5, 5.5, 19, 13, 2.2)), ('c', 'M4.3 8.2l7.7 5.5 7.7-5.5', 1.6)],
    'music': [('f', DISC), ('c', circle(12, 12, 4.4), 1.3), ('cf', circle(12, 12, 1.4))],
    'help': [('f', DISC), ('c', 'M9.6 9.7a2.5 2.5 0 1 1 3.7 2.2c-.8.4-1.3.9-1.3 1.9', 1.7), ('cf', circle(12, 16.9, 1.05))],
    'viewer': [('f', SCREEN), ('c', 'M5 16.8l4.1-4.6 3.2 3.4 2-2 4.7 4.2', 1.6), ('cf', circle(15.8, 9.2, 1.4))],
    'guard': [('f', 'M12 2.8l7.5 2.7v5.8c0 4.6-3 8-7.5 9.9-4.5-1.9-7.5-5.3-7.5-9.9V5.5Z'),
              ('c', 'M12 7.8v5.2', 1.9), ('cf', circle(12, 16.3, 1.15))],
    'code': [('f', TILE), *lines(1.8, 'M9.8 8.7 6.5 12l3.3 3.3', 'M14.2 8.7l3.3 3.3-3.3 3.3')],
}

# The names each glyph is written under, by the theme folder they go in.
NAMES = {
    'places': {
        'folder': ['folder', 'folder-open', 'folder-drag-accept', 'folder-templates', 'folder-publicshare', 'folder-remote',
                   'folder-saved-search', 'user-bookmarks'],
        'folder-documents': ['folder-documents'], 'folder-download': ['folder-download', 'folder-downloads'],
        'folder-music': ['folder-music'], 'folder-pictures': ['folder-pictures'], 'folder-videos': ['folder-videos'],
        'folder-desktop': ['user-desktop'], 'home': ['user-home', 'go-home'],
        'trash': ['user-trash', 'user-trash-full'],
    },
    'mimetypes': {
        'folder': ['inode-directory'],
        'text': ['text-x-generic', 'text-plain', 'x-office-document', 'application-x-generic', 'text-x-preview'],
        'image': ['image-x-generic'], 'video': ['video-x-generic'], 'audio': ['audio-x-generic'],
        'archive': ['package-x-generic', 'application-x-archive'],
        'script': ['text-x-script', 'application-x-shellscript', 'application-x-executable'],
        'html': ['text-html'], 'pdf': ['application-pdf'], 'program': ['application-x-desktop', 'application-x-addon'],
        'sheet': ['x-office-spreadsheet'], 'slides': ['x-office-presentation'], 'font': ['font-x-generic'],
    },
    'apps': {
        'files': ['org.gnome.Nautilus', 'system-file-manager', 'nautilus'],
        't3': ['t3code', 'com.t3tools.T3Code'],
        'brave': ['brave-browser', 'brave', 'brave-desktop', 'com.brave.Browser'],
        'chrome': ['google-chrome', 'chromium', 'chromium-browser', 'chromium_chromium'],
        'firefox': ['firefox', 'firefox_firefox', 'org.mozilla.firefox'],
        'zen': ['zen', 'zen-browser', 'app.zen_browser.zen'],
        'youtube': ['brave-agimnkijcaahngcdmfeangaknmldooml-Default', 'chrome-agimnkijcaahngcdmfeangaknmldooml-Default'],
        'terminal': ['org.gnome.Terminal', 'utilities-terminal', 'org.gnome.Console', 'org.gnome.Ptyxis', 'gnome-terminal'],
        'settings': ['org.gnome.Settings', 'preferences-system', 'preferences-desktop', 'gnome-control-center'],
        'editor': ['org.gnome.TextEditor', 'org.gnome.gedit', 'accessories-text-editor'],
        'calculator': ['org.gnome.Calculator', 'accessories-calculator'],
        'extensions': ['org.gnome.Extensions', 'org.gnome.Shell.Extensions'],
        'store': ['snap-store_snap-store', 'snap-store', 'org.gnome.Software', 'software-store'],
        'downloader': ['4kvideodownloaderplus', '4kvideodownloaderplus.png'],
        'monitor': ['org.gnome.SystemMonitor', 'gnome-system-monitor', 'utilities-system-monitor'],
        'mail': ['thunderbird', 'thunderbird_thunderbird', 'org.mozilla.Thunderbird', 'org.gnome.Geary'],
        'music': ['org.gnome.Rhythmbox3', 'rhythmbox', 'org.gnome.Music'],
        'help': ['org.gnome.Yelp', 'help-browser', 'yelp'],
        'viewer': ['org.gnome.Loupe', 'org.gnome.eog', 'eog', 'org.gnome.Shotwell'],
        'pdf': ['org.gnome.Evince', 'org.gnome.Papers', 'evince'],
        'text': ['libreoffice-writer'], 'sheet': ['libreoffice-calc'], 'slides': ['libreoffice-impress'],
        'guard': ['security-low', 'security-medium', 'security-high'],
        'code': ['vscode', 'code', 'code_code', 'com.visualstudio.code', 'co.anysphere.cursor', 'cursor'],
    },
}
ROUND = 'stroke-linecap="round" stroke-linejoin="round"'


def steps(glyph):
    out = ''
    for step in glyph:
        kind, path = step[0], step[1]
        colour = '#fff' if kind in ('f', 's') else '#000'
        if kind in ('f', 'cf'):
            out += f'<path d="{path}" fill="{colour}"/>'
        else:
            out += f'<path d="{path}" fill="none" stroke="{colour}" stroke-width="{step[2]:g}" {ROUND}/>'
    return out


def svg(glyph):
    return ('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 24 24">'
            '<defs>'
            '<linearGradient id="sheen" gradientUnits="userSpaceOnUse" x1="0" y1="2" x2="0" y2="22">'
            '<stop offset="0" stop-color="#f6fffa"/><stop offset="1" stop-color="#9fe6c9"/></linearGradient>'
            f'<mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">{steps(glyph)}</mask>'
            '<filter id="lift" filterUnits="userSpaceOnUse" x="-3" y="-3" width="30" height="32">'
            '<feGaussianBlur in="SourceAlpha" stdDeviation=".75"/><feOffset dy="1.4"/>'
            '<feComponentTransfer><feFuncA type="linear" slope=".62"/></feComponentTransfer>'
            '<feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>'
            '</defs>'
            '<g transform="translate(12 11.1) scale(.85) translate(-12 -12)">'
            '<g filter="url(#lift)"><rect width="24" height="24" fill="url(#sheen)" mask="url(#cut)"/></g>'
            '</g></svg>\n')


def main():
    out = pathlib.Path(sys.argv[1])
    if out.exists():
        shutil.rmtree(out)
    count, used = 0, set()
    for folder_name, glyphs in NAMES.items():
        (out / folder_name).mkdir(parents=True)
        for glyph, names in glyphs.items():
            used.add(glyph)
            for name in names:
                (out / folder_name / f'{name}.svg').write_text(svg(GLYPHS[glyph]))
                count += 1
    unused = set(GLYPHS) - used
    assert not unused, f'glyphs without a name: {unused}'
    print(f'{out}: {len(used)} glyphs under {count} names')
    if len(sys.argv) > 2:
        cells = ''.join(f'<figure><img src="{(out / folder_name / (names[0] + ".svg")).resolve()}"><figcaption>{glyph}</figcaption></figure>'
                        for folder_name, glyphs in NAMES.items() for glyph, names in glyphs.items())
        pathlib.Path(sys.argv[2]).write_text(
            '<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:16px;display:grid;'
            'grid-template-columns:repeat(8,1fr);gap:10px;background:#1f5148;font:11px sans-serif;color:#dff9ed}'
            'figure{margin:0;display:grid;justify-items:center;gap:2px}img{width:64px;height:64px}</style></head>'
            f'<body>{cells}</body></html>')


if __name__ == '__main__':
    main()
