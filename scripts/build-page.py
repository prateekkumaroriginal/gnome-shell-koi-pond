#!/usr/bin/env python3
"""Build the wallpaper page from the pond sources in the notes repo.

The wallpaper is the first Fable pond (https://notes.prateekkumar.site/fable-pond-1). It takes the pond's
own source parts as they are and adds bridge.js, through which the renderer drives the page with the
pointer the shell extension forwards. The page's Pond window is used as it is. Its taskbar is not: the
shell draws its own copy (extension/taskbar.js), and this script also cuts the glyph of its fish button out of
the page's icon sheet, once for that button and once as the symbolic icon of the Quick Settings toggle.

Usage: scripts/build-page.py path/to/notes/fable-pond extension/renderer/pond.html extension/icons
"""
import json, pathlib, re, sys

from outline import outline

src, out, icons = (pathlib.Path(arg) for arg in sys.argv[1:4])
here = pathlib.Path(__file__).resolve().parent
read = lambda name: (src / name).read_text().rstrip('\n')

config = next(v['config'] for v in json.loads(read('variants.json')) if v['config']['id'] == 'fable-pond-1')
# Its own storage key, and no insisting on a hardware renderer: the old wallpaper never did.
config.update(id='koi-pond-wallpaper', software=True)

# The page's stylesheet: the shared rules, then the ones the page template adds after them.
template = read('page.html')
extra = template[template.index('@BASECSS@') + len('@BASECSS@'):template.index('</style>')].strip('\n')
css = read('assets/base.css') + '\n' + extra
# No web font: the wallpaper makes no network requests.
css = css.replace('font-family:Inter,system-ui,sans-serif;', 'font-family:system-ui,sans-serif;')
assert 'Inter' not in css and '.window{' in css and '.dial{' in css
# Nothing really hovers here, so every :hover rule gets a twin that bridge.js can switch on by attribute.
twins = [f"{selector.replace(':hover', '[data-hover]')}{{{body}}}"
         for selector, body in re.findall(r'([^{}]*:hover[^{}]*)\{([^{}]*)\}', css)]
css += '\n' + '\n'.join(twins)
script = '\n'.join(read(name) for name in ['core.js', 'shaders.js', 'render.js', 'audio.js', 'input.js', 'loop.js', 'ui.js'])
script += '\n' + (here / 'bridge.js').read_text().rstrip('\n')
script = (script.replace('/*@VARIANT@*/', json.dumps(config, separators=(',', ':')))
                .replace('/*@FISH@*/', read('assets/koi-skin.js'))
                .replace('/*@SHUB@*/', read('assets/shubunkin-skin.js'))
                .replace('/*@BRANDS@*/', read('assets/app-icons.js')))
assert '/*@' not in script, 'unfilled placeholder'
# On the desktop the right button belongs to the desktop's own menu, so the pebble is on the middle one.
old = '<b>Right-click</b> drops a pebble.'
assert script.count(old) == 1, 'the pebble tip changed'
script = script.replace(old, '<b>Middle-click</b> drops a pebble.')
for name in ('pointerPress', 'pointerMove', 'pointerRelease', 'dropPebble', 'const loop =', 'function queueFrame',
             'function displayWindow', 'function openApp', 'function closeWindow', 'function setSound', 'const space ='):
    assert name in script, f'the pond sources no longer provide {name}'

page = ((here / 'wallpaper.html').read_text().replace('@CSS@', css)
        .replace('@SYMBOLS@', read('assets/symbols.svg')).replace('@JS@', script))
assert 'fonts.googleapis' not in page
out.write_text(page)
print(f'{out}: {len(page)//1024} KB')

# The fish button's glyph, as a file the shell can load. The shell would recolour a symbolic icon by filling
# every shape, which ruins a line drawing, so this one carries the taskbar's own ink colour instead.
sheet = read('assets/symbols.svg')
shapes = re.search(r'<symbol id="i-fish" viewBox="0 0 24 24">(.*?)</symbol>', sheet, re.S).group(1).strip()
(icons / 'bar-pond.svg').write_text(
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" '
    f'stroke="#dff9ed" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">\n  {shapes}\n</svg>\n')
# The same fish for the Quick Settings toggle. That one does have to be symbolic, to take the colour of
# the toggle's label, so its strokes are turned into shapes that can be filled.
strokes = re.findall(r'<path d="([^"]+)"', shapes)
assert len(strokes) == shapes.count('<'), 'the fish is no longer made of plain paths'
(icons / 'koi-pond-symbolic.svg').write_text(
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">'
    f'<path fill="#2e3436" d="{outline(strokes, 2)}"/></svg>\n')
