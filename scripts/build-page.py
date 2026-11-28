#!/usr/bin/env python3
"""Build the wallpaper page from the pond sources in the notes repo.

The wallpaper is the first Fable pond (https://notes.prateekkumar.site/fable-pond-1) with only the
pond in it: no taskbar, windows, hint or sound. It takes the pond's own source parts as they are and
adds bridge.js, through which the renderer drives the page with the pointer the shell extension
forwards.

Usage: scripts/build-page.py path/to/notes/fable-pond extension/renderer/pond.html
"""
import json, pathlib, sys

src, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
here = pathlib.Path(__file__).resolve().parent
read = lambda name: (src / name).read_text().rstrip('\n')

config = next(v['config'] for v in json.loads(read('variants.json')) if v['config']['id'] == 'fable-pond-1')
# Its own storage key, and no insisting on a hardware renderer: the old wallpaper never did.
config.update(id='koi-pond-wallpaper', software=True)

# Only the rules for the pond itself, which come first in the page's stylesheet.
css = read('assets/base.css')
css = css[:css.index('\n.icon{')].replace('font-family:Inter,system-ui,sans-serif;', 'font-family:system-ui,sans-serif;')
assert 'Inter' not in css and '.water{' in css and '.terrain{' in css

script = '\n'.join(read(name) for name in ['core.js', 'shaders.js', 'render.js', 'input.js', 'loop.js'])
script += '\n' + (here / 'bridge.js').read_text().rstrip('\n')
script = (script.replace('/*@VARIANT@*/', json.dumps(config, separators=(',', ':')))
                .replace('/*@FISH@*/', read('assets/koi-skin.js'))
                .replace('/*@SHUB@*/', read('assets/shubunkin-skin.js')))
assert '/*@' not in script, 'unfilled placeholder'
for name in ('pointerPress', 'pointerMove', 'pointerRelease', 'dropPebble', 'const loop =', 'function queueFrame'):
    assert name in script, f'the pond sources no longer provide {name}'

page = (here / 'wallpaper.html').read_text().replace('@CSS@', css).replace('@JS@', script)
out.write_text(page)
print(f'{out}: {len(page)//1024} KB')
