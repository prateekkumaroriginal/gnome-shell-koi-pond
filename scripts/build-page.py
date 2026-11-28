#!/usr/bin/env python3
"""Derive the wallpaper page from the notes repo's koi-pond.html.

The wallpaper shows only the pond: the mock taskbar, windows, icon sprite and web font are
dropped, and a small bridge (pondPointer, pondLeave, pondPause, pondFps) is added so the
renderer can drive the page from pointer events the shell extension forwards.

Usage: scripts/build-page.py path/to/koi-pond.html extension/renderer/pond.html
"""
import re, sys

src, out = sys.argv[1], sys.argv[2]
page = open(src, encoding='utf-8').read()

def cut(text, start, end, keep_end=False, replace=''):
    i = text.index(start)
    j = text.index(end, i)
    if not keep_end:
        j += len(end)
    return text[:i] + replace + text[j:]

def swap(text, old, new):
    assert text.count(old) == 1, old[:60]
    return text.replace(old, new)

page = cut(page, '<!--\nISC License', '-->\n')
page = re.sub(r'<link rel="preconnect"[^\n]*\n|<link href="https://fonts[^\n]*\n', '', page)
page = swap(page, 'font-family:Inter,system-ui,sans-serif;', 'font-family:system-ui,sans-serif;')
page = cut(page, '.icon{', '.sr{', keep_end=True)
page = cut(page, '<svg class="assets"', '</symbol></defs></svg>\n')
page = swap(page, '  <div id="taskbars"></div>\n', '')
page = swap(page, '  <section class="window" id="window" aria-labelledby="window-title" hidden></section>\n', '')
page = swap(page, "const taskbars = $('#taskbars');\n", '')
page = swap(page, "const win = $('#window');\n", '')
page = cut(page, 'function updatePond() {', '\n}\n', replace='function updatePond() {}\n')

# Pointer handling becomes plain functions so the forwarded pointer and the page's own events share them.
page = swap(page, 'function stir(event) {\n  const now=performance.now(), x=event.clientX, y=event.clientY, last=pond.stick;',
                  'function stir(x,y) {\n  const now=performance.now(), last=pond.stick;')
page = cut(page, "terrain.addEventListener('pointerdown'", '/* Taps on the koi', keep_end=True, replace='''function press(x,y) { pond.touch={x,y}; pond.dragged=false; }
function drag(x,y) {
  if (!pond.touch) { stir(x,y); return; }
  const gap=Math.hypot(x-pond.touch.x,y-pond.touch.y);
  if (gap<=5) return;
  const scale=pondScale(), steps=Math.min(4,Math.ceil(gap/(.02*scale)));
  for (let i=1;i<=steps;i++) disturb(pond.touch.x+(x-pond.touch.x)*i/steps,pond.touch.y+(y-pond.touch.y)*i/steps,.03*scale,1.6);
  pond.touch={x,y}; pond.dragged=true; queueFrame();
}
function release(x,y) {
  if (!pond.touch) return;
  const dragged=pond.dragged;
  pond.touch=null; pond.dragged=false;
  if (dragged) return;
  const koi=koiHit(x,y);
  if (koi) tapKoi(x,y,koi); else tossFood(x,y);
}
terrain.addEventListener('pointerdown',event => {
  if (event.button!==0) return;
  press(event.clientX,event.clientY); terrain.setPointerCapture(event.pointerId);
});
terrain.addEventListener('pointermove',event => { if (pond.touch || event.pointerType==='mouse') drag(event.clientX,event.clientY); });
terrain.addEventListener('pointerup',event => release(event.clientX,event.clientY));
terrain.addEventListener('pointerleave',() => { pond.stick=null; });
for (const event of ['pointercancel','lostpointercapture']) terrain.addEventListener(event,() => { pond.touch=null; });

''')
page = cut(page, '/* Taskbar and windows', 'function queueFrame()', keep_end=True)

page = swap(page, '''function queueFrame() {
  if (!frame && !document.hidden) frame=requestAnimationFrame(paint);
}
function paint(now) {
  frame=0;
  if (!width || !height) return;''', '''/* The wallpaper renderer pauses the pond while the desktop is covered and caps the frame rate on battery. */
let paused=false, fpsCap=60, lastPaint=0;
function queueFrame() {
  if (!frame && !document.hidden && !paused) frame=requestAnimationFrame(paint);
}
function paint(now) {
  frame=0;
  if (!width || !height || paused) return;
  if (now-lastPaint<1000/fpsCap-4) { queueFrame(); return; }
  lastPaint=now;''')
page = swap(page, 'renderTaskbar();\nsetInterval(updateClocks,10000);\n', '''
/* Bridge for the GNOME Shell wallpaper. The desktop icons window sits above the pond and takes the
   real clicks, so the extension forwards the pointer here: position in page pixels and whether the
   primary button is down. */
let held=false;
window.pondPointer=(x,y,down) => {
  if (down && !held) { held=true; press(x,y); }
  else if (!down && held) { held=false; drag(x,y); release(x,y); }
  else drag(x,y);
  queueFrame();
};
window.pondLeave=() => { held=false; pond.touch=null; pond.stick=null; };
window.pondPause=value => {
  paused=Boolean(value);
  if (paused) { cancelAnimationFrame(frame); frame=0; } else { lastFrame=performance.now(); queueFrame(); }
};
window.pondFps=value => { fpsCap=limit(Number(value)||60,10,120); };
''')
assert 'win' not in re.findall(r'\bwin\b', page), 'stray window reference'
for word in ('taskbars', 'renderTaskbar', 'space()', 'desk.', 'Inter'):
    assert word not in page, word
page = page.replace('<title>Koi Pond</title>', '<title>Koi pond wallpaper</title>')
open(out, 'w', encoding='utf-8').write(page)
print(f'{out}: {len(page)//1024} KB')
