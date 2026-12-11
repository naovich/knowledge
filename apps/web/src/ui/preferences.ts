/** E16-US00: appearance choices kept on this device. "system" follows the device setting. */
export type ThemeChoice='system'|'light'|'dark';
export type MotionChoice='system'|'reduce';
const themeKey='knowledge.appearance.theme',motionKey='knowledge.appearance.motion';
const read=(key:string)=>{try{return localStorage.getItem(key);}catch{return null;}};
const write=(key:string,value:string)=>{try{localStorage.setItem(key,value);}catch{/* private mode: choice lasts for this visit only */}};
export function readTheme():ThemeChoice{const v=read(themeKey);return v==='light'||v==='dark'?v:'system';}
export function readMotion():MotionChoice{return read(motionKey)==='reduce'?'reduce':'system';}
export function applyAppearance(theme=readTheme(),motion=readMotion()){
  const root=document.documentElement;
  if(theme==='system')delete root.dataset.theme;else root.dataset.theme=theme;
  if(motion==='reduce')root.dataset.motion='reduce';else delete root.dataset.motion;
}
export function saveTheme(theme:ThemeChoice){write(themeKey,theme);applyAppearance(theme,readMotion());}
export function saveMotion(motion:MotionChoice){write(motionKey,motion);applyAppearance(readTheme(),motion);}
