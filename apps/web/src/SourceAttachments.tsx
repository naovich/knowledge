import {Reveal} from './ui/Workshop';
import {useEffect,useId,useMemo,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {listSources,sourceDisplayName,sourceOriginal,type Source} from './api';
import {SourceAttachmentForm,type AttachmentRole,type AttachmentTarget} from './SourceAttachmentForm';
import {
  attachmentError,attachmentKindLabels,attachmentRoleLabels,attachmentsChangedEvent,AttachmentApiError,createSourceAttachment,
  listSourceAttachments,listTargetAttachments,targetQuery,validReferencePage,type AttachmentTargetRef,type SourceAttachment,
} from './source-attachments-api';
import {listDomains,type Domain} from './domains/domain-model';
import {listCourses,type Course} from './domains/course-model';
import {orderedChildren,readStructureSnapshot,type StructureNode} from './domains/structure-model';
import {getNotion,listNotions,type Notion} from './domains/notion-model';
import {passageLabel} from './ui/wording';
import './source-attachments.css';

type Load<T>={state:'idle'}|{state:'loading'}|{state:'ready';value:T}|{state:'error';message:string};
const blockPattern=/^b[0-9]{4,30}$/u;
const maxExcerpt=90;
const dateFormat=new Intl.DateTimeFormat('fr-FR',{year:'numeric',month:'short',day:'numeric'});
const sourceName=sourceDisplayName;
const aborted=(signal:AbortSignal)=>signal.aborted;
const publishChange=()=>window.dispatchEvent(new Event(attachmentsChangedEvent));
const pathJoin=(parts:Array<string|undefined>)=>parts.filter(Boolean).join(' › ');

function formatDate(raw:string){
  const date=new Date(raw);
  return Number.isNaN(date.getTime())?'Date non disponible':dateFormat.format(date);
}
function useAttachmentRefresh(){
  const [tick,setTick]=useState(0);
  useEffect(()=>{
    const update=()=>setTick(n=>n+1);
    window.addEventListener(attachmentsChangedEvent,update);
    return ()=>window.removeEventListener(attachmentsChangedEvent,update);
  },[]);
  return [tick,()=>setTick(n=>n+1)] as const;
}

/** Runs scoped reads with a small concurrency cap so a large course never floods the API. */
async function boundedMap<T,R>(items:readonly T[],limit:number,run:(item:T)=>Promise<R>):Promise<R[]>{
  const out:R[]=new Array(items.length);let next=0;
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
    while(next<items.length){const index=next++;out[index]=await run(items[index]!);}
  }));
  return out;
}

/** Builds every attachable element of one course, in reading order, from the existing scoped reads. */
async function loadCourseTargets(domain:Domain,course:Course,signal:AbortSignal):Promise<AttachmentTarget[]>{
  const {nodes}=await readStructureSnapshot(domain.id,course.id,signal);
  const sections=nodes.filter(node=>node.kind==='section');
  const notions=new Map<string,Notion[]>();
  await boundedMap(sections,4,async section=>{notions.set(section.id,await listNotions({domainId:domain.id,courseId:course.id,sectionId:section.id},signal));});
  const targets:AttachmentTarget[]=[{kind:'course',id:course.id,domainId:domain.id,label:course.name,pathName:domain.name}];
  function walk(parentId:string,ancestors:string[]){
    for(const node of orderedChildren(nodes,parentId)){
      const path=pathJoin([course.name,...ancestors]);
      targets.push({kind:node.kind,id:node.id,domainId:domain.id,courseId:course.id,label:node.name,pathName:path});
      if(node.kind==='section'){
        for(const notion of notions.get(node.id)??[])targets.push({
          kind:'notion',id:notion.id,domainId:domain.id,courseId:course.id,sectionId:node.id,label:notion.name,pathName:pathJoin([path,node.name]),
        });
      }else walk(node.id,[...ancestors,node.name]);
    }
  }
  walk(course.id,[]);
  return targets;
}

