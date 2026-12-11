import {useId,useRef,type KeyboardEvent,type ReactNode} from 'react';
import type {LucideIcon} from 'lucide-react';
import {nextTab} from './workshop-model';
import './workshop.css';

/* E16-US14: the shared pieces of « workshop » pages: tabs, tool cards, choice chips and a danger zone. They replace
 * stacks of grey collapsible bars and rows of text buttons. */

export type TabItem<T extends string>={id:T;label:string;icon?:LucideIcon;count?:number|null};
/** Accessible tabs (arrows, Home, End). The caller keeps the value, usually in the address, so a tab can be shared. */
export function Tabs<T extends string>({label,items,value,onChange,children}:{
  label:string;items:readonly TabItem<T>[];value:T;onChange:(id:T)=>void;children:ReactNode;
}){
  const base=useId(),list=useRef<HTMLDivElement>(null);
  const tabId=(id:string)=>base+'tab-'+id,panelId=base+'panel';
  function key(event:KeyboardEvent){
    const next=nextTab(items.map(item=>item.id),value,event.key) as T|null;
    if(!next)return;
    event.preventDefault();onChange(next);
    requestAnimationFrame(()=>list.current?.querySelector<HTMLElement>('#'+CSS.escape(tabId(next)))?.focus());
  }
  return <div className="ws-tabs">
    <div className="ws-tablist" role="tablist" aria-label={label} ref={list} onKeyDown={key}>
      {items.map(item=><button key={item.id} type="button" role="tab" id={tabId(item.id)} aria-selected={item.id===value}
        aria-controls={panelId} tabIndex={item.id===value?0:-1} onClick={()=>onChange(item.id)}>
        {item.icon&&<item.icon aria-hidden="true"/>}{item.label}
        {typeof item.count==='number'&&<span className="ws-count" aria-label={'('+item.count+')'}>{item.count}</span>}
      </button>)}
    </div>
    <div className="ws-panel" role="tabpanel" id={panelId} aria-labelledby={tabId(value)}>{children}</div>
  </div>;
}

/** One tool: an icon, a title, one sentence, then its action or its open content. */
export function ToolCard({icon:Icon,tone,title,children,action,className=''}:{
  icon:LucideIcon;tone?:'sun'|'ok'|'rose';title:string;children?:ReactNode;action?:ReactNode;className?:string;
}){
  return <section className={'ws-tool card '+className} aria-label={title}>
    <span className={'ws-bubble'+(tone?' is-'+tone:'')} aria-hidden="true"><Icon/></span>
    <div className="ws-tool-body"><h3>{title}</h3>{children}{action&&<div className="ws-tool-action">{action}</div>}</div>
  </section>;
}

/** Deletion and other steps that cannot be undone, always apart and at the bottom. */
export function DangerZone({title='Zone sensible',children}:{title?:string;children:ReactNode}){
  return <section className="ws-danger" aria-label={title}><h3>{title}</h3>{children}</section>;
}

export type Choice<T extends string>={value:T;label:string;hint?:string};
/** Choice chips: a radio group (one value) or a checkbox group (several), styled as large pills. */
export function ChoiceChips<T extends string>({legend,options,value,onChange,disabled=false,children}:{
  legend:string;options:readonly Choice<T>[];value:T|readonly T[];onChange:(value:T)=>void;disabled?:boolean;children?:ReactNode;
}){
  const name=useId(),multiple=Array.isArray(value);
  return <fieldset className="ws-chips" disabled={disabled}><legend>{legend}</legend>
    <div className="ws-chip-row">{options.map(option=>{
      const checked=multiple?(value as readonly T[]).includes(option.value):value===option.value;
      return <label key={option.value} className={'ws-chip'+(checked?' is-on':'')} title={option.hint}>
        <input type={multiple?'checkbox':'radio'} name={name} value={option.value} checked={checked} onChange={()=>onChange(option.value)}/>
        <span>{option.label}</span>
      </label>;
    })}</div>
    {children}
  </fieldset>;
}

/** E16-US16: a panel that is a folded bar elsewhere but shows plainly inside a tab (no bar to open). */
export function Reveal({inline=false,className='',summary,open,onOpen,children}:{
  inline?:boolean;className?:string;summary:string;open?:boolean;onOpen:(open:boolean)=>void;children:ReactNode;
}){
  if(inline)return <section className={(className+' ws-inline').trim()} aria-label={summary}><h2 className="ws-inline-title">{summary}</h2>{children}</section>;
  return <details className={className} open={open} onToggle={event=>onOpen(event.currentTarget.open)}><summary>{summary}</summary>{children}</details>;
}

export type Tile<T extends string>=Choice<T>&{icon?:LucideIcon;preview?:ReactNode};
/** E16-US17: an illustrated single choice. Each tile says what it changes (hint) and may show a small preview. */
export function ChoiceTiles<T extends string>({legend,options,value,onChange,disabled=false,children,compact=false}:{
  legend:string;options:readonly Tile<T>[];value:T;onChange:(value:T)=>void;disabled?:boolean;children?:ReactNode;compact?:boolean;
}){
  const name=useId();
  return <fieldset className={'ws-tiles'+(compact?' is-compact':'')} disabled={disabled}><legend>{legend}</legend>
    {children}
    <div className="ws-tile-grid">{options.map(({value:option,label,hint,icon:Icon,preview})=>{
      const checked=value===option;
      return <label key={option} className={'ws-tile'+(checked?' is-on':'')}>
        <input type="radio" name={name} value={option} checked={checked} onChange={()=>onChange(option)}/>
        {preview&&<span className="ws-tile-preview" aria-hidden="true">{preview}</span>}
        <span className="ws-tile-head">{Icon&&<Icon aria-hidden="true"/>}<span className="ws-tile-label">{label}</span></span>
        {hint&&<span className="ws-tile-hint">{hint}</span>}
      </label>;
    })}</div>
  </fieldset>;
}
