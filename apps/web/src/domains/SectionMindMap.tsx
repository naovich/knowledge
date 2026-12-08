import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {LearningNotePanel} from './LearningNotePanel';
import {listNotions,type Notion} from './notion-model';
import type {StructureNode} from './structure-model';

type Props={domainId:string;courseId:string;courseName:string;moduleName:string;chapterName:string;section:StructureNode;focusOnOpen:boolean};
type State={kind:'loading'}|{kind:'ready';notions:Notion[]}|{kind:'error';message:string};
const notionRoute='/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId';
const limit=(value:string)=>{
  const chars=Array.from(value.trim());
  return chars.length>160?chars.slice(0,159).join('').trimEnd()+'…':chars.join('');
};

export function SectionMindMap({domainId,courseId,courseName,moduleName,chapterName,section,focusOnOpen}:Props){
  const [state,setState]=useState<State>({kind:'loading'}),[attempt,retry]=useState(0);
  const titleId=useId(),title=useRef<HTMLHeadingElement>(null),sectionId=section.id;
  useEffect(()=>{
    const request=new AbortController();
    setState({kind:'loading'});
    listNotions({domainId,courseId,sectionId},request.signal).then(notions=>{
      if(!request.signal.aborted)setState({kind:'ready',notions});
    }).catch(error=>{
      if(!request.signal.aborted)setState({kind:'error',message:error instanceof Error?error.message:'Impossible de charger les notions.'});
    });
    return ()=>request.abort();
  },[domainId,courseId,sectionId,attempt]);
  useEffect(()=>{if(focusOnOpen)title.current?.focus();},[focusOnOpen,sectionId]);
  return <section className="panel reader-mind-map" aria-labelledby={titleId}>
    <p>{courseName} › {moduleName} › {chapterName}</p>
    <div className="reader-mind-center">
      <p>Carte mentale de la section</p>
      <h2 id={titleId} ref={title} tabIndex={-1}>{section.name}</h2>
      {section.description&&<p>{section.description}</p>}
    </div>
    <p>Les branches reprennent les notions et les idées déjà enregistrées dans cette section.</p>
    {state.kind==='loading'&&<p role="status">Chargement de la carte mentale…</p>}
    {state.kind==='error'&&<div role="alert"><p>{state.message}</p><button type="button" onClick={()=>retry(value=>value+1)}>Réessayer</button></div>}
    {state.kind==='ready'&&(state.notions.length===0?
      <p role="status">Aucune notion enregistrée à représenter dans cette section.</p>:
      <ul className="reader-mind-branches" aria-label="Branches de la carte mentale">{state.notions.map(notion=>{
        const idea=limit(notion.definition.trim()||notion.explanation);
        const points=notion.blocks.flatMap(block=>block.kind==='list'?block.items:[]).filter(item=>item.trim()).slice(0,3);
        return <li key={notion.id}>
          <h3><Link to={notionRoute} params={{domainId,courseId,sectionId,notionId:notion.id}} search={{from:'mind-map'}}>{notion.title||notion.name}</Link></h3>
          {idea&&<p>{idea}</p>}
          {!!points.length&&<ul aria-label="Sous-idées">{points.map((point,index)=><li key={index}>{limit(point)}</li>)}</ul>}
        </li>;
      })}</ul>)}
    <LearningNotePanel scope={{domainId,courseId,sectionId}} title={section.name} label="Note personnelle de la section"/>
  </section>;
}
