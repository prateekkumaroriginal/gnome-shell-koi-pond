
/* ---------- The wallpaper's own part ---------- */
/* What the web page has and the wallpaper leaves out: sound, the Pond window and its notices. */
const audio = {on:false};
const sfx = new Proxy({},{get:() => () => {}});
function audioTick() {}
function showNotice() {}
const space = () => ({active:''});

/* Bridge for the GNOME Shell wallpaper. The desktop icons window sits above the pond and takes the
   real clicks, so the extension forwards the pointer here: position in page pixels, whether the
   primary button is down, and whether the middle one is. A middle click drops a pebble. */
let held=false, middleHeld=false;
window.pondPointer=(x,y,down,middle) => {
  if (down && !held) { held=true; pointerPress(x,y); }
  else if (!down && held) { held=false; pointerMove(x,y,true); pointerRelease(x,y); }
  else pointerMove(x,y,true);
  if (middle && !middleHeld) dropPebble(x,y);
  middleHeld=Boolean(middle);
  queueFrame();
};
window.pondLeave=() => { held=false; middleHeld=false; pointerCancel(); pointerLeave(); };
window.pondPause=value => {
  loop.paused=Boolean(value);
  if (loop.paused) { cancelAnimationFrame(frame); frame=0; } else { lastFrame=performance.now(); queueFrame(); }
};
window.pondFps=value => { loop.fpsCap=limit(Number(value)||60,10,120); };
/* The sky either holds the morning the pond was designed around or follows the real clock. */
window.pondSky=follow => {
  sky.mode=follow ? 'clock' : 'still';
  if (!follow) sky.hour=VARIANT.hour;
  queueFrame();
};
window.pondRain=value => { sky.rain=Boolean(value); queueFrame(); };
