import {PrerequisitePathPanel} from './PrerequisitePathPanel';
import { Fragment,useEffect,useId,useMemo,useRef,useState,type ReactNode } from 'react';
import { Link,useLocation } from '@tanstack/react-router';
import { structureLabels,type StructureNode } from '../domains/structure-model';
import { listNotions,safeSourceUrl,sourceLabels,type Notion,type NotionBlock } from '../domains/notion-model';
import { targetLevels } from '../domains/course-model';
import { markAsRead,orderedTree,readCourse,selectionPath,type ReaderScope,type ReaderSearch,type ReadingTarget } from './model';
import './reader.css';
import {StudyNotesPanel} from './StudyNotesPanel';
import {CriticalAnnotationsPanel} from './CriticalAnnotationsPanel';

import {NotionLearningEvidence} from './NotionLearningEvidence';
import {BookOriginDetails} from './BookOriginDetails';
import {NotionStudyCard} from './NotionStudyCard';
import {CourseMindMap} from '../course-mind-map/CourseMindMap';
import {blockAnchor,courseBranches,notionBranches} from '../course-mind-map/model';

export const courseReaderRoute='/domains/$domainId/courses/$courseId/read' as const;
const editorRoute='/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId' as const;
type Result<T>={state:'loading'}|{state:'ready';value:T}|{state:'error';message:string};
const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de charger ce contenu. Réessaie.';
const nodeSearch=(node:StructureNode):ReaderSearch=>node.kind==='section'?{section:node.id}:{node:node.id};

function ReaderLink({scope,search={},children}:{scope:ReaderScope;search?:ReaderSearch;children:ReactNode}){
  return <Link to={courseReaderRoute} params={scope} search={search}>{children}</Link>;
}
function outline(tree:ReturnType<typeof orderedTree>,scope:ReaderScope,selected:string|undefined):ReactNode {
  if(!tree.length)return null;
  return <ol>{tree.map(({node,children},index)=><li key={node.id}>
    <Link to={courseReaderRoute} params={scope} search={nodeSearch(node)} aria-current={selected===node.id?'location':undefined}>
      {structureLabels[node.kind]} {index+1} : {node.name}
    </Link>
    {outline(children,scope,selected)}
  </li>)}</ol>;
}

function ReadingMark({target,onRecorded}:{target:ReadingTarget;onRecorded?:()=>void}){
  const [state,setState]=useState<'ready'|'busy'|'done'>('ready'),[error,setError]=useState('');
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{active.current?.abort();},[]);
  async function submit(){
    if(active.current||state==='done')return;
    const abort=new AbortController();active.current=abort;setError('');setState('busy');
    try{await markAsRead(target,abort.signal);if(!abort.signal.aborted){setState('done');onRecorded?.();}}
    catch(cause){if(!abort.signal.aborted){setError(failure(cause));setState('ready');}}
    finally{if(active.current===abort)active.current=null;}
  }
  return <div className="course-reader-mark">
    <button className="secondary" type="button" disabled={state!=='ready'} onClick={()=>void submit()}>
      {state==='busy'?'Marquage…':state==='done'?'Lu':'Marquer comme lu'}
    </button>
    {state==='done'&&<p role="status">Lecture notée. Cela ne mesure pas ta maîtrise.</p>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}

function Block({block}:{block:NotionBlock}){
  switch(block.kind){
    case 'heading':return <h3>{block.text}</h3>;
    case 'subheading':return <h4>{block.text}</h4>;
    case 'list':return <ul>{block.items.map((item,index)=><li key={index}>{item}</li>)}</ul>;
    case 'quote':return <blockquote>{block.text}</blockquote>;
    case 'caution':return <aside className="course-reader-caution"><p><strong>Point d’attention :</strong> {block.text}</p></aside>;
    case 'example':return <p><strong>Exemple :</strong> {block.text}</p>;
    case 'paragraph':return <p>{block.text}</p>;
  }
}

