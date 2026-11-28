
/* ---------- The wallpaper's own part ---------- */
/* The desktop icons window sits above the pond and takes the real clicks, so the shell extension
   forwards the pointer here: position in page pixels, whether the primary button is down, and whether
   the middle one is. Over the water that drives the pond directly. Over the taskbar and its windows
   there are no real mouse events to rely on, so this stands in for them: it tracks what is under the
   pointer, marks it as hovered, clicks buttons, drags the time-of-day dial and moves the window. */
const host = message => { try { window.webkit.messageHandlers.pond.postMessage(JSON.stringify(message)); } catch {} };
const controlAt = (x,y) => { const item=document.elementFromPoint(x,y); return item?.closest('.taskbar,.window') ? item : null; };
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
function moveWindow(x,y) {
  const left=limit(x-press.dx,0,Math.max(0,width-win.offsetWidth)), top=limit(y-press.dy,0,Math.max(0,height-win.offsetHeight));
  space().positions[space().active]={x:left,y:top,full:win.dataset.full==='true'};
  win.style.left=`${left}px`; win.style.top=`${top}px`; win.style.bottom='auto'; win.style.translate='none';
}
window.pondPointer=(x,y,down,middle) => {
  const item=press ? null : controlAt(x,y);
  if (!held || press) hover(press ? controlAt(x,y) : item);
  if (down && !held) {
    held=true;
    if (item) {
      const dial=item.closest('.dial'), box=win.getBoundingClientRect();
      press=dial ? {dial} : item.closest('.window-header') && !item.closest('button') ? {dx:x-box.left,dy:y-box.top} : {button:item.closest('button')};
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
    if (press.dial) turnDial(press.dial,x); else if (press.dx!==undefined) moveWindow(x,y);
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
window.pondInsets=(top,bottom) => { desktop.style.setProperty('--top',`${top}px`); desktop.style.setProperty('--bottom',`${bottom}px`); };

/* On a real desktop most of the taskbar opens the real thing: the app grid, Files, a text editor, the
   overview, Quick Settings. Only the Pond button still opens the pond's own window. */
const REAL = {launcher:'apps',files:'files',notes:'notes',workspace:'overview',tray:'quick'};
desktop.addEventListener('click',event => {
  const app=event.target.closest('.taskbar button')?.dataset.app;
  if (!REAL[app]) return;
  event.stopPropagation();
  host({action:REAL[app]});
},true);

/* Sky, rain and sound are kept in the extension's settings, so they survive a restart and the Quick
   Settings switches show the same thing as the Pond window. The page reports what was changed here;
   the renderer sends back what is stored. */
let stored='';
const settingsNow = () => ({follow:sky.mode==='clock',hour:Math.round(sky.hour*100)/100,rain:sky.rain,sound:audio.on});
window.pondSettings=(follow,hour,rain,sound) => {
  if (press?.dial) return;   /* mid-drag, what comes back is only an echo of the drag */
  const before=JSON.stringify(settingsNow());
  if (follow) sky.mode='clock';
  else if (sky.mode!=='lapse') { sky.mode='still'; sky.hour=limit(Number(hour) || VARIANT.hour,0,23.95); }
  sky.rain=Boolean(rain);
  if (Boolean(sound)!==audio.on) setSound(Boolean(sound));
  stored=JSON.stringify(settingsNow());
  if (stored!==before && space().active==='pond') displayWindow();
  queueFrame();
};
setInterval(() => {
  if (!stored || sky.mode==='lapse') return;
  const now=settingsNow();
  if (now.follow) now.hour=JSON.parse(stored).hour;
  const text=JSON.stringify(now);
  if (text===stored) return;
  stored=text;
  host({settings:now});
},400);
