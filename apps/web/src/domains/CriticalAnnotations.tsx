import {announceProposalsChanged} from '../proposals/proposals-api';
import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {domainRequest} from './domain-model';
import {appendToNote} from './note-append';

export type AnnotationType='obsolete'|'outdated_practice'|'contradiction'|'nuance';
export type AnnotationStatus='proposed'|'validated'|'ignored'|'archived'|'transformed';
type Source={url:string;domain:string;title?:string;publishedAt?:string;dateKnown:boolean;sourceType:string;reliabilityHint:number;freshnessHint:number|null};
export type CriticalAnnotation={
  id:string;revision:number;type:AnnotationType;decision:'annotate'|'replace'|'ignore';title:string;passage:string;explanation:string;reason:string;
  alternative?:string;comparison?:{stillTrue:string;changed:string;context:string};confidence:number;lowConfidence:boolean;
  evidence:Array<{url:string;quote:string}>;sources:Source[];location?:{blockId:string;page?:number};status:AnnotationStatus;mode:'mock'|'llm';
  createdAt:string;question?:{prompt:string;answer:string};
  target:{kind:'notion';domainId:string;courseId:string;sectionId:string;notionId:string}|{kind:'book';sourceId:string;partId:string;preparedVersion:string};
};
type Target={kind:'notion';domainId:string;courseId:string;sectionId:string;notionId:string}|{kind:'book';sourceId:string;partId:string};
type Capability={enabled:boolean;mode:'mock'|'llm'|null;questions:boolean};

export const annotationTypeLabel:Record<AnnotationType,string>={
  obsolete:'Information potentiellement obsolète',outdated_practice:'Pratique ancienne',contradiction:'Contradiction',nuance:'Nuance',
};
export const annotationStatusLabel:Record<AnnotationStatus,string>={
  proposed:'Proposée',validated:'Validée',ignored:'Ignorée',archived:'Archivée',transformed:'Transformée en question',
};
const sourceTypeLabel:Record<string,string>={official:'Source officielle',documentation:'Documentation',article:'Article',forum:'Forum',video:'Vidéo',other:'Autre source'};
const percent=(value:number)=>Math.round(value*100)+' %';
const message=(error:unknown,fallback:string)=>error instanceof Error?error.message:fallback;

/** One external source with its indicative quality, never presented as certain. */
export function ResearchSource({source}:{source:Source}){
  return <li><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title??source.domain}</a>{' '}
    <span className="assist-note">· {sourceTypeLabel[source.sourceType]??'Source'} · {source.publishedAt?'publiée le '+new Date(source.publishedAt+'T00:00:00Z').toLocaleDateString('fr-FR',{timeZone:'UTC'}):'date inconnue'}
    {' '}· fiabilité indicative {percent(source.reliabilityHint)}</span></li>;
}

/** The annotation body: type, passage, explanation, comparison and sources (E9-US03, E9-US04). */
export function AnnotationCard({annotation,children,onOpenPassage,preparedVersion}:{annotation:CriticalAnnotation;children?:ReactNode;onOpenPassage?:(blockId:string)=>void;preparedVersion?:string}){
  // A book passage found in an older preparation may point at a block that moved: it is linked again at the next check.
  const stale=annotation.target.kind==='book'&&!!preparedVersion&&annotation.target.preparedVersion!==preparedVersion;
  return <article className="critical-annotation" data-type={annotation.type} aria-label={annotationTypeLabel[annotation.type]+' : '+annotation.title}>
    <p><span className={'badge critical-badge critical-'+annotation.type}>{annotationTypeLabel[annotation.type]}</span>{' '}
      <span className="badge">{annotationStatusLabel[annotation.status]}</span>{' '}
      <span className="assist-note">Confiance {percent(annotation.confidence)}{annotation.mode==='mock'?' · résultat simulé':''}</span></p>
    <h3>{annotation.title}</h3>
    {annotation.lowConfidence&&<p className="assist-note" role="note">Confiance faible : vérifie les sources avant de t’y fier.</p>}
    <blockquote>{annotation.passage}</blockquote>
    {stale&&<p className="assist-note">Annotée sur une préparation précédente du livre : relance une vérification pour relier le passage.</p>}
    {annotation.location&&!stale&&<p>{onOpenPassage?<button type="button" className="text-button" onClick={()=>onOpenPassage(annotation.location!.blockId)}>
      Voir le passage{annotation.location.page?' (page '+annotation.location.page+')':''}</button>
      :<span className="assist-note">Passage {annotation.location.page?'page '+annotation.location.page:'cité dans le texte'}</span>}</p>}
    <p>{annotation.explanation}</p>
    <p><strong>Pourquoi :</strong> {annotation.reason}</p>
    {annotation.alternative&&<p><strong>{annotation.decision==='replace'?'À remplacer par :':'Approche actuelle :'}</strong> {annotation.alternative}</p>}
    {annotation.comparison&&<dl className="critical-comparison" aria-label="Ancienne et nouvelle approche">
      <dt>Ce qui reste vrai</dt><dd>{annotation.comparison.stillTrue}</dd>
      <dt>Ce qui change</dt><dd>{annotation.comparison.changed}</dd>
      <dt>Dans quel contexte</dt><dd>{annotation.comparison.context}</dd>
    </dl>}
    {annotation.question&&<div className="critical-question"><p><strong>Question de révision :</strong> {annotation.question.prompt}</p>
      <details><summary>Réponse attendue</summary><p>{annotation.question.answer}</p></details></div>}
    <details><summary>Sources ({annotation.sources.length})</summary>
      <ul>{annotation.sources.map(source=><ResearchSource key={source.url} source={source}/>)}</ul>
      {annotation.evidence.length>0&&<><p><strong>Extraits cités</strong></p>
        <ul>{annotation.evidence.map((item,index)=><li key={index}><q>{item.quote}</q> <span className="assist-note">({new URL(item.url).hostname})</span></li>)}</ul></>}
    </details>
    {children}
  </article>;
}