function ReadNotion({notion,scope,sectionId,focus,fiche=false,noteId}:{notion:Notion;scope:ReaderScope;sectionId:string;focus:boolean;fiche?:boolean;noteId?:string}){
  const id=useId();
  const heading=useRef<HTMLHeadingElement>(null);
  const [evidenceVersion,setEvidenceVersion]=useState(0);
  const target={...scope,kind:'notion' as const,sectionId,notionId:notion.id};
  const hash=useLocation({select:location=>location.hash});
  useEffect(()=>{
    const target=!fiche&&/^notion-reading-block-[0-9]+$/u.test(hash)?document.getElementById(hash):null;
    if(target){target.focus({preventScroll:true});target.scrollIntoView({block:'start'});}
    else heading.current?.focus();
  },[notion.id,focus,fiche,hash]);
  const content=notion.definition||notion.explanation||notion.example||notion.caution||notion.blocks.length>0;
  return <article className="course-reader-notion" aria-labelledby={id+'title'}>
    {focus?<h1 id={id+'title'} tabIndex={-1} ref={heading}>{notion.name}</h1>:<h2 id={id+'title'} tabIndex={-1} ref={heading}>{notion.name}</h2>}
    {notion.title&&notion.title!==notion.name&&<p className="course-reader-subtitle">{notion.title}</p>}
    {fiche?<NotionStudyCard notion={notion}/>:<>
    {!content&&<p>Cette notion n’a pas encore de contenu de lecture.</p>}
    {notion.definition&&<section><h3>Définition courte</h3><p>{notion.definition}</p></section>}
    {notion.explanation&&<section><h3>Explication</h3><p>{notion.explanation}</p></section>}
    {notion.blocks.map((block,index)=><div id={blockAnchor(index)} tabIndex={-1} key={index}><Block block={block}/></div>)}
    {notion.example&&<section><h3>Exemple</h3><p>{notion.example}</p></section>}
    {notion.caution&&<section className="course-reader-caution"><h3>Point d’attention</h3><p>{notion.caution}</p></section>}
    {notion.sources.length>0&&<section><h3>Sources de la notion</h3><ul>{notion.sources.map((source,index)=>{
      const href=source.url?safeSourceUrl(source.url):null;
      return <li key={index}>{sourceLabels[source.kind]} : {href?<a href={href} target="_blank" rel="noopener noreferrer">{source.label}</a>:source.label}{source.locator?' · '+source.locator:''}</li>;
    })}</ul></section>}
    {notion.bookOrigin&&<BookOriginDetails origin={notion.bookOrigin}/>}
    </>}
    {!focus&&<p><ReaderLink scope={scope} search={{section:sectionId,notion:notion.id,map:true}}>Consulter la carte mentale de cette notion</ReaderLink></p>}
    <div className="course-reader-actions">
      {fiche?<ReaderLink scope={scope} search={{section:sectionId,notion:notion.id}}>Retour à la lecture de cette notion</ReaderLink>
        :!focus&&<ReaderLink scope={scope} search={{section:sectionId,notion:notion.id,fiche:true}}>Consulter en mode fiche</ReaderLink>}
      <Link to={editorRoute} params={{...scope,sectionId,notionId:notion.id}}>Ouvrir l’éditeur de cette notion</Link>
      {!focus&&!fiche&&<ReaderLink scope={scope} search={{section:sectionId,notion:notion.id,focus:true}}>Se concentrer sur cette notion</ReaderLink>}
      <ReadingMark key={notion.id} target={target} onRecorded={()=>setEvidenceVersion(version=>version+1)}/>
    </div>
    <NotionLearningEvidence target={target} version={evidenceVersion}/>
    {focus&&<PrerequisitePathPanel key={notion.id} scope={{...scope,sectionId,notionId:notion.id}}/>}
    {focus&&<CriticalAnnotationsPanel scope={{...scope,sectionId,notionId:notion.id}} notionName={notion.name}/>}

    <StudyNotesPanel key={'notes-'+notion.id} target={{...scope,kind:'notion',sectionId,id:notion.id}} title={notion.name} noteId={noteId}/>
  </article>;
}

