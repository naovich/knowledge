/* E16-US14: pure helpers behind the shared workshop components. */
/** The tab reached by a key from the current one: arrows wrap around, Home and End jump to the ends. */
export function nextTab(ids:readonly string[],current:string,key:string):string|null{
  if(!['ArrowRight','ArrowDown','ArrowLeft','ArrowUp','Home','End'].includes(key))return null;
  const index=ids.indexOf(current);
  if(index<0)return ids[0]??null;
  if(key==='ArrowRight'||key==='ArrowDown')return ids[(index+1)%ids.length]!;
  if(key==='ArrowLeft'||key==='ArrowUp')return ids[(index-1+ids.length)%ids.length]!;
  if(key==='Home')return ids[0]!;
  if(key==='End')return ids[ids.length-1]!;
  return null;
}
/** A tab id read from the address: an unknown value falls back on the first tab. */
export function readTab<T extends string>(ids:readonly T[],raw:unknown):T{
  return typeof raw==='string'&&(ids as readonly string[]).includes(raw)?raw as T:ids[0]!;
}
