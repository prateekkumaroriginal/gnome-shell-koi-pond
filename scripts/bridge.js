
/* ---------- The wallpaper's own part ---------- */
/* The desktop icons window sits above the pond and takes the real clicks, so the shell extension
   forwards the pointer here: position in page pixels, whether the primary button is down, and whether
   the middle one is. Over the water that drives the pond directly. Over the Pond window there are no
   real mouse events to rely on, so this stands in for them: it tracks what is under the pointer, marks
   it as hovered, clicks buttons and drags the time-of-day dial. */
const host = message => { try { window.webkit.messageHandlers.pond.postMessage(JSON.stringify(message)); } catch {} };
const controlAt = (x,y) => { const item=document.elementFromPoint(x,y); return item?.closest('.window') ? item : null; };
let held=false, middleHeld=false, press=null, hovered=null;
function hover(item) {
  const button=item?.closest('button') || null;
  if (button===hovered) return;
  hovered?.removeAttribute('data-hover');
  button?.setAttribute('data-hover','');
  hovered=button;
}
function turnDial(dial,x) {
  const box=dial.getBoundingClientRect(), min=Number(dial.min), max=Number(dial.max);
  dial.value=min+limit((x-box.left-8)/Math.max(1,box.width-16),0,1)*(max-min);
  dial.dispatchEvent(new Event('input',{bubbles:true}));
}
window.pondPointer=(x,y,down,middle) => {
  const item=press ? null : controlAt(x,y);
  if (!held || press) hover(press ? controlAt(x,y) : item);
  if (down && !held) {
    held=true;
    if (item) {
      const dial=item.closest('.dial');
      press=dial ? {dial} : {button:item.closest('button')};
      if (dial) turnDial(dial,x);
      pointerLeave();
    } else pointerPress(x,y);
  } else if (!down && held) {
    held=false;
    if (press) {
      const button=press.button;
      press=null;
      if (button?.isConnected && controlAt(x,y)?.closest('button')===button) button.click();
    } else { pointerMove(x,y,true); pointerRelease(x,y); }
  } else if (press) {
    if (press.dial) turnDial(press.dial,x);
  } else if (item && !held) pointerLeave();
  else pointerMove(x,y,true);
  if (middle && !middleHeld && !item) dropPebble(x,y);
  middleHeld=Boolean(middle);
  queueFrame();
};
window.pondLeave=() => { held=false; middleHeld=false; press=null; hover(null); pointerCancel(); pointerLeave(); };
window.pondPause=value => {
  loop.paused=Boolean(value);
  if (loop.paused) { cancelAnimationFrame(frame); frame=0; } else { lastFrame=performance.now(); queueFrame(); }
};
window.pondFps=value => { loop.fpsCap=limit(Number(value)||60,10,120); };

/* The taskbar is the shell's own. Its fish button opens and closes the Pond window here, above the
   button: `x` is the button's centre and `bottom` the window's distance from the foot of the screen,
   both as fractions of the page. The shell is told where the window is, so it can show that piece of
   the page above whatever apps are in the way and forward the pointer while it is over it. */
let shown='';
function reportWindow() {
  const open=!win.hidden && space().active==='pond', box=open ? win.getBoundingClientRect() : null;
  const place=box ? [box.left,box.top,box.width,box.height,innerWidth].map(Math.round) : null;
  if (JSON.stringify(place)===shown) return;
  shown=JSON.stringify(place);
  host({window:place});
}
new MutationObserver(reportWindow).observe(win,{attributes:true,childList:true});
window.pondWindow=(x,bottom) => {
  if (x===undefined) { if (space().active) closeWindow(true); return; }
  desktop.style.setProperty('--pond-x',`${x*innerWidth}px`);
  desktop.style.setProperty('--pond-bottom',`${bottom*innerHeight}px`);
  if (space().active==='pond') closeWindow(true); else openApp('pond');
  queueFrame();
};

/* Sky, rain and sound are kept in the extension's settings, so they survive a restart and the Quick
   Settings switches show the same thing as the Pond window. The page reports what was changed here;
   the renderer sends back what is stored. `kept` is the hour the sky holds while it is standing still. */
let stored='', kept=VARIANT.hour;
function settingsNow() {
  if (sky.mode==='still') kept=Math.round(sky.hour*100)/100;
  return {follow:sky.mode==='clock',lapse:sky.mode==='lapse',hour:kept,rain:sky.rain,sound:audio.on};
}
window.pondSettings=(follow,lapse,hour,rain,sound) => {
  if (press?.dial) return;   /* mid-drag, what comes back is only an echo of the drag */
  const before=JSON.stringify(settingsNow());
  sky.mode=lapse ? 'lapse' : follow ? 'clock' : 'still';
  kept=limit(Number.isFinite(hour) ? hour : VARIANT.hour,0,23.95);
  if (sky.mode==='still') sky.hour=kept;
  sky.rain=Boolean(rain);
  if (Boolean(sound)!==audio.on) setSound(Boolean(sound));
  stored=JSON.stringify(settingsNow());
  if (stored!==before && space().active==='pond') displayWindow();
  queueFrame();
};
/* The volume is a setting too, but one the Pond window has no control for. The pond's own sound switch
   always fades to full, so it is followed by a fade to the volume that was asked for. */
let level=1;
const soundSwitch=setSound;
window.pondVolume=value => {
  level=limit(Number.isFinite(value) ? value : 1,0,1);
  if (!audio.on || !audio.master) return;
  const t=audio.ctx.currentTime;
  audio.master.gain.cancelScheduledValues(t);
  audio.master.gain.setTargetAtTime(.8*level*level,t,.3);
};
setSound=on => { soundSwitch(on); pondVolume(level); };
setInterval(() => {
  reportWindow();
  const text=JSON.stringify(settingsNow());
  if (!stored || text===stored) return;
  stored=text;
  host({settings:JSON.parse(text)});
},400);