export function CourseReader({scope,selection}:{scope:ReaderScope;selection:ReaderSearch}){
  const [course,setCourse]=useState<Result<Awaited<ReturnType<typeof readCourse>>>>({state:'loading'});
  const [notions,setNotions]=useState<Result<{sectionId:string;items:Notion[]}>>({state:'loading'});
  const [reload,setReload]=useState(0),[reloadSection,setReloadSection]=useState(0);
  const title=useRef<HTMLHeadingElement>(null);
  const stableScope=useMemo(()=>({domainId:scope.domainId,courseId:scope.courseId}),[scope.domainId,scope.courseId]);
  useEffect(()=>{
    const abort=new AbortController();
    void readCourse(stableScope,abort.signal)
      .then(value=>{if(!abort.signal.aborted)setCourse({state:'ready',value});})
      .catch(cause=>{if(!abort.signal.aborted)setCourse({state:'error',message:failure(cause)});});
    return ()=>abort.abort();
  },[stableScope,reload]);
  const active=selection.section??selection.node;
  const path=course.state==='ready'?selectionPath(course.value.nodes,stableScope.courseId,active):[];
  const item=path.at(-1),sectionId=item?.kind==='section'?item.id:undefined;
  useEffect(()=>{
    if(!sectionId)return;
    const abort=new AbortController();
    setNotions({state:'loading'});
    void listNotions({...stableScope,sectionId},abort.signal)
      .then(items=>{if(!abort.signal.aborted)setNotions({state:'ready',value:{sectionId,items:[...items].sort((a,b)=>a.createdAt.localeCompare(b.createdAt))}});})
      .catch(cause=>{if(!abort.signal.aborted)setNotions({state:'error',message:failure(cause)});});
    return ()=>abort.abort();
  },[stableScope,sectionId,reloadSection]);
  const loaded=course.state==='ready';
  useEffect(()=>{if(loaded&&!selection.notion)title.current?.focus({preventScroll:true});},[loaded,active,selection.notion]);
  if(course.state==='loading')return <p role="status">Chargement du cours…</p>;
  if(course.state==='error')return <section className="panel course-reader"><h1>Cours indisponible</h1><p role="alert">{course.message}</p>
    <div className="course-reader-actions"><button type="button" onClick={()=>{setCourse({state:'loading'});setReload(n=>n+1);}}>Recharger le cours</button><Link to="/domains">Retour aux domaines</Link></div>
  </section>;
  const {domain,course:entry,nodes}=course.value;
  const tree=orderedTree(nodes,entry.id);
  const items=notions.state==='ready'&&notions.value.sectionId===sectionId?notions.value.items:undefined;
  const picked=items?.find(notion=>notion.id===selection.notion);
  const focus=selection.focus===true&&Boolean(picked);
  const fiche=selection.fiche===true&&!focus&&Boolean(picked);
  const map=selection.map===true&&!focus;
  const reading=sectionId?{section:sectionId,...(picked?{notion:picked.id}:{})}:item?nodeSearch(item):{};
  const mapError=active&&!item?'Cet élément n’est plus disponible dans ce cours.':
    (sectionId&&notions.state==='error'?notions.message:items&&selection.notion&&!picked?'Cette notion n’est plus disponible dans cette section.':'');
  const mapLabel=picked?.name??item?.name??entry.name;
  const mapKind=picked?'Notion':item?structureLabels[item.kind]:'Cours';
  return <section className={'panel course-reader'+(focus?' course-reader-focus':'')}>
    <nav aria-label="Contexte de lecture" className="course-reader-context">
      <Link to="/domains">Retour aux domaines</Link>
      <span aria-hidden="true">›</span><span>{domain.name}</span>
      <span aria-hidden="true">›</span><ReaderLink scope={stableScope}>{entry.name}</ReaderLink>
      {path.map(step=><Fragment key={step.id}><span aria-hidden="true">›</span><ReaderLink scope={stableScope} search={nodeSearch(step)}>{step.name}</ReaderLink></Fragment>)}
      {picked&&<><span aria-hidden="true">›</span><span aria-current="page">{picked.name}</span></>}

    </nav>
    <p><Link to="/library-tree" search={{...stableScope,nodeId:item?.id,readNotion:picked?.id,readMode:focus?'focus':fiche?'fiche':undefined}}>
      Consulter l’arbre de connaissance
    </Link></p>

    {map?<CourseMindMap label={mapLabel} kind={mapKind} scope={stableScope} reading={reading}
      loading={Boolean(sectionId)&&!items&&!mapError} error={mapError}
      message={picked?'Cette carte reprend seulement les titres et sous-titres déjà rédigés. Elle n’ajoute aucun lien entre les idées.':
        'Cette carte reprend la structure enregistrée, dans son ordre. Ouvre une branche pour explorer son contenu.'}
      branches={picked&&sectionId?notionBranches(picked.blocks,sectionId,picked.id):courseBranches(nodes,entry.id,item?.id,items??[])}>
      {sectionId&&notions.state==='error'&&<button type="button" onClick={()=>setReloadSection(n=>n+1)}>Recharger les notions</button>}
    </CourseMindMap>:focus&&picked&&sectionId
      ?<><p className="course-reader-kicker">Mode focus</p><ReaderLink scope={stableScope} search={{section:sectionId,notion:picked.id}}>Quitter le mode focus</ReaderLink>
        <ReadNotion key={picked.id} notion={picked} scope={stableScope} sectionId={sectionId} focus noteId={selection.note}/></>
      :<>
        <header><p className="course-reader-kicker">{fiche?'Mode fiche':'Mode lecture'}</p><h1 ref={title} tabIndex={-1}>{entry.name}</h1>
          <p>Niveau cible : {targetLevels[entry.level]}</p>
          {!selection.notion&&(!active||item)&&<p><ReaderLink scope={stableScope} search={{...reading,map:true}}>
            {item?'Consulter la carte mentale de cet élément':'Consulter la carte mentale du cours'}
          </ReaderLink></p>}</header>
        <div className="course-reader-grid">
          {tree.length>0&&<nav aria-label="Sommaire du cours"><h2>Sommaire du cours</h2>{outline(tree,stableScope,active)}</nav>}
          <div className="course-reader-body">
            {!active&&<>
              {entry.description&&<p>{entry.description}</p>}
              {entry.goal&&<p><strong>Objectif d’apprentissage :</strong> {entry.goal}</p>}
              {tree.length===0?<p>Ce cours ne contient encore aucun module.</p>:<p>Choisis un élément dans le sommaire pour lire le cours.</p>}
              <ReadingMark target={{...stableScope,kind:'course'}}/>
              <StudyNotesPanel key={entry.id} target={{...stableScope,kind:'course',id:entry.id}} title={entry.name} noteId={selection.note}/>
            </>}
            {active&&!item&&<p role="alert">Cet élément n’est plus disponible dans ce cours. Choisis un élément dans le sommaire.</p>}
            {item&&<>
              {(!picked||!sectionId)&&<h2>{item.name}</h2>}
              {item.description&&<p>{item.description}</p>}
              {item.goal&&<p><strong>Objectif :</strong> {item.goal}</p>}
              {path.length>1&&<p><ReaderLink scope={stableScope} search={nodeSearch(path[path.length-2])}>Retour à {path[path.length-2].name}</ReaderLink></p>}
              {!sectionId&&<p>{nodes.some(node=>node.parentId===item.id)?'Choisis un élément enfant dans le sommaire.':item.kind==='module'?'Ce module ne contient encore aucun chapitre.':'Ce chapitre ne contient encore aucune section.'}</p>}
              {!selection.notion&&item.kind!=='module'&&<StudyNotesPanel key={item.id} target={{...stableScope,kind:item.kind,id:item.id}} title={item.name} noteId={selection.note}/>}
              {sectionId&&<>
                {notions.state==='error'&&<p role="alert">{notions.message} <button type="button" onClick={()=>setReloadSection(n=>n+1)}>Recharger les notions</button></p>}
                {notions.state!=='error'&&!items&&<p role="status">Chargement des notions…</p>}
                {items&&items.length===0&&<p>Cette section ne contient encore aucune notion.</p>}
                {items&&items.length>0&&<nav aria-label="Notions de la section">
                  <h3>Notions de la section « {item.name} »</h3>
                  <ol>{items.map(notion=><li key={notion.id}><Link to={courseReaderRoute} params={stableScope}
                    search={{section:sectionId,notion:notion.id}} aria-current={picked?.id===notion.id?'page':undefined}>{notion.name}</Link></li>)}</ol>
                </nav>}
                {items&&selection.notion&&!picked&&<p role="alert">Cette notion n’est plus disponible dans cette section.</p>}
                {picked&&<ReadNotion key={picked.id} notion={picked} scope={stableScope} sectionId={sectionId} focus={false} fiche={fiche} noteId={selection.note}/>}
              </>}
            </>}
          </div>
        </div>
      </>}
  </section>;
}
