/** E16-US00: deterministic "sky" of a course — one star per notion, lit when the notion is mastered. */
export const skyPalettes=[
  ['#1c2370','#5a63d8','#ffb98a','#151a52','#2a3190'],
  ['#0f3a63','#3d8fc4','#ffe0a3','#0b2c4e','#17517f'],
  ['#4a2368','#b8559b','#ffc48c','#33174f','#662f7c'],
  ['#14404a','#3f9a96','#ffd8a0','#0d2f37','#1d5a63'],
  ['#3a1f5c','#7d5bd6','#ffc2b0','#26143f','#4f2c7d'],
] as const;

/** Stable small hash so a course keeps its colours and star layout across visits. */
export function seedOf(text:string){
  let h=2166136261;
  for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619);}
  return (h>>>0)%2147483646+1;
}
export function random(seed:number){
  let s=seed;
  return ()=>(s=(s*16807)%2147483647)/2147483647;
}
export function paletteFor(seed:string){return skyPalettes[seedOf(seed)%skyPalettes.length];}

/** Eight-pointed star path, centred on (x,y). */
export function starPath(x:number,y:number,r:number){
  let d='';
  for(let i=0;i<8;i++){
    const a=i*Math.PI/4-Math.PI/2,k=i%2?r*.42:r;
    d+=(i?'L':'M')+(x+k*Math.cos(a)).toFixed(1)+' '+(y+k*Math.sin(a)).toFixed(1);
  }
  return d+'z';
}

export type SkyLayout={width:number;height:number;dust:{x:number;y:number;r:number}[];points:{x:number;y:number}[]};
/** Places `count` stars along a rising path and a sprinkle of background dust. Pure, for tests. */
export function skyLayout(seed:string,count:number,width=800,height=400,opts:{x0?:number;y0?:number;spread?:number}={}):SkyLayout{
  const r=random(seedOf(seed)),x0=opts.x0??.36,y0=opts.y0??.1,spread=opts.spread??.3;
  const dust=Array.from({length:46},()=>({x:Math.round(r()*width),y:Math.round(r()*height*.7),r:+(r()*1.3+.5).toFixed(1)}));
  const n=Math.max(0,Math.min(count,40));
  const points=Array.from({length:n},(_,i)=>({x:width*(x0+(.95-x0)*(n===1?.5:i/(n-1))),y:height*(y0+spread*r())}));
  return {width,height,dust,points};
}
