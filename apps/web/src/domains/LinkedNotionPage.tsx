import {Breadcrumb,useCoursePath} from '../ui/Breadcrumb';
import {LearningNotePanel} from './LearningNotePanel';
import {NotionEnrichment} from './NotionEnrichment';
import {CriticalAnnotations} from './CriticalAnnotations';
import {Enrichments} from './Enrichments';
import {useCallback,useEffect,useId,useMemo,useRef,useState} from 'react';
import {Link,useNavigate} from '@tanstack/react-router';
import {ArrowLeft,ArrowRight,Dumbbell,Link2,ListTree,NotebookPen,PenLine,Sparkles,WandSparkles,X} from 'lucide-react';
import {Tabs,type TabItem} from '../ui/Workshop';
import type {ReactNode,RefObject} from 'react';
import {NotionEditor} from './NotionEditor';
import {NotionLinks} from './NotionLinks';
import {LearningEvidence} from './LearningEvidence';
import {ContentTags} from './TagPanels';
import {TargetSourceAttachments} from '../SourceAttachments';
import {getNotion,listNotions,type Notion} from './notion-model';
import type {NotionIdentity} from './notion-links-model';
import {passageLabel} from '../ui/wording';
import {TextBlocks} from './NotionText';
import {AssistantPanel} from './AssistantPanel';
import {useFeatureEnabled} from './feature-flags';
import './domains.css';
import './study.css';

const notionRoute='/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId';
const courseRoute='/domains/$domainId/courses/$courseId';

/** E16-US07: a notion to study. Its content first; the assistant beside it; AI tools, notes, sources and tags on demand. */
export type NotionTab='exercer'|'liens'|'notes'|'generer';
export const notionTabs:readonly NotionTab[]=['exercer','liens','notes','generer'];
const notionTabItems:readonly TabItem<NotionTab>[]=[{id:'exercer',label:'S’exercer',icon:Dumbbell},{id:'liens',label:'Liens',icon:Link2},
  {id:'notes',label:'Notes et sources',icon:NotebookPen},{id:'generer',label:'Générer',icon:WandSparkles}];

/** A side panel (full screen on a phone) that takes focus, closes with Escape and gives focus back. */
function SidePanel({id,open,onClose,eyebrow,title,closeLabel,returnTo,children}:{id:string;open:boolean;onClose:()=>void;eyebrow:string;title:string;closeLabel:string;returnTo:RefObject<HTMLElement|null>;children:ReactNode}){
  const close=useRef<HTMLButtonElement>(null),opener=useRef<HTMLElement|null>(null);
  useEffect(()=>{
    if(!open)return;
    // Focus goes back to the button that opens this panel, even when another panel was open just before.
    opener.current=returnTo.current;
    close.current?.focus();
    document.documentElement.classList.add('assistant-open');
    return ()=>{
      document.documentElement.classList.remove('assistant-open');
      const back=opener.current;
      if(back?.isConnected)back.focus({preventScroll:true});
    };
  },[open,returnTo]);
  return <aside id={id} className="assistant-panel notion-edit-panel" hidden={!open} aria-label={eyebrow+' « '+title+' »'}
    onKeyDown={event=>{if(event.key==='Escape'&&!event.nativeEvent.isComposing&&!event.defaultPrevented){event.preventDefault();onClose();}}}>
    <div className="assistant-panel-head">
      <span><span className="eyebrow">{eyebrow}</span><strong>{title}</strong></span>
      <button ref={close} type="button" className="ghost" onClick={onClose}><X aria-hidden="true"/>{closeLabel}</button>
    </div>
    {children}
  </aside>;
}

