import {TargetAttachmentsPanel} from '../source-attachments/Panels';
import {useEffect,useMemo,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {NotionEditor} from './NotionEditor';
import {ContentTags} from './TagPanels';
import {getNotion,type Notion} from './notion-model';
import type {NotionIdentity} from './notion-links-model';
import './domains.css';

export function LinkedNotionPage({identity}:{identity:NotionIdentity}){
  const {domainId,courseId,sectionId,notionId}=identity;
  const scope=useMemo(()=>({domainId,courseId,sectionId}),[domainId,courseId,sectionId]);
  const [notion,setNotion]=useState<Notion|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  const title=useRef<HTMLHeadingElement>(null);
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
    <Link to="/domains">Retour aux domaines</Link>
    <h1 id="linked-notion-title" ref={title} tabIndex={-1}>{notion?.name??'Notion liée'}</h1>
    {error?<><p role="alert" className="domains-error">{error}</p><button type="button" onClick={()=>setRevision(value=>value+1)}>Réessayer</button></>
      :notion?<><div className="domains-actions">
        <Link to="/domains/$domainId/courses/$courseId/read" params={{domainId,courseId}} search={{section:sectionId,notion:notionId}}>Lire cette notion</Link>
        <Link to="/domains/$domainId/courses/$courseId/read" params={{domainId,courseId}} search={{section:sectionId,notion:notionId,focus:true}}>Se concentrer sur cette notion</Link>
        <Link to="/study-reviews" search={identity}>Planifier la révision de cette notion</Link>
      </div><ContentTags target={{kind:'notion',id:notionId,domainId,courseId,sectionId,label:notion.name}}/>
        <TargetAttachmentsPanel target={{kind:'notion',domainId,courseId,sectionId,id:notionId}}/>
        <NotionEditor notion={notion} scope={scope} onUpdated={setNotion}/></>
      :<p role="status">Chargement de la notion…</p>}
  </section>;
}
