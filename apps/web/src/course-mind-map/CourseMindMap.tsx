import { useEffect,useId,useRef,useState,type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import type { ReaderScope,ReaderSearch } from '../course-reader/model';
import type { MapBranch } from './model';
import './mind-map.css';

const route='/domains/$domainId/courses/$courseId/read' as const;

export function CourseMindMap({label,kind,scope,reading,branches,message,children,loading=false,error=''}:{
  label:string;kind:string;scope:ReaderScope;reading:ReaderSearch;branches:MapBranch[];message:string;children?:ReactNode;loading?:boolean;error?:string;
}){
  const [list,setList]=useState(false),id=useId();
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus({preventScroll:true});},[label]);

  function draw(entries:MapBranch[],parent=''):ReactNode{
    if(!entries.length)return null;
    return <ol className="mind-map-branches">
      {entries.map((entry,index)=>{
        const ordinal=parent?parent+'.'+(index+1):String(index+1);
        return <li key={entry.id} className="mind-map-branch">
          <div className="mind-map-box"><span className="mind-map-level">{ordinal} · {entry.kind}</span>
            {entry.search?<Link to={route} params={scope} search={entry.search} hash={entry.hash}>{entry.label}</Link>:<strong>{entry.label}</strong>}
          </div>
          {draw(entry.children,ordinal)}
        </li>;
      })}
    </ol>;
  }
  return <section className={'course-mind-map'+(list?' mind-map-list':'')} aria-labelledby={id+'title'}>
    <header>
      <p className="course-reader-kicker">Carte mentale</p>
      <h1 id={id+'title'} tabIndex={-1} ref={heading}>{label}</h1>
      <p>{message}</p>
      <Link to={route} params={scope} search={reading}>Retour à la lecture</Link>
    </header>
    {loading&&<p role="status">Chargement du contenu de cette carte…</p>}
    {error&&<p role="alert">{error}</p>}
    {children}
    {!loading&&!error&&(branches.length>0?<div className="mind-map-sheet">
      <div className="mind-map-modes" role="group" aria-label="Présentation de la carte">
        <button type="button" className="secondary" aria-pressed={!list} onClick={()=>setList(false)}>Vue carte</button>
        <button type="button" className="secondary" aria-pressed={list} onClick={()=>setList(true)}>Vue en liste</button>
      </div>
      <div className="mind-map-root"><span>Sujet central · {kind}</span> <strong>{label}</strong></div>
      <div className="mind-map-canvas" role="group" aria-label="Idées et sous-idées">{draw(branches)}</div>
    </div>:<p>{kind==='Notion'?'Cette notion ne contient encore aucun titre ni sous-titre à représenter.':'Cet élément ne contient encore aucune branche à représenter.'}</p>)}
  </section>;
}
