import {useId} from 'react';
import {paletteFor,skyLayout,starPath} from './sky-model';

/** E16-US00: illustrated night sky for a course. Decorative: progress is always repeated in text nearby. */
export function SkyArt({seed,stars,lit,width=800,height=400,compact=false,aside=false,className='sky-art'}:{
  seed:string;stars:number;lit:number;width?:number;height?:number;compact?:boolean;
  /** On a banner with text: the constellation has its own corner, so its lines never cross the words. */aside?:boolean;className?:string;
}){
  const id=useId().replace(/:/g,'');
  const [a,b,c,d,e]=paletteFor(seed);
  const k=compact?.7:1;
  const layout=skyLayout(seed,aside?0:stars,width,height,compact?{x0:.1,y0:.16,spread:.36}:{});
  const corner=aside?skyLayout(seed,stars,440,220,{x0:.06,y0:.12,spread:.72}):null;
  const pts=(corner??layout).points,on=Math.min(lit,pts.length);
  const line=(n:number)=>pts.slice(0,n).map((p,i)=>(i?'L':'M')+p.x.toFixed()+' '+p.y.toFixed()).join('');
  const W=width,H=height;
  const constellation=<>
    {pts.length>1&&<path d={line(pts.length)} fill="none" stroke="#fff" strokeOpacity=".35" strokeWidth="2" strokeDasharray="2 7" strokeLinecap="round"/>}
    {on>1&&<path d={line(on)} fill="none" stroke="#ffe9a0" strokeWidth="2.5"/>}
    {pts.map((p,i)=>i<on
      ?<g key={i}><circle cx={p.x} cy={p.y} r={22*k} fill="#ffd95e" opacity=".22"/><path className={i===on-1?'twinkle':undefined} d={starPath(p.x,p.y,11*k)} fill="#ffd95e" stroke="#ffd95e" strokeWidth={11*k*.3} strokeLinejoin="round"/></g>
      :<circle key={i} cx={p.x} cy={p.y} r={6*k} fill={a} stroke="#fff" strokeWidth={2.5*k} opacity=".9"/>)}
  </>;
  return <><svg className={className} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <defs><linearGradient id={'g'+id} x2="0" y2="1"><stop stopColor={a}/><stop offset=".55" stopColor={b}/><stop offset=".95" stopColor={c}/></linearGradient></defs>
    <rect width={W} height={H} fill={`url(#g${id})`}/>
    {layout.dust.map((s,i)=><circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#fff" opacity=".55"/>)}
    {!aside&&constellation}
    <path d={`M0 ${H*.8}Q${W*.2} ${H*.6} ${W*.42} ${H*.78}T${W*.75} ${H*.72}T${W} ${H*.76}V${H}H0z`} fill={e}/>
    <path d={`M0 ${H*.9}Q${W*.3} ${H*.72} ${W*.55} ${H*.9}T${W} ${H*.84}V${H}H0z`} fill={d}/>
  </svg>
  {aside&&<svg className="sky-stars" viewBox="0 0 440 220" preserveAspectRatio="xMaxYMin meet" aria-hidden="true" focusable="false">{constellation}</svg>}</>;
}

export type StarState='todo'|'doing'|'done';
const starLabel:Record<StarState,string>={todo:'À découvrir',doing:'En cours',done:'Acquis'};
/** State marker for a chapter or notion: shape AND text differ, never colour alone (E16-US09). */
export function StarDot({state,size=36,label=true}:{state:StarState;size?:number;label?:boolean}){
  return <svg width={size} height={size} viewBox="0 0 36 36" role={label?'img':undefined} aria-label={label?starLabel[state]:undefined} aria-hidden={label?undefined:true} className="star-dot">
    {state==='done'?<><circle cx="18" cy="18" r="17" fill="#ffd95e" opacity=".3"/><path d={starPath(18,18,10)} fill="#f2b72d" stroke="#f2b72d" strokeWidth="3" strokeLinejoin="round"/></>
      :state==='doing'?<><circle cx="18" cy="18" r="14" fill="none" stroke="var(--sun)" strokeWidth="4"/><circle cx="18" cy="18" r="5" fill="var(--sun)"/></>
      :<circle cx="18" cy="18" r="13" fill="none" stroke="var(--line-strong)" strokeWidth="3" strokeDasharray="3 4"/>}
  </svg>;
}
export const starStateLabel=starLabel;

export function Logo({size=34}:{size?:number}){
  return <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden="true" focusable="false">
    <rect width="36" height="36" rx="11" fill="#3b3fd0"/>
    <path d="M8 25 15 13 22 21 28 10" fill="none" stroke="#b9c2ff" strokeWidth="2"/>
    <path d={starPath(28,10,5)} fill="#ffd95e"/><path d={starPath(15,13,3.5)} fill="#fff"/><path d={starPath(8,25,3)} fill="#fff"/>
  </svg>;
}