type TargetName={label:string;path:string};
const targetKey=(target:AttachmentTargetRef)=>targetQuery(target);
/** Resolves readable names for persisted targets; unresolved targets keep a neutral fallback label. */
async function resolveTargetNames(items:SourceAttachment[],signal:AbortSignal){
  const names=new Map<string,TargetName>();
  if(!items.length)return names;
  const domains=new Map((await listDomains(signal)).map(domain=>[domain.id,domain] as const));
  const courseLists=new Map<string,Course[]>(),structures=new Map<string,StructureNode[]>();
  const domainIds=[...new Set(items.map(item=>item.target.domainId))].filter(id=>domains.has(id));
  await boundedMap(domainIds,4,async id=>{try{courseLists.set(id,await listCourses(id,signal));}catch(error){if(aborted(signal))throw error;}});
  const courseOf=(domainId:string,courseId:string)=>courseLists.get(domainId)?.find(course=>course.id===courseId);
  const structured=[...new Map(items.filter(item=>item.target.kind!=='course').map(item=>{
    const t=item.target as Exclude<AttachmentTargetRef,{kind:'course'}>;return [t.domainId+'/'+t.courseId,t] as const;
  })).values()];
  await boundedMap(structured,4,async t=>{
    try{structures.set(t.domainId+'/'+t.courseId,(await readStructureSnapshot(t.domainId,t.courseId,signal)).nodes);}catch(error){if(aborted(signal))throw error;}
  });
  const notionTargets=[...new Map(items.filter(item=>item.target.kind==='notion').map(item=>[targetKey(item.target),item.target] as const)).values()];
  const notionNames=new Map<string,string>();
  await boundedMap(notionTargets,4,async t=>{
    if(t.kind!=='notion')return;
    try{notionNames.set(t.id,(await getNotion({domainId:t.domainId,courseId:t.courseId,sectionId:t.sectionId},t.id,signal)).name);}
    catch(error){if(aborted(signal))throw error;}
  });
  function ancestry(nodes:StructureNode[],id:string){
    const chain:string[]=[];let current=nodes.find(node=>node.id===id);
    for(let guard=0;current&&guard<8;guard++){chain.unshift(current.name);current=nodes.find(node=>node.id===current!.parentId);}
    return chain;
  }
  for(const {target} of items){
    const domain=domains.get(target.domainId);
    if(target.kind==='course'){
      const course=courseOf(target.domainId,target.id);
      if(course)names.set(targetKey(target),{label:course.name,path:domain?.name??''});
      continue;
    }
    const course=courseOf(target.domainId,target.courseId),nodes=structures.get(target.domainId+'/'+target.courseId)??[];
    if(target.kind==='notion'){
      const name=notionNames.get(target.id);
      if(name)names.set(targetKey(target),{label:name,path:pathJoin([domain?.name,course?.name,...ancestry(nodes,target.sectionId)])});
      continue;
    }
    const chain=ancestry(nodes,target.id);
    if(chain.length)names.set(targetKey(target),{label:chain[chain.length-1]!,path:pathJoin([domain?.name,course?.name,...chain.slice(0,-1)])});
  }
  return names;
}

function References({attachment}:{attachment:SourceAttachment}){
  const {sourceId,references}=attachment;
  return <>
    <a className="reference" href={sourceOriginal(sourceId)} target="_blank" rel="noopener noreferrer">Consulter la source originale<span className="sr-only"> (nouvel onglet)</span></a>
    {references.length===0?<span className="assist-note">Toute la source</span>
      :<ul className="attachment-references" aria-label="Passages référencés">{references.map(ref=><li key={ref.blockId}>
        {validReferencePage(ref.page)
          ?<a className="reference" href={sourceOriginal(sourceId,ref.page)} target="_blank" rel="noopener noreferrer">Page {ref.page} · {passageLabel(ref.blockId,undefined,false)}<span className="sr-only"> (nouvel onglet)</span></a>
          :<span>{passageLabel(ref.blockId)}</span>}
      </li>)}</ul>}
  </>;
}

function TargetLink({target,children}:{target:AttachmentTargetRef;children:string}){
  if(target.kind==='notion')return <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
    params={{domainId:target.domainId,courseId:target.courseId,sectionId:target.sectionId,notionId:target.id}}>{children}</Link>;
  const courseId=target.kind==='course'?target.id:target.courseId;
  return <Link to="/domains" search={{domainId:target.domainId,courseId}}>{children}</Link>;
}

