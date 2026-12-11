import type {ReactNode} from 'react';
import {AlertCircle,CheckCircle2,Info} from 'lucide-react';
import {starPath} from './sky-model';

/** E16-US01: one look for loading, empty, error and success, everywhere. */
export function LoadingState({children='Chargement…'}:{children?:ReactNode}){
  return <div className="state" role="status"><span className="spinner" aria-hidden="true"/><div className="state-body">{children}</div></div>;
}
export function ErrorState({children,retry,retryLabel='Réessayer'}:{children:ReactNode;retry?:()=>void;retryLabel?:string}){
  return <div className="state state-error" role="alert"><AlertCircle aria-hidden="true"/><div className="state-body"><div>{children}</div>
    {retry&&<button type="button" className="secondary" onClick={retry} style={{justifySelf:'start'}}>{retryLabel}</button>}</div></div>;
}
export function SuccessState({children}:{children:ReactNode}){
  return <div className="state state-success rise" role="status"><CheckCircle2 aria-hidden="true"/><div className="state-body">{children}</div></div>;
}
export function InfoState({children}:{children:ReactNode}){
  return <div className="state"><Info aria-hidden="true"/><div className="state-body">{children}</div></div>;
}
export type IllustrationKind='sky'|'star'|'moon'|'telescope';
/** Small decorative scenes for empty screens and successes. */
export function Illustration({kind,className='illu'}:{kind:IllustrationKind;className?:string}){
  return <svg className={className} viewBox="0 0 200 140" aria-hidden="true" focusable="false">
    <defs><linearGradient id={'il-'+kind} x2="0" y2="1"><stop stopColor="#1c2370"/><stop offset=".7" stopColor="#5a63d8"/><stop offset="1" stopColor="#ffb98a"/></linearGradient></defs>
    <rect x="10" y="8" width="180" height="124" rx="26" fill={`url(#il-${kind})`}/>
    {[[34,30],[160,26],[120,46],[58,62],[176,70],[90,22]].map(([x,y],i)=><circle key={i} cx={x} cy={y} r={i%2?1.4:1} fill="#fff" opacity=".7"/>)}
    {kind==='sky'&&<><path d="M40 92 78 58 112 78 152 40" fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="2" strokeDasharray="2 6" strokeLinecap="round"/>
      <circle cx="40" cy="92" r="6" fill="#1c2370" stroke="#fff" strokeWidth="2.5"/><circle cx="78" cy="58" r="6" fill="#1c2370" stroke="#fff" strokeWidth="2.5"/>
      <circle cx="112" cy="78" r="6" fill="#1c2370" stroke="#fff" strokeWidth="2.5"/><circle cx="152" cy="40" r="18" fill="#ffd95e" opacity=".25"/><path className="twinkle" d={starPath(152,40,10)} fill="#ffd95e"/></>}
    {kind==='star'&&<><circle cx="100" cy="66" r="34" fill="#ffd95e" opacity=".22"/><path className="pop" style={{transformOrigin:'100px 66px'}} d={starPath(100,66,24)} fill="#ffd95e" stroke="#ffd95e" strokeWidth="6" strokeLinejoin="round"/>
      <path d={starPath(54,40,6)} fill="#fff"/><path d={starPath(150,94,7)} fill="#fff"/><path d={starPath(146,34,4)} fill="#ffd95e"/></>}
    {kind==='moon'&&<><circle cx="118" cy="58" r="26" fill="#ffe9a0"/><circle cx="130" cy="50" r="24" fill="#2f378a"/><path d={starPath(62,46,5)} fill="#ffd95e"/><path d={starPath(80,84,3.5)} fill="#fff"/></>}
    {kind==='telescope'&&<><path d="M70 104 96 70M96 70l30 34M96 70v38" stroke="#e8ebff" strokeWidth="4" strokeLinecap="round"/>
      <rect x="70" y="46" width="64" height="18" rx="9" transform="rotate(-24 102 55)" fill="#ffb98a"/><path className="twinkle" d={starPath(154,30,8)} fill="#ffd95e"/></>}
    <path d="M10 112Q60 96 100 110T190 104V106Q190 132 164 132H36Q10 132 10 106z" fill="#151a52"/>
  </svg>;
}
export function EmptyState({illustration='sky',title,children,action}:{illustration?:IllustrationKind;title:string;children?:ReactNode;action?:ReactNode}){
  return <section className="empty-state rise"><Illustration kind={illustration}/><h2>{title}</h2>{children&&<p>{children}</p>}{action}</section>;
}