export function LinkedNotionPage({identity,fromMindMap=false,tab='exercer'}:{identity:NotionIdentity;fromMindMap?:boolean;tab?:NotionTab}){
  const {domainId,courseId,sectionId,notionId}=identity;
  const scope=useMemo(()=>({domainId,courseId,sectionId}),[domainId,courseId,sectionId]);
  const [notion,setNotion]=useState<Notion|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0),[noteVersion,setNoteVersion]=useState(0),[editorVersion,setEditorVersion]=useState(0);
  const [siblings,setSiblings]=useState<Notion[]>([]),[asking,setAsking]=useState(false),[asked,setAsked]=useState(false);
  const [editing,setEditing]=useState(false),[editorShown,setEditorShown]=useState(false),editorId=useId(),editButton=useRef<HTMLButtonElement>(null);
  // Once opened, the editor stays mounted (hidden) so closing the drawer never drops a pending autosave.
  useEffect(()=>{if(editing)setEditorShown(true);},[editing]);
  useEffect(()=>{setAsking(false);setAsked(false);setEditing(false);setEditorShown(false);},[notionId]);
  const closeEditor=useCallback(()=>setEditing(false),[]);
  // A tab is drawn the first time it is opened, then kept (a note being typed survives a tab change).
  const [seen,setSeen]=useState<ReadonlySet<NotionTab>>(()=>new Set([tab]));
  useEffect(()=>{setSeen(previous=>previous.has(tab)?previous:new Set([...previous,tab]));},[tab]);
  const navigate=useNavigate();
  const chooseTab=(next:NotionTab)=>void navigate({from:notionRoute,to:notionRoute,search:previous=>({...previous,tab:next==='exercer'?undefined:next}),replace:true,resetScroll:false});
  const tutorEnabled=useFeatureEnabled('/api/tutor');
  const title=useRef<HTMLHeadingElement>(null);
  const path=useCoursePath(domainId,courseId,sectionId);
  useEffect(()=>{
    const controller=new AbortController();
    // A refresh of the same notion keeps the page (and open panels) in place; another notion starts afresh.
    setError('');setNotion(current=>current?.id===notionId?current:null);
    void getNotion(scope,notionId,controller.signal).then(result=>{
      if(!controller.signal.aborted)setNotion(result);
    }).catch(cause=>{
      if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:'Impossible d’ouvrir cette notion.');
    });
    return ()=>controller.abort();
  },[scope,notionId,revision]);
  useEffect(()=>{
    const controller=new AbortController();
    void listNotions(scope,controller.signal).then(value=>{if(!controller.signal.aborted)setSiblings(value);}).catch(()=>{/* neighbours stay hidden */});
    return ()=>controller.abort();
  },[scope]);
  const loaded=Boolean(notion);
  useEffect(()=>{if(loaded)title.current?.focus();},[loaded]);
  const closeAssistant=useCallback(()=>setAsking(false),[]);
  const position=siblings.findIndex(item=>item.id===notionId);
  const previous=position>0?siblings[position-1]:undefined,next=position>=0?siblings[position+1]:undefined;
  const target={kind:'notion' as const,domainId,courseId,sectionId,notionId};
  return <section className="domains-page linked-notion study-page" aria-labelledby="linked-notion-title">
    <Breadcrumb items={[{label:'Bibliothèque'},{label:path?.domain??'Domaine',domainId},{label:path?.course??'Cours',domainId,courseId},
      ...(path?.chapter&&path.chapter.name!==path.section?.name?[{label:path.chapter.name}]:[]),...(path?.section?[{label:path.section.name,domainId,courseId,sectionId}]:[]),{label:notion?.name??'Notion'}]}/>
    <nav className="study-nav" aria-label="Se déplacer dans le cours">
      {fromMindMap?<Link to={courseRoute} params={{domainId,courseId}} search={{sectionId,mode:'mind-map'}}><ArrowLeft aria-hidden="true"/>Retour à la carte mentale</Link>
        :<Link to={courseRoute} params={{domainId,courseId}} search={{sectionId}}><ArrowLeft aria-hidden="true"/>Retour à la section</Link>}
      <Link to={courseRoute} params={{domainId,courseId}} search={{}}><ListTree aria-hidden="true"/>Plan du cours</Link>
      <span className="study-nav-steps">
        {previous&&<Link to={notionRoute} params={{domainId,courseId,sectionId,notionId:previous.id}} aria-label={'Notion précédente : '+previous.name}><ArrowLeft aria-hidden="true"/>Précédente</Link>}
        {next&&<Link to={notionRoute} params={{domainId,courseId,sectionId,notionId:next.id}} aria-label={'Notion suivante : '+next.name}>Suivante<ArrowRight aria-hidden="true"/></Link>}
      </span>
    </nav>
    <h1 id="linked-notion-title" ref={title} tabIndex={-1}>{notion?.name??'Notion liée'}</h1>
    {error?<><p role="alert" className="domains-error">{error}</p><button type="button" onClick={()=>setRevision(value=>value+1)}>Réessayer</button></>
      :notion?<>
        <article className="study-content" aria-label={'Contenu de « '+notion.name+' »'}>
          {notion.title&&notion.title!==notion.name&&<p className="eyebrow">{notion.title}</p>}
          {![notion.definition,notion.explanation,notion.example,notion.caution].some(text=>text.trim())&&!notion.blocks.length
            ?<p>Le contenu de cette notion est encore vide. Ouvre « Modifier la notion » pour l’écrire, ou demande à l’IA de le compléter.</p>
            :<TextBlocks notion={notion} heading="h2"/>}
        </article>
        <div className="study-actions">
          <Link className="primary" to="/revision" search={{courseId,notionId}}>Réviser cette notion</Link>
          {tutorEnabled&&<button type="button" className="secondary" aria-expanded={asking} onClick={()=>{setEditing(false);setAsked(true);setAsking(value=>!value);}}>
            <Sparkles aria-hidden="true"/>Demander à l’assistant</button>}
          <button ref={editButton} type="button" className="secondary" aria-expanded={editing} aria-controls={editorId} onClick={()=>{setAsking(false);setEditing(value=>!value);}}>
            <PenLine aria-hidden="true"/>Modifier la notion</button>
        </div>
        {next&&<p className="study-next">Ensuite : <Link to={notionRoute} params={{domainId,courseId,sectionId,notionId:next.id}}>{next.name}</Link></p>}
        {/* E16-US16: everything else in four tabs, shown plainly (no bar to unfold). */}
        <Tabs label="Autour de la notion" items={notionTabItems} value={tab} onChange={chooseTab}>
          <div hidden={tab!=='exercer'} className="notion-pane">
            {seen.has('exercer')&&<>
              <NotionEnrichment practice identity={identity} notion={notion} onUpdated={setNotion}/>
              <LearningEvidence identity={identity} canMark inline/>
            </>}
          </div>
          <div hidden={tab!=='liens'} className="notion-pane">
            <NotionLinks scope={scope} notionId={notion.id} notionName={notion.name} sources={notion.sources} active={seen.has('liens')} cards/>
          </div>
          <div hidden={tab!=='notes'} className="notion-pane">
            {seen.has('notes')&&<>
              <LearningNotePanel key={noteVersion} scope={identity} title={notion.name} label="Note personnelle de la notion" inline/>
              <TargetSourceAttachments target={{kind:'notion',id:notionId,domainId,courseId,sectionId}} label={notion.name} inline/>
              {notion.detectionOrigin&&<section className="ws-inline" aria-label="Origine de la notion">
                <h2 className="ws-inline-title">Origine de la notion</h2>
                <p>Détectée {notion.detectionOrigin.mode==='mock'?'en mode démonstration':'par l’IA'}{notion.detectionOrigin.partId?' sur un chapitre du livre':''} · ajout confirmé.</p>
                <ul aria-label="Passages d’origine">{notion.detectionOrigin.blockIds.map(block=><li key={block}>
                  <Link to="/sources/$sourceId" params={{sourceId:notion.detectionOrigin!.sourceId}}
                    search={{domainId,courseId,block,version:notion.detectionOrigin!.preparedVersion}}>{passageLabel(block)}</Link>
                </li>)}</ul>
              </section>}
              <ContentTags target={{kind:'notion',id:notionId,domainId,courseId,sectionId,label:notion.name}} inline/>
            </>}
          </div>
          <div hidden={tab!=='generer'} className="notion-pane">
            {seen.has('generer')&&<>
              <NotionEnrichment identity={identity} notion={notion} onUpdated={updated=>{setNotion(updated);setEditorVersion(value=>value+1);}} onNoteChanged={()=>setNoteVersion(value=>value+1)}/>
              <CriticalAnnotations key={notionId} target={target} label={notion.title||notion.name}
                noteBase={'/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+'/sections/'+encodeURIComponent(sectionId)+'/notions/'+encodeURIComponent(notionId)}/>
              <Enrichments key={'enrich-'+notionId} target={target} label={notion.title||notion.name}
                onNotionChanged={()=>{setRevision(value=>value+1);setEditorVersion(value=>value+1);}}/>
            </>}
          </div>
        </Tabs>
        {/* Editing opens beside the text on a computer, full screen on a phone. */}
        <SidePanel id={editorId} open={editing} onClose={closeEditor} eyebrow="Modifier" title={notion.name} closeLabel="Fermer l’édition" returnTo={editButton}>
          {(editing||editorShown)&&<NotionEditor key={editorVersion} notion={notion} scope={scope} onUpdated={setNotion} links={false}/>}
        </SidePanel>
        {asked&&<AssistantPanel identity={identity} notionName={notion.title||notion.name} open={asking} onClose={closeAssistant}
          onNoteChanged={()=>setNoteVersion(value=>value+1)}/>}</>
      :<p role="status">Chargement de la notion…</p>}
  </section>;
}
