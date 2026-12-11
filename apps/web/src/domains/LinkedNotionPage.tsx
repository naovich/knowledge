import {Breadcrumb,useCoursePath} from '../ui/Breadcrumb';
import {LearningNotePanel} from './LearningNotePanel';
import {NotionTutor} from './NotionTutor';
import {NotionEnrichment} from './NotionEnrichment';
import {CriticalAnnotations} from './CriticalAnnotations';
import {Enrichments} from './Enrichments';
import {useEffect,useMemo,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {NotionEditor} from './NotionEditor';
import {LearningEvidence} from './LearningEvidence';
import {ContentTags} from './TagPanels';
import {TargetSourceAttachments} from '../SourceAttachments';
import {getNotion,type Notion} from './notion-model';
import type {NotionIdentity} from './notion-links-model';
import {passageLabel} from '../ui/wording';
import './domains.css';

export function LinkedNotionPage({identity,fromMindMap=false}:{identity:NotionIdentity;fromMindMap?:boolean}){
  const {domainId,courseId,sectionId,notionId}=identity;
  const scope=useMemo(()=>({domainId,courseId,sectionId}),[domainId,courseId,sectionId]);
  const [notion,setNotion]=useState<Notion|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0),[noteVersion,setNoteVersion]=useState(0),[editorVersion,setEditorVersion]=useState(0);
  const title=useRef<HTMLHeadingElement>(null);
  const path=useCoursePath(domainId,courseId,sectionId);
  useEffect(()=>{
    const controller=new AbortController();
    setError('');setNotion(null);
    void getNotion(scope,notionId,controller.signal).then(result=>{
      if(!controller.signal.aborted)setNotion(result);
    }).catch(cause=>{
      if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:'Impossible d’ouvrir cette notion.');
    });
    return ()=>controller.abort();
  },[scope,notionId,revision]);
  const loaded=Boolean(notion);
  useEffect(()=>{if(loaded)title.current?.focus();},[loaded]);
  return <section className="domains-page panel linked-notion" aria-labelledby="linked-notion-title">
    <Breadcrumb items={[{label:'Bibliothèque'},{label:path?.domain??'Domaine',domainId},{label:path?.course??'Cours',domainId,courseId},
      ...(path?.chapter?[{label:path.chapter.name}]:[]),...(path?.section?[{label:path.section.name,domainId,courseId,sectionId}]:[]),{label:notion?.name??'Notion'}]}/>
    <Link to="/domains" search={{domainId:undefined,courseId:undefined}}>Retour aux domaines</Link>
    {fromMindMap&&<Link to="/domains/$domainId/courses/$courseId" params={{domainId,courseId}} search={{sectionId,mode:'mind-map'}}>Retour à la carte mentale</Link>}
    <h1 id="linked-notion-title" ref={title} tabIndex={-1}>{notion?.name??'Notion liée'}</h1>
    {error?<><p role="alert" className="domains-error">{error}</p><button type="button" onClick={()=>setRevision(value=>value+1)}>Réessayer</button></>
      :notion?<><Link className="secondary" to="/revision" search={{courseId,notionId}}>Réviser cette notion</Link>
        <ContentTags target={{kind:'notion',id:notionId,domainId,courseId,sectionId,label:notion.name}}/>
        <TargetSourceAttachments target={{kind:'notion',id:notionId,domainId,courseId,sectionId}} label={notion.name} defaultOpen/>
        {notion.detectionOrigin&&<section aria-label="Origine de la notion">
          <p>Détectée {notion.detectionOrigin.mode==='mock'?'en mode démonstration':'par l’IA'}{notion.detectionOrigin.partId?' sur un chapitre du livre':''} · ajout confirmé.</p>
          <ul aria-label="Passages d’origine">{notion.detectionOrigin.blockIds.map(block=><li key={block}>
            <Link to="/sources/$sourceId" params={{sourceId:notion.detectionOrigin!.sourceId}}
              search={{domainId,courseId,block,version:notion.detectionOrigin!.preparedVersion}}>{passageLabel(block)}</Link>
          </li>)}</ul>
        </section>}
        <LearningEvidence identity={identity} canMark/>
        <NotionEnrichment identity={identity} notion={notion} onUpdated={updated=>{setNotion(updated);setEditorVersion(value=>value+1);}} onNoteChanged={()=>setNoteVersion(value=>value+1)}/>
        <CriticalAnnotations key={notionId} target={{kind:'notion',domainId,courseId,sectionId,notionId}} label={notion.title||notion.name}
          noteBase={'/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+'/sections/'+encodeURIComponent(sectionId)+'/notions/'+encodeURIComponent(notionId)}/>
        <Enrichments key={'enrich-'+notionId} target={{kind:'notion',domainId,courseId,sectionId,notionId}} label={notion.title||notion.name}
          onNotionChanged={()=>{setRevision(value=>value+1);setEditorVersion(value=>value+1);}}/>
        <NotionTutor identity={identity} notionName={notion.title||notion.name} onNoteChanged={()=>setNoteVersion(value=>value+1)}/>
        <LearningNotePanel key={noteVersion} scope={identity} title={notion.name} label="Note personnelle de la notion"/>
        <NotionEditor key={editorVersion} notion={notion} scope={scope} onUpdated={setNotion}/></>
      :<p role="status">Chargement de la notion…</p>}
  </section>;
}
