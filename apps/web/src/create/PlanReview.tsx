import {useNavigate} from '@tanstack/react-router';
import {ArrowDown,ArrowUp,BookOpenText,FileText,Sparkles} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {useFeatureEnabled} from '../domains/feature-flags';
import {askFirstChapter} from '../library/course-writing';
import {DomainApiError,domainRequest} from '../domains/domain-model';
import {
  adoptS3ModelNotion,applyS3MockCoursePlan,applyS3ModelStructure,S3CoursePlanApiError,
} from '../domains/s3-course-plan-api';
import {readStructureSnapshot,type StructureNode,type StructureSnapshot} from '../domains/structure-model';
import {plural} from '../ui/data';
import {
  clearCreationJob,move,nameProblem,notionsToAdd,reviewCounts,selectionOf,
  type CreationJob,type ReviewChapter,type ReviewModule,
} from './creation-model';

const pagesLabel=(pages:number[])=>pages.length?(pages.length>1?' · pages ':' · page ')+pages.slice(0,4).join(', ')+(pages.length>4?'…':''):'';
function Origin({chapter}:{chapter:ReviewChapter}){
  return chapter.origin==='source'
    ?<span className="origin origin-source"><FileText aria-hidden="true"/>Du document{chapter.sources.length?' « '+chapter.sources[0]+' »':''}{pagesLabel(chapter.pages)}</span>
    :<span className="origin origin-ai"><Sparkles aria-hidden="true"/>Proposé par l’IA, sans source</span>;
}
/** Nodes this creation added: absent before « Créer le cours », and from one of the reviewed plan modules. */
const planNodes=(nodes:readonly StructureNode[],review:readonly ReviewModule[],before:readonly string[])=>{
  const ids=new Set(review.map(module=>module.moduleId)),old=new Set(before);
  return nodes.filter(node=>!old.has(node.id)&&node.origin?.kind==='s3-learning-plan'&&ids.has(node.origin.planModuleId));
};
const expiredCodes=new Set(['S3_PROPOSAL_EXPIRED','S3_PROPOSAL_NOT_FOUND','S3_PROPOSAL_STALE','S3_PROPOSAL_REVISION_MISMATCH','STALE_COURSE_REVISION','STALE_STRUCTURE_REVISION']);

