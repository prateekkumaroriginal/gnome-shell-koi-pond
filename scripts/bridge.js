
/* ---------- The wallpaper's own part ---------- */
/* The desktop icons window sits above the pond and takes the real clicks, so the shell extension
   forwards the pointer here: position in page pixels, whether the primary button is down, and whether
   the middle one is. The taskbar and its menu are the shell's own, so nothing on the page is clicked;
   the pointer only ever meets the water. */
let held=false, middleHeld=false;
window.pondPointer=(x,y,down,middle) => {
  if (down && !held) pointerPress(x,y);
  else if (!down && held) { pointerMove(x,y,true); pointerRelease(x,y); }
  else pointerMove(x,y,true);
  held=Boolean(down);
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
window.pondFeed=() => { pondAction('feed'); queueFrame(); };

/* Sky, rain and sound are kept in the extension's settings and set from the taskbar's Pond menu or from
   Quick Settings. The renderer sends what is stored. */
window.pondSettings=(follow,lapse,hour,rain,sound) => {
  if (lapse) sky.mode='lapse';
  else if (follow) sky.mode='clock';
  else { sky.mode='still'; sky.hour=limit(Number.isFinite(hour) ? hour : VARIANT.hour,0,23.95); }
  sky.rain=Boolean(rain);
  if (Boolean(sound)!==audio.on) setSound(Boolean(sound));
  queueFrame();
};
