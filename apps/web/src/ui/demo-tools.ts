/** E16-US12: demonstration generators (simulated plans, no AI) stay out of normal use. They appear only when the
 * learner turns on « Mode démonstration » in Réglages, kept on this device. Open panels follow the switch at once. */
import {useSyncExternalStore} from 'react';
const key='knowledge.demo-tools',changed='knowledge:demo-tools';
export function demoToolsEnabled(){try{return localStorage.getItem(key)==='1';}catch{return false;}}
export function setDemoTools(on:boolean){
  try{if(on)localStorage.setItem(key,'1');else localStorage.removeItem(key);}catch{/* unavailable storage: stays off */}
  window.dispatchEvent(new Event(changed));
}
function subscribe(notify:()=>void){
  const onStorage=(event:StorageEvent)=>{if(event.key===null||event.key===key)notify();};
  window.addEventListener('storage',onStorage);window.addEventListener(changed,notify);
  return ()=>{window.removeEventListener('storage',onStorage);window.removeEventListener(changed,notify);};
}
export function useDemoTools(){return useSyncExternalStore(subscribe,demoToolsEnabled,()=>false);}