const activeStatuses:AnnotationStatus[]=['proposed','validated','transformed'];

/**
 * E9 and E11-US08: asks S4 to compare a notion or a book chapter with external sources, then lets the learner
 * validate, ignore, archive or turn each proposed annotation into a revision question. The content itself never changes.
 */
export function CriticalAnnotations({target,label,onOpenPassage,noteBase,preparedVersion}:{target:Target;label:string;onOpenPassage?:(blockId:string)=>void;noteBase?:string;preparedVersion?:string}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const [capability,setCapability]=useState<Capability|null>(null),[items,setItems]=useState<CriticalAnnotation[]|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[limits,setLimits]=useState<string[]>([]);
  const [reload,setReload]=useState(0);
  const query=target.kind==='notion'?new URLSearchParams({domainId:target.domainId,courseId:target.courseId,sectionId:target.sectionId,notionId:target.notionId})
    :new URLSearchParams({sourceId:target.sourceId,partId:target.partId});
  const key=query.toString();
  useEffect(()=>{
    const c=new AbortController();
    void domainRequest<Capability>('/api/critical-annotations/capability',c.signal).then(value=>{if(!c.signal.aborted)setCapability(value);}).catch(()=>{});
    return ()=>{c.abort();request.current?.abort();};
  },[]);
  useEffect(()=>{
    if(!capability?.enabled)return;
    const c=new AbortController();
    void domainRequest<{annotations:CriticalAnnotation[]}>('/api/critical-annotations?'+key,c.signal)
      .then(value=>{if(!c.signal.aborted)setItems(value.annotations);})
      .catch(cause=>{if(!c.signal.aborted)setError(message(cause,'Impossible de charger les annotations critiques.'));});
    return ()=>c.abort();
  },[capability,key,reload]);
  async function run(task:(signal:AbortSignal)=>Promise<void>){
    if(request.current)return;
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');setNotice('');
    try{await task(c.signal);}
    catch(cause){if(!c.signal.aborted)setError(message(cause,'La demande n’a pas abouti.'));}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  const check=(intent:'check_freshness'|'detect_contradictions')=>run(async signal=>{
    const body=target.kind==='notion'?{kind:'notion',domainId:target.domainId,courseId:target.courseId,sectionId:target.sectionId,notionId:target.notionId}
      :{kind:'book',sourceId:target.sourceId,partId:target.partId};
    const result=await domainRequest<{added:CriticalAnnotation[];skipped:number;limits:string[];consulted:number}>('/api/critical-annotations/check',signal,'POST',{intent,target:body});
    announceProposalsChanged();
    if(signal.aborted)return;
    setLimits(result.limits);
    setNotice(result.added.length
      ?result.added.length+(result.added.length>1?' annotations proposées':' annotation proposée')+' à partir de '+result.consulted+' source(s) externe(s).'
      :result.skipped?'Rien de nouveau : les passages signalés ont déjà une annotation.':'Aucune annotation : les sources consultées ne contredisent pas ce contenu.');
    setReload(value=>value+1);
  });
  const setStatus=(annotation:CriticalAnnotation,status:AnnotationStatus)=>run(async signal=>{
    const result=await domainRequest<{annotation:CriticalAnnotation}>('/api/critical-annotations/'+annotation.id,signal,'PATCH',{status,expectedRevision:annotation.revision});
    announceProposalsChanged();
    if(signal.aborted)return;
    setItems(current=>current?.map(item=>item.id===annotation.id?result.annotation:item)??null);
    setNotice('Annotation '+annotationStatusLabel[status].toLowerCase()+'.');
  });
  const toQuestion=(annotation:CriticalAnnotation)=>run(async signal=>{
    const result=await domainRequest<{annotation:CriticalAnnotation}>('/api/critical-annotations/'+annotation.id+'/question',signal,'POST',{expectedRevision:annotation.revision});
    if(signal.aborted)return;
    setItems(current=>current?.map(item=>item.id===annotation.id?result.annotation:item)??null);
    setNotice('Question de révision créée.');
  });
  const addToNote=(annotation:CriticalAnnotation)=>run(async signal=>{
    if(!noteBase||!annotation.question)return;
    const written=await appendToNote(noteBase+'/learning-note','Question de révision (annotation critique, '+annotationTypeLabel[annotation.type].toLowerCase()+') :',
      annotation.question.prompt+'\nRéponse : '+annotation.question.answer,signal);
    if(!signal.aborted)setNotice(written?'Question ajoutée à ta note personnelle.':'Cette question est déjà à la fin de ta note personnelle.');
  });
  if(!capability?.enabled)return null;
  const active=items?.filter(item=>activeStatuses.includes(item.status))??[];
  const closed=items?.filter(item=>!activeStatuses.includes(item.status))??[];
  return <section className="critical-annotations notion-tutor" aria-labelledby={id} aria-busy={busy}>
    <h2 id={id}>Annotations critiques</h2>
    <p>Le texte {target.kind==='notion'?'de la notion':'du chapitre'} « {label} » est comparé à des sources web récentes{capability.mode==='mock'?' (mode simulé)':''}.
      Rien n’est modifié : chaque annotation est une proposition que tu valides, ignores ou archives.</p>
    <div className="notion-tutor-actions">
      <button type="button" className="secondary" disabled={busy} onClick={()=>void check('check_freshness')}>Détecter les pratiques anciennes ou obsolètes</button>
      <button type="button" className="secondary" disabled={busy} onClick={()=>void check('detect_contradictions')}>Chercher contradictions et nuances</button>
    </div>
    {busy&&<p role="status">Recherche et vérification en cours…</p>}
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {limits.length>0&&<ul className="assist-note" aria-label="Limites de la recherche">{limits.map(item=><li key={item}>{item}</li>)}</ul>}
    {items&&!items.length&&<p className="assist-note">Aucune annotation pour l’instant.</p>}
    {active.map(annotation=><AnnotationCard key={annotation.id} annotation={annotation} onOpenPassage={onOpenPassage} preparedVersion={preparedVersion}>
      <div className="notion-tutor-actions" role="group" aria-label={'Statut : '+annotation.title}>
        {annotation.status!=='validated'&&annotation.status!=='transformed'&&<button type="button" className="primary" disabled={busy} onClick={()=>void setStatus(annotation,'validated')}>Valider</button>}
        {annotation.status!=='transformed'&&<button type="button" className="secondary" disabled={busy} onClick={()=>void setStatus(annotation,'ignored')}>Ignorer</button>}
        <button type="button" className="secondary" disabled={busy} onClick={()=>void setStatus(annotation,'archived')}>Archiver</button>
        {capability.questions&&!annotation.question&&<button type="button" className="secondary" disabled={busy} onClick={()=>void toQuestion(annotation)}>Transformer en question de révision</button>}
        {annotation.question&&noteBase&&<button type="button" className="secondary" disabled={busy} onClick={()=>void addToNote(annotation)}>Ajouter la question à ma note</button>}
      </div>
    </AnnotationCard>)}
    {closed.length>0&&<details><summary>Annotations ignorées ou archivées ({closed.length})</summary>
      {closed.map(annotation=><AnnotationCard key={annotation.id} annotation={annotation} onOpenPassage={onOpenPassage} preparedVersion={preparedVersion}>
        <button type="button" className="secondary" disabled={busy} onClick={()=>void setStatus(annotation,'proposed')}>Remettre en proposition</button>
      </AnnotationCard>)}
    </details>}
  </section>;
}

/** E9-US06: the course's annotations for its notions, loaded once per section view; failures stay silent. */
export function useCourseAnnotations(domainId:string,courseId:string){
  const [items,setItems]=useState<CriticalAnnotation[]>([]);
  useEffect(()=>{
    const c=new AbortController();
    void domainRequest<{annotations:CriticalAnnotation[]}>('/api/critical-annotations?'+new URLSearchParams({domainId,courseId}),c.signal)
      .then(value=>{if(!c.signal.aborted)setItems(value.annotations.filter(item=>item.status==='proposed'||item.status==='validated'||item.status==='transformed'));})
      .catch(()=>{});
    return ()=>c.abort();
  },[domainId,courseId]);
  return items;
}

/** E9-US06: annotations shown next to the notion they concern, in the course reader. */
export function ReaderAnnotations({annotations}:{annotations:CriticalAnnotation[]}){
  if(!annotations.length)return null;
  return <aside className="reader-annotations" aria-label="Annotations critiques de la notion">
    {annotations.map(annotation=><details key={annotation.id} className="critical-annotation" data-type={annotation.type}>
      <summary><span className={'badge critical-badge critical-'+annotation.type}>{annotationTypeLabel[annotation.type]}</span>{' '}
        {annotation.title}{annotation.status==='proposed'?' (à valider)':''}</summary>
      <blockquote>{annotation.passage}</blockquote>
      <p>{annotation.explanation}</p>
      {annotation.alternative&&<p><strong>Approche actuelle :</strong> {annotation.alternative}</p>}
      <ul>{annotation.sources.slice(0,3).map(source=><ResearchSource key={source.url} source={source}/>)}</ul>
    </details>)}
  </aside>;
}