/** E16-US04: the whole proposed course on one screen, everything selected; one button creates it. */
export function PlanReview({job,onChange,onRestart,onRegenerate}:{job:CreationJob;onChange:(job:CreationJob)=>CreationJob;onRestart:()=>void;onRegenerate:()=>void}){
  const navigate=useNavigate();
  const review=job.review??[],writing=useFeatureEnabled('/api/chapter-writing');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[existing,setExisting]=useState(0);
  const [expired,setExpired]=useState(()=>Boolean(job.plan?.expiresAt&&Date.parse(job.plan.expiresAt)<=Date.now()&&!job.applied));
  const request=useRef<AbortController|null>(null);
  useEffect(()=>{
    if(!job.domainId||!job.courseId||job.applied)return;
    const abort=new AbortController();
    readStructureSnapshot(job.domainId,job.courseId,abort.signal).then(snapshot=>setExisting(snapshot.nodes.length),()=>{/* informative only */});
    return ()=>abort.abort();
  },[job.domainId,job.courseId,job.applied]);
  useEffect(()=>()=>request.current?.abort(),[]);
  const locked=busy||Boolean(job.applied);
  const counts=reviewCounts(review);
  const setReview=(next:ReviewModule[])=>onChange({...job,review:next});
  const editModule=(index:number,change:Partial<ReviewModule>)=>setReview(review.map((module,i)=>i===index?{...module,...change}:module));
  const editChapter=(moduleIndex:number,chapterIndex:number,change:Partial<ReviewChapter>)=>
    editModule(moduleIndex,{chapters:review[moduleIndex]!.chapters.map((chapter,i)=>i===chapterIndex?{...chapter,...change}:chapter)});

  async function create(){
    const problem=nameProblem(review);
    if(problem){setError(problem);return;}
    if(request.current||!job.domainId||!job.courseId||!job.plan)return;
    const abort=new AbortController();request.current=abort;setBusy(true);setError('');
    const {domainId,courseId,plan}=job as Required<Pick<CreationJob,'domainId'|'courseId'|'plan'>>&CreationJob;
    let current=onChange({...job,step:'applying'});
    try{
      if(!current.applied&&!current.before){
        const snapshot=await readStructureSnapshot(domainId,courseId,abort.signal);
        current=onChange({...current,before:snapshot.nodes.map(node=>node.id)});
      }
      if(!current.applied){
        try{
          if(plan.mode==='topic-model'||plan.mode==='topic-demo'){
            const snapshot=await readStructureSnapshot(domainId,courseId,abort.signal);
            const chosen=selectionOf(review);
            const applied=await domainRequest<StructureSnapshot&{replayed:boolean}>(`/api/domains/${encodeURIComponent(domainId)}/courses/${encodeURIComponent(courseId)}/structure/apply-topic`,
              abort.signal,'POST',{confirm:true,courseId,courseRevision:plan.topic!.courseRevision,expectedStructureRevision:snapshot.structureRevision,
                targetLevel:plan.topic!.targetLevel,...(plan.mode==='topic-model'?{generation:'model'}:{}),title:plan.topic!.title,
                modules:chosen.map(choice=>{const module=review.find(entry=>entry.moduleId===choice.moduleId)!;return {name:choice.name??module.original,
                  chapters:choice.chapters.map(chapterChoice=>{const chapter=module.chapters.find(entry=>entry.blockId===chapterChoice.blockId)!;
                    return {name:chapterChoice.name??chapter.original,description:chapter.description};})};})});
            const added=applied.nodes.filter(node=>!(current.before??[]).includes(node.id));
            current=onChange({...current,applied:{createdCount:added.length,sections:[],adopted:[],failedNotions:[],
              ...(added.find(node=>node.kind==='section')?{firstSectionId:added.find(node=>node.kind==='section')!.id}:{})}});
          }else if(plan.mode==='model'){
            const applied=await applyS3ModelStructure(domainId,courseId,plan.proposalId!,abort.signal,false,selectionOf(review));
            current=onChange({...current,applied:{createdCount:applied.createdCount,sections:applied.sections,adopted:[],failedNotions:[],
              ...(applied.firstSectionId?{firstSectionId:applied.firstSectionId}:{}),...(applied.notionReceipt?{receipt:applied.notionReceipt}:{})}});
          }else{
            const applied=await applyS3MockCoursePlan(domainId,courseId,plan.proposalId!,abort.signal,selectionOf(review));
            current=onChange({...current,applied:{createdCount:applied.createdCount,sections:[],adopted:[],failedNotions:[],
              ...(applied.firstSectionId?{firstSectionId:applied.firstSectionId}:{})}});
          }
        }catch(cause){
          if(abort.signal.aborted)throw cause;
          // The answer may have been lost after the server added the plan: look before offering to retry.
          const snapshot=await readStructureSnapshot(domainId,courseId,abort.signal).catch(()=>null);
          const found=snapshot&&current.before?planNodes(snapshot.nodes,review,current.before):[];
          if(!found.length)throw cause;
          current=onChange({...current,applied:{createdCount:found.length,adopted:[],failedNotions:notionsToAdd(review).map(notion=>notion.label),
            sections:found.flatMap(node=>node.kind==='section'&&node.origin?.kind==='s3-learning-plan'&&node.origin.planBlockId?[{sectionId:node.id,moduleId:node.origin.planModuleId,blockId:node.origin.planBlockId}]:[]),
            ...(found.find(node=>node.kind==='section')?{firstSectionId:found.find(node=>node.kind==='section')!.id}:{})}});
        }
      }
      const applied=current.applied!;
      if(applied.receipt){
        const adopted=[...applied.adopted],failed:string[]=[];
        for(const notion of notionsToAdd(review)){
          if(adopted.includes(notion.notionId))continue;
          const section=applied.sections.find(entry=>entry.moduleId===notion.moduleId&&entry.blockId===notion.blockId);
          if(!section){failed.push(notion.label);continue;}
          try{
            await adoptS3ModelNotion(domainId,courseId,section.sectionId,{receipt:applied.receipt.id,notionId:notion.notionId,confirm:true},abort.signal);
            adopted.push(notion.notionId);
            current=onChange({...current,applied:{...current.applied!,adopted:[...adopted]}});
          }catch(cause){
            if(abort.signal.aborted)throw cause;
            failed.push(notion.label);
          }
        }
        current=onChange({...current,applied:{...current.applied!,adopted,failedNotions:failed}});
      }
      current=onChange({...current,step:'done'});
      window.dispatchEvent(new CustomEvent('knowledge:course-structure-changed',{detail:{domainId,courseId}}));
      if(!current.applied!.failedNotions.length)openCourse(current);
    }catch(cause){
      if(abort.signal.aborted)return;
      onChange({...current,step:'review'});
      if(!current.applied&&(cause instanceof S3CoursePlanApiError||cause instanceof DomainApiError)&&expiredCodes.has(cause.code)){setExpired(true);return;}
      setError((cause instanceof S3CoursePlanApiError||cause instanceof Error?cause.message:'La création n’a pas abouti.')+
        (current.applied?' La structure est déjà ajoutée : réessaie pour terminer les notions, sans doublon.':' Rien n’a été ajouté : tu peux réessayer.'));
    }finally{if(request.current===abort){request.current=null;setBusy(false);}}
  }
  function openCourse(done:CreationJob){
    clearCreationJob();
    // With the AI, the course page opens first and writes the first chapter; else open the first section that has a notion.
    const writes=writing&&(done.plan?.mode==='model'||done.plan?.mode==='topic-model');
    if(writes)askFirstChapter(done.courseId!,done.before??[]);
    const added=done.applied?.adopted.length?notionsToAdd(review).find(notion=>done.applied!.adopted.includes(notion.notionId)):undefined;
    const opening=(added&&done.applied!.sections.find(entry=>entry.moduleId===added.moduleId&&entry.blockId===added.blockId)?.sectionId)??done.applied?.firstSectionId;
    void navigate({to:'/domains/$domainId/courses/$courseId',params:{domainId:done.domainId!,courseId:done.courseId!},
      search:writes||!opening?{}:{sectionId:opening}});
  }

  if(job.step==='done'&&job.applied)return <section className="card create-status" aria-labelledby="done-title">
    <h2 id="done-title">Ton cours est prêt</h2>
    <p>{plural(job.applied.createdCount,'élément')} ajouté{job.applied.createdCount>1?'s':''} au cours{job.applied.adopted.length?', avec '+plural(job.applied.adopted.length,'notion'):''}.</p>
    {job.applied.failedNotions.length>0&&<p className="state state-warning" role="status">Ces notions n’ont pas pu être ajoutées : {job.applied.failedNotions.join(', ')}. Tu pourras les créer depuis le cours.</p>}
    <button type="button" className="primary big" onClick={()=>openCourse(job)}><BookOpenText aria-hidden="true"/>Ouvrir le cours</button>
  </section>;
  return <section className="create-review" aria-labelledby="review-title">
    <div className="card review-head">
      <h2 id="review-title">{job.plan?.title||job.courseName}</h2>
      <p>{job.plan?.mode==='demo'||job.plan?.mode==='topic-demo'?'Plan de démonstration, sans IA.':job.plan?.mode==='topic-model'?'Plan proposé par l’IA à partir de ton sujet, sans document : à vérifier.':'Plan proposé par l’IA à partir de ton document.'}
        {' '}Tout est sélectionné : décoche, renomme ou déplace ce que tu veux, puis crée le cours.{writing&&(job.plan?.mode==='model'||job.plan?.mode==='topic-model')?' L’IA écrira ensuite le premier chapitre.':''}</p>
      {existing>0&&<p className="state state-warning" role="status">Ce cours contient déjà {plural(existing,'élément')} : rien n’est remplacé, la proposition s’ajoute après.</p>}
      {job.plan?.warnings.map((warning,index)=><p key={index} className="muted">{warning}</p>)}
    </div>
    <ol className="review-modules">{review.map((module,moduleIndex)=><li key={module.key} className={'card review-module'+(module.checked?'':' unchecked')}>
      <div className="review-row">
        <input type="checkbox" aria-label={'Garder le module « '+module.name+' »'} checked={module.checked} disabled={locked}
          onChange={event=>editModule(moduleIndex,{checked:event.currentTarget.checked})}/>
        <input className="review-name module-name" aria-label={'Nom du module '+(moduleIndex+1)} value={module.name} maxLength={160} disabled={locked||!module.checked}
          onChange={event=>editModule(moduleIndex,{name:event.currentTarget.value})}/>
        <Mover label={'le module « '+module.name+' »'} index={moduleIndex} count={review.length} disabled={locked} onMove={direction=>setReview(move(review,moduleIndex,direction))}/>
      </div>
      {module.checked&&<ol className="review-chapters">{module.chapters.map((chapter,chapterIndex)=><li key={chapter.key} className={chapter.checked?'':'unchecked'}>
        <div className="review-row">
          <input type="checkbox" aria-label={'Garder le chapitre « '+chapter.name+' »'} checked={chapter.checked} disabled={locked}
            onChange={event=>editChapter(moduleIndex,chapterIndex,{checked:event.currentTarget.checked})}/>
          <input className="review-name" aria-label={'Nom du chapitre « '+chapter.original+' »'} value={chapter.name} maxLength={160} disabled={locked||!chapter.checked}
            onChange={event=>editChapter(moduleIndex,chapterIndex,{name:event.currentTarget.value})}/>
          <Mover label={'le chapitre « '+chapter.name+' »'} index={chapterIndex} count={module.chapters.length} disabled={locked}
            onMove={direction=>editModule(moduleIndex,{chapters:move(module.chapters,chapterIndex,direction)})}/>
        </div>
        <Origin chapter={chapter}/>
        {chapter.checked&&!!chapter.sections?.length&&<ol className="review-sections" aria-label={'Sections de « '+chapter.name+' »'}>{chapter.sections.map((section,sectionIndex)=><li key={section.index}>
          <div className="review-row">
            <input type="checkbox" aria-label={'Garder la section « '+section.name+' »'} checked={section.checked} disabled={locked}
              onChange={event=>editChapter(moduleIndex,chapterIndex,{sections:chapter.sections!.map((entry,i)=>i===sectionIndex?{...entry,checked:event.currentTarget.checked}:entry)})}/>
            <input className="review-name" aria-label={'Nom de la section « '+section.original+' »'} value={section.name} maxLength={160} disabled={locked||!section.checked}
              onChange={event=>editChapter(moduleIndex,chapterIndex,{sections:chapter.sections!.map((entry,i)=>i===sectionIndex?{...entry,name:event.currentTarget.value}:entry)})}/>
            <Mover label={'la section « '+section.name+' »'} index={sectionIndex} count={chapter.sections!.length} disabled={locked}
              onMove={direction=>editChapter(moduleIndex,chapterIndex,{sections:move(chapter.sections!,sectionIndex,direction)})}/>
          </div>
        </li>)}</ol>}
        {chapter.checked&&chapter.notions.length>0&&<fieldset className="review-notions"><legend>Notions</legend>
          {chapter.notions.map((notion,notionIndex)=><label key={notion.id}>
            <input type="checkbox" checked={notion.checked} disabled={locked}
              onChange={event=>editChapter(moduleIndex,chapterIndex,{notions:chapter.notions.map((entry,i)=>i===notionIndex?{...entry,checked:event.currentTarget.checked}:entry)})}/>
            <span>{notion.label}<small className="muted">{notion.pages.length?pagesLabel(notion.pages).replace(/^ · /u,' · '):' · du document'}</small></span>
          </label>)}
        </fieldset>}
      </li>)}</ol>}
    </li>)}</ol>
    <div className="card review-footer">
      <p role="status">{plural(counts.modules,'module')}, {plural(counts.chapters,'chapitre')}{counts.sections?', '+plural(counts.sections,'section'):''}{counts.notions?', '+plural(counts.notions,'notion'):''} retenus.</p>
      {error&&<p className="state state-error" role="alert">{error}</p>}
      {expired&&<div className="state state-warning" role="alert"><p>Cette proposition a expiré ou le cours a changé depuis. Demande un nouveau plan : tes choix sur celui-ci ne seront pas repris.</p>
        <button type="button" className="primary" onClick={onRegenerate}>Proposer un nouveau plan</button></div>}
      <div className="row-actions">
        <button type="button" className="primary big" disabled={busy||expired||!counts.chapters} onClick={()=>void create()}><BookOpenText aria-hidden="true"/>{busy?'Création du cours…':'Créer le cours'}</button>
        <button type="button" disabled={busy} onClick={onRestart}>Abandonner</button>
      </div>
    </div>
  </section>;
}
function Mover({label,index,count,disabled,onMove}:{label:string;index:number;count:number;disabled:boolean;onMove:(direction:-1|1)=>void}){
  return <span className="mover">
    <button type="button" className="icon-button ghost" aria-label={'Monter '+label} disabled={disabled||index===0} onClick={()=>onMove(-1)}><ArrowUp aria-hidden="true"/></button>
    <button type="button" className="icon-button ghost" aria-label={'Descendre '+label} disabled={disabled||index===count-1} onClick={()=>onMove(1)}><ArrowDown aria-hidden="true"/></button>
  </span>;
}