/** Source detail: persisted attachments of the source, then the Domaine → Cours → Élément cible picker. */
export function SourceAttachmentsPanel({source}:{source:Source}){
  const headingId=useId(),domainSelect=useId(),courseSelect=useId();
  const [tick,refresh]=useAttachmentRefresh();
  const [list,setList]=useState<Load<{items:SourceAttachment[];names:Map<string,TargetName>}>>({state:'loading'});
  const [domains,setDomains]=useState<Load<Domain[]>>({state:'loading'}),[domainsReload,setDomainsReload]=useState(0);
  const [courses,setCourses]=useState<Load<Course[]>>({state:'idle'}),[coursesReload,setCoursesReload]=useState(0);
  const [targets,setTargets]=useState<Load<{courseId:string;items:AttachmentTarget[]}>>({state:'idle'}),[targetsReload,setTargetsReload]=useState(0);
  const [domainId,setDomainId]=useState(''),[courseId,setCourseId]=useState('');
  const [busy,setBusy]=useState(false),[failure,setFailure]=useState(''),[notice,setNotice]=useState(''),[formKey,setFormKey]=useState(0);
  const posting=useRef<AbortController|null>(null);
  useEffect(()=>()=>posting.current?.abort(),[]);

  useEffect(()=>{
    const c=new AbortController();
    setList(current=>current.state==='ready'?current:{state:'loading'});
    void (async()=>{
      const {items}=await listSourceAttachments(source.id,c.signal);
      let names=new Map<string,TargetName>();
      try{names=await resolveTargetNames(items,c.signal);}catch(error){if(c.signal.aborted)throw error;}
      if(!c.signal.aborted)setList({state:'ready',value:{items,names}});
    })().catch(error=>{if(!c.signal.aborted)setList({state:'error',message:attachmentError(error)});});
    return ()=>c.abort();
  },[source.id,tick]);

  useEffect(()=>{
    const c=new AbortController();
    setDomains({state:'loading'});
    listDomains(c.signal).then(value=>{if(!c.signal.aborted)setDomains({state:'ready',value});})
      .catch(error=>{if(!c.signal.aborted)setDomains({state:'error',message:attachmentError(error)});});
    return ()=>c.abort();
  },[domainsReload]);
  const domain=domains.state==='ready'?domains.value.find(d=>d.id===domainId):undefined;
  useEffect(()=>{
    if(!domainId){setCourses({state:'idle'});return;}
    const c=new AbortController();
    setCourses({state:'loading'});
    listCourses(domainId,c.signal).then(value=>{if(!c.signal.aborted)setCourses({state:'ready',value});})
      .catch(error=>{if(!c.signal.aborted)setCourses({state:'error',message:attachmentError(error)});});
    return ()=>c.abort();
  },[domainId,coursesReload]);
  const course=courses.state==='ready'?courses.value.find(c=>c.id===courseId):undefined;
  useEffect(()=>{
    if(!domain||!course){setTargets({state:'idle'});return;}
    const c=new AbortController();
    // A reload of the same course keeps the current choices visible (so a vanished selection is reported by the form).
    setTargets(current=>current.state==='ready'&&current.value.courseId===course.id?current:{state:'loading'});
    loadCourseTargets(domain,course,c.signal).then(items=>{if(!c.signal.aborted)setTargets({state:'ready',value:{courseId:course.id,items}});})
      .catch(error=>{if(!c.signal.aborted)setTargets({state:'error',message:attachmentError(error)});});
    return ()=>c.abort();
  },[domain,course,targetsReload]);

  const passages=useMemo(()=>(source.prepared?.blocks??[]).filter(block=>blockPattern.test(block.blockId)).map(block=>{
    const text=block.text?.trim().replace(/\s+/g,' ')??'';
    const start=block.sourceRef?.startSec;
    const page=validReferencePage(block.sourceRef?.page)?'page '+block.sourceRef!.page
      :typeof start==='number'&&Number.isFinite(start)&&start>=0?'à '+Math.floor(start/60)+':'+String(Math.floor(start)%60).padStart(2,'0'):'';
    return {blockId:block.blockId,label:[block.blockId,page,text.length>maxExcerpt?text.slice(0,maxExcerpt)+'…':text].filter(Boolean).join(' · ')};
  }),[source.prepared]);

  function chooseDomain(value:string){setDomainId(value);setCourseId('');setFailure('');setNotice('');}
  function chooseCourse(value:string){setCourseId(value);setFailure('');setNotice('');}

  async function attach({target,role,blockIds}:{target:AttachmentTarget;role:AttachmentRole;blockIds:string[]}){
    if(posting.current)return;
    const c=new AbortController();posting.current=c;
    setBusy(true);setFailure('');setNotice('');
    try{
      const created=await createSourceAttachment({sourceId:source.id,target,role,blockIds},c.signal);
      if(c.signal.aborted)return;
      setList(current=>current.state!=='ready'?current:{state:'ready',value:{
        items:[created,...current.value.items.filter(item=>item.id!==created.id)],
        names:new Map(current.value.names).set(targetKey(created.target),{label:target.label,path:target.pathName}),
      }});
      setNotice('Rattachement créé : '+attachmentKindLabels[target.kind].toLowerCase()+' « '+target.label+' », rôle '+attachmentRoleLabels[role].toLowerCase()+'.');
      setFormKey(n=>n+1);
      publishChange();
    }catch(error){
      if(c.signal.aborted)return;
      setFailure(attachmentError(error));
      if(error instanceof AttachmentApiError){
        if(error.code==='DUPLICATE_ATTACHMENT')refresh();
        if(error.targetMissing)setTargetsReload(n=>n+1);
      }
    }finally{
      if(posting.current===c){posting.current=null;if(!c.signal.aborted)setBusy(false);}
    }
  }

  return <section className="source-attachments" aria-labelledby={headingId} aria-busy={busy||list.state==='loading'}>
    <h3 id={headingId}>Rattachements aux éléments de connaissance</h3>
    {list.state==='loading'&&<p role="status" className="assist-note">Chargement des rattachements…</p>}
    {list.state==='error'&&<div className="notice notice-error" role="alert"><p>{list.message}</p>
      <button type="button" className="secondary" onClick={refresh}>Réessayer</button></div>}
    {list.state==='ready'&&(list.value.items.length===0?<p className="assist-note">Cette source n’est rattachée à aucun élément pour le moment.</p>
      :<ul className="attachment-list" aria-label="Éléments rattachés à cette source">{list.value.items.map(item=>{
        const name=list.value.names.get(targetKey(item.target));
        return <li key={item.id}>
          <p><strong>{attachmentKindLabels[item.target.kind]} · </strong>
            {name?<TargetLink target={item.target}>{name.label}</TargetLink>:<span>Élément introuvable ou non chargé</span>}
            {name?.path&&<small> ({name.path})</small>}</p>
          <p className="assist-note">Rôle : {attachmentRoleLabels[item.role]??item.role} · rattachée le <time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time></p>
          <References attachment={item}/>
        </li>;
      })}</ul>)}

    <div className="attachment-picker" role="group" aria-label="Choisir où rattacher la source">
      {domains.state==='loading'&&<p role="status" className="assist-note">Chargement des domaines…</p>}
      {domains.state==='error'&&<div className="notice notice-error" role="alert"><p>{domains.message}</p>
        <button type="button" className="secondary" onClick={()=>setDomainsReload(n=>n+1)}>Recharger les domaines</button></div>}
      {domains.state==='ready'&&(domains.value.length===0
        ?<p className="domains-error" role="status">Aucun domaine n’existe : aucun rattachement ne peut être créé.</p>
        :<div className="field"><label htmlFor={domainSelect}>Domaine</label>
          <select id={domainSelect} value={domain?domainId:''} disabled={busy} onChange={e=>chooseDomain(e.currentTarget.value)}>
            <option value="">Choisir un domaine…</option>
            {domains.value.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
          </select></div>)}
      {domain&&<>
        {courses.state==='loading'&&<p role="status" className="assist-note">Chargement des cours…</p>}
        {courses.state==='error'&&<div className="notice notice-error" role="alert"><p>{courses.message}</p>
          <button type="button" className="secondary" onClick={()=>setCoursesReload(n=>n+1)}>Recharger les cours</button></div>}
        {courses.state==='ready'&&(courses.value.length===0
          ?<p className="domains-error" role="status">Aucun cours dans ce domaine : aucun rattachement ne peut y être créé.</p>
          :<div className="field"><label htmlFor={courseSelect}>Cours</label>
            <select id={courseSelect} value={course?courseId:''} disabled={busy} onChange={e=>chooseCourse(e.currentTarget.value)}>
              <option value="">Choisir un cours…</option>
              {courses.value.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>)}
      </>}
      {course&&<>
        {targets.state==='loading'&&<p role="status" className="assist-note">Chargement des éléments du cours…</p>}
        {targets.state==='error'&&<div className="notice notice-error" role="alert"><p>{targets.message}</p>
          <button type="button" className="secondary" onClick={()=>setTargetsReload(n=>n+1)}>Recharger les éléments</button></div>}
        {targets.state==='ready'&&targets.value.courseId===courseId&&<SourceAttachmentForm key={courseId+':'+formKey} headingLevel={4} targets={targets.value.items}
          passages={passages} busy={busy} onAttach={command=>void attach(command)}/>}
      </>}
    </div>
    {failure&&<p className="domains-error" role="alert">{failure}</p>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}

/** Target panel: sources attached to one course, module, chapter, section or notion. */
export function TargetSourceAttachments({target,label,defaultOpen=false,inline=false}:{target:AttachmentTargetRef;label:string;defaultOpen?:boolean;inline?:boolean}){
  const [open,setOpen]=useState(defaultOpen||inline);
  const [tick,refresh]=useAttachmentRefresh();
  const [rows,setRows]=useState<Load<{items:SourceAttachment[];sources:Map<string,Source>}>>({state:'idle'});
  const key=targetQuery(target);
  useEffect(()=>{
    if(!open)return;
    const c=new AbortController();
    setRows(current=>current.state==='ready'?current:{state:'loading'});
    // The URL key is structural; label edits do not trigger a refetch.
    const current=target;
    void (async()=>{
      const {items}=await listTargetAttachments(current,c.signal);
      let sources=new Map<string,Source>();
      if(items.length){
        try{sources=new Map((await listSources('',c.signal)).sources.map(source=>[source.id,source] as const));}
        catch(error){if(c.signal.aborted)throw error;}
      }
      if(!c.signal.aborted)setRows({state:'ready',value:{items,sources}});
    })().catch(error=>{if(!c.signal.aborted)setRows({state:'error',message:attachmentError(error)});});
    return ()=>c.abort();
  },[open,key,tick]);
  const count=rows.state==='ready'?rows.value.items.length:null;
  const portal=target.kind==='course'?{domainId:target.domainId,courseId:target.id}:{domainId:target.domainId,courseId:target.courseId};
  return <Reveal inline={inline} className="target-source-attachments" open={open} onOpen={setOpen}
    summary={'Documents rattachés : '+label+(count===null?'':' ('+count+')')}>
    {open&&<>
      {rows.state==='loading'&&<p role="status">Chargement des sources rattachées…</p>}
      {rows.state==='error'&&<><p role="alert" className="domains-error">{rows.message}</p>
        <button type="button" onClick={refresh}>Réessayer</button></>}
      {rows.state==='ready'&&(rows.value.items.length===0
        ?<p>Aucune source rattachée. Ouvre une source importée pour la rattacher ici.</p>
        :<ul className="attachment-list" aria-label={'Documents rattachés à '+label}>{rows.value.items.map(item=>{
          const source=rows.value.sources.get(item.sourceId);
          return <li key={item.id}>
            <p>{source?<Link to="/sources/$sourceId" params={{sourceId:item.sourceId}} search={portal}><strong>{sourceName(source)}</strong></Link>
              :<strong>Source indisponible</strong>}
              {' · '}{attachmentRoleLabels[item.role]??item.role}</p>
            <References attachment={item}/>
          </li>;
        })}</ul>)}
    </>}
  </Reveal>;
}
