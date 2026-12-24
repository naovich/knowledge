import {Link,useNavigate} from '@tanstack/react-router';
import {BookOpenText,FileUp,Globe,Lightbulb,PenLine,RotateCcw,Sparkles,Trash2} from 'lucide-react';
import {useEffect,useId,useRef,useState,type DragEvent,type FormEvent} from 'react';
import {errorMessage,importDocument,importText,importWebPage,listSources,prepareSource,readSource,sourceDisplayName,type Source} from '../api';
import {createCourse,listCourses,targetLevels,type TargetLevel} from '../domains/course-model';
import {createDomain,DomainApiError,listDomains,type Domain} from '../domains/domain-model';
import {readLearningPreferences} from '../domains/learning-preferences-model';
import {
  generateS3MockCoursePlan,generateS3MockTopicPlan,generateS3ModelCoursePlan,readS3CoursePlanCapability,
  readS3ModelPlanEnabled,readS3TopicModelEnabled,S3CoursePlanApiError,
} from '../domains/s3-course-plan-api';
import {topicClarificationQuestion,topicPlanLimits} from '../domains/topic-plan-model';
import {createSourceAttachment} from '../source-attachments-api';
import {useDemoTools} from '../ui/demo-tools';
import {ErrorState} from '../ui/States';
import {
  acceptedFiles,clearCreationJob,creationContext,detectFileKind,fileKindLabels,readCreationJob,reviewFromPlan,reviewFromTopic,
  saveCreationJob,suggestedCourseName,type CreationJob,type FileKind,type InputKind,
  ocrMissing,ocrMissingMessage,
} from './creation-model';
import {PlanReview} from './PlanReview';
import './create.css';

const kinds:Array<{kind:Exclude<InputKind,'source'>;label:string;icon:typeof FileUp}>=[
  {kind:'file',label:'Un fichier',icon:FileUp},{kind:'web',label:'Une page web',icon:Globe},
  {kind:'text',label:'Un texte',icon:PenLine},{kind:'topic',label:'Un sujet',icon:Lightbulb},
];
const newId=()=>globalThis.crypto?.randomUUID?.()??Math.random().toString(16).slice(2)+Date.now().toString(16);
const stepOrder=['reading','analysis','plan'] as const;
const stepLabels={reading:'Lecture du contenu',analysis:'Analyse de sa structure',plan:'Proposition du plan'} as const;
const stepOf=(job:CreationJob)=>job.step==='reading'?0:job.step==='analysis'||job.step==='course'?1:job.step==='plan'?2:3;
const isUnreadable=(source:Source)=>source.status==='error'||source.status==='empty';

/** E16-US03: « Créer un cours » from one document, a page, a pasted text or a topic, with a resumable progress. */
export function CreateCoursePage({sourceId}:{sourceId?:string}={}){
  const [job,setJob]=useState<CreationJob|null>(()=>readCreationJob());
  // A saved creation never hides the document the learner just asked for: it is offered to resume or abandon first.
  const otherDocument=Boolean(sourceId&&job&&job.sourceId!==sourceId);
  const [resumeOffered,setResumeOffered]=useState(()=>Boolean(job&&(!['done','review'].includes(job.step)||otherDocument)));
  const running=useRef<AbortController|null>(null);
  const update=(next:CreationJob)=>{saveCreationJob(next);setJob(next);return next;};
  useEffect(()=>()=>running.current?.abort(),[]);

  async function run(start:CreationJob,file?:File,text?:string){
    running.current?.abort();
    const abort=new AbortController();running.current=abort;const signal=abort.signal;
    let current=update({...start,error:undefined});
    // Ids the server already returned are kept even after leaving the page, unless this creation was abandoned.
    const save=(change:Partial<CreationJob>)=>{if(!signal.aborted||readCreationJob()?.id===current.id)current=update({...current,...change});return current;};
    try{
      if(current.input.kind!=='topic'){
        if(current.step==='reading'){
          let source:Source|undefined;
          if(current.sourceId===undefined){
            // A creation left during the upload finds its document again instead of importing it twice.
            source=(await listSources(current.context,signal)).sources[0];
          }
          if(!source&&current.sourceId===undefined){
            if(current.input.kind==='file'){
              if(!file){save({step:'failed',error:{title:'Choisis à nouveau ton fichier',detail:'La création a été interrompue pendant l’envoi. Le fichier n’a pas été reçu : choisis-le de nouveau pour reprendre.'}});return;}
              source=await importDocument(file,current.context,current.input.fileKind??'pdf');
            }else if(current.input.kind==='web')source=await importWebPage(current.input.label,current.context);
            else{
              if(!text){save({step:'failed',error:{title:'Colle à nouveau ton texte',detail:'La création a été interrompue pendant l’envoi. Colle le texte de nouveau pour reprendre.'}});return;}
              source=await importText(text,current.courseName,current.context);
            }
          }
          save({sourceId:source?.id??current.sourceId,sourceStatus:source?.status,step:'analysis'});
        }
        if(current.step==='analysis'){
          let source=await prepareIfNeeded(current.sourceId!,signal);
          if(isUnreadable(source)){
            save({sourceStatus:source.status,step:'failed',error:{title:'Ce document n’a pas pu être lu',
              detail:source.status==='empty'&&ocrMissing(source)?ocrMissingMessage:source.status==='empty'?'Aucun texte n’a été trouvé : c’est souvent le cas d’un scan ou d’une image sans texte. Le document est conservé dans Documents. Essaie une version avec du texte, ou crée le cours sans plan.'
                :'La lecture du document a échoué. Il est conservé dans Documents : tu peux relancer sa lecture, ou créer le cours sans plan.'}});
            return;
          }
          source=source as Source;
          save({sourceStatus:source.status,passages:source.prepared?.blocks?.length??0,step:'course'});
        }
      }else if(current.step==='reading'||current.step==='analysis')save({step:'course'});
      if(current.step==='course'){
        let domainId=current.domainId;
        if(!domainId){
          if('id' in current.domain)domainId=current.domain.id;
          else{
            const wanted=current.domain.newName.normalize('NFC').trim().toLocaleLowerCase('fr');
            // An answer lost after the server created the domain: find it again rather than create a second one.
            if(current.pending==='domain')domainId=(await listDomains(signal)).find(domain=>domain.name.normalize('NFC').trim().toLocaleLowerCase('fr')===wanted)?.id;
            if(!domainId){save({pending:'domain'});domainId=(await createDomain({name:current.domain.newName,description:'',goal:''},true,signal)).id;}
          }
          save({domainId,pending:undefined});
        }
        const base=current.baseName??current.courseName;
        if(!current.baseName)save({baseName:base});
        const nameFor=(attempt:number)=>attempt===1?base:base.slice(0,150)+' ('+attempt+')';
        if(!current.courseId&&current.pending==='course'){
          // The answer was lost after the server created the course: find this creation's course (named and dated by it).
          const since=Date.parse(current.startedAt)-120_000;
          const lost=(await listCourses(domainId,signal)).find(course=>course.name===current.courseName&&Date.parse(course.createdAt)>=since);
          if(lost)save({courseId:lost.id,pending:undefined});
        }
        if(!current.courseId){
          // A course of the same name already in this domain: keep both, numbered, rather than stop.
          for(let attempt=1;;attempt++){
            const name=nameFor(attempt);
            save({pending:'course',courseName:name});
            try{
              const course=await createCourse(domainId,{name,level:current.level,description:'',goal:current.input.objective??''},signal);
              save({courseId:course.id,pending:undefined});break;
            }catch(cause){if(!(cause instanceof DomainApiError&&cause.code==='DUPLICATE_COURSE')||attempt>=20)throw cause;}
          }
        }
        if(current.sourceId)await createSourceAttachment({sourceId:current.sourceId,target:{kind:'course',id:current.courseId!,domainId},role:'support',blockIds:[]},signal)
          .catch(error=>{if(signal.aborted)throw error;/* already attached, or attachment unavailable: the course stays usable */});
        save({step:'plan'});
      }
      if(current.step==='plan'||current.step==='review'&&planExpired(current)){
        save({step:'plan'});
        const planned=await proposePlan(current,signal);
        if(planned)save(planned);
        else save({step:'no-plan'});
      }
    }catch(cause){
      if(signal.aborted)return;
      save({error:{title:'La création s’est arrêtée',detail:messageOf(cause)+(current.sourceId?' Ton document est conservé dans Documents.':'')}});
    }finally{if(running.current===abort)running.current=null;}
  }
  async function proposePlan(current:CreationJob,signal:AbortSignal):Promise<Partial<CreationJob>|null>{
    const {domainId,courseId}=current as Required<Pick<CreationJob,'domainId'|'courseId'>>;
    if(current.input.kind==='topic'){
      const input={topic:current.input.topic!,objective:current.input.objective!,targetLevel:current.level};
      const model=await readS3TopicModelEnabled(domainId,courseId,signal).catch(()=>false);
      const demo=!model&&(await readS3CoursePlanCapability(domainId,courseId,signal).catch(()=>null))?.enabled===true&&demoAllowed();
      if(!model&&!demo)return null;
      const preview=await generateS3MockTopicPlan(domainId,courseId,input,signal,model?'model':'mock');
      return {step:'review',review:reviewFromTopic(preview.modules),plan:{mode:model?'topic-model':'topic-demo',title:preview.title,
        warnings:preview.warnings.map(warning=>warning.message),topic:{courseRevision:preview.courseRevision,targetLevel:preview.targetLevel,title:preview.title}}};
    }
    if(current.sourceStatus!=='ready')return null;
    if(await readS3ModelPlanEnabled(domainId,courseId,signal).catch(()=>false)){
      const proposal=await generateS3ModelCoursePlan(domainId,courseId,{sourceIds:[current.sourceId!],targetLevel:current.level,authorizeSourceText:true},signal);
      const application=proposal.structureApplication;
      if(!application?.eligible)return {step:'no-plan',error:{title:'Le plan proposé ne peut pas être ajouté',
        detail:application&&!application.eligible?application.reason:'La proposition ne contient aucun élément utilisable.'}};
      return {step:'review',review:reviewFromPlan(proposal.modules,application.outline),
        plan:{mode:'model',proposalId:application.proposalId,expiresAt:application.expiresAt,title:proposal.title,warnings:proposal.warnings.map(warning=>warning.message)}};
    }
    if(demoAllowed()&&(await readS3CoursePlanCapability(domainId,courseId,signal).catch(()=>null))?.enabled){
      const proposal=await generateS3MockCoursePlan(domainId,courseId,[current.sourceId!],current.level,signal);
      if(!proposal.adoption?.eligible)return null;
      return {step:'review',review:reviewFromPlan(proposal.modules),
        plan:{mode:'demo',proposalId:proposal.adoption.proposalId,expiresAt:proposal.adoption.expiresAt,title:proposal.title,warnings:proposal.warnings.map(warning=>warning.message)}};
    }
    return null;
  }

  function restart(){running.current?.abort();clearCreationJob();setJob(null);setResumeOffered(false);}
  if(job&&resumeOffered)return <div className="page create-page">
    <h1>Créer un cours</h1>
    <section className="card create-resume" aria-labelledby="resume-title">
      <h2 id="resume-title">Une création est en cours</h2>
      <p>« {job.courseName} » s’est arrêté à l’étape {job.step==='failed'?'de lecture':stepLabels[stepOrder[Math.min(stepOf(job),2)]!].toLocaleLowerCase('fr')}.</p>
      <div className="row-actions">
        <button type="button" className="primary" onClick={()=>{setResumeOffered(false);void run(job);}}><RotateCcw aria-hidden="true"/>Reprendre</button>
        <button type="button" onClick={restart}><Trash2 aria-hidden="true"/>Abandonner et recommencer</button>
      </div>
      {otherDocument&&<p>Pour créer un cours avec le document choisi, abandonne d’abord cette création.</p>}
      <p className="muted">Abandonner ne supprime rien : un document déjà importé reste dans Documents, un cours déjà créé reste dans la bibliothèque.</p>
    </section>
  </div>;
  if(!job)return <CreationForm key={sourceId??''} sourceId={sourceId} onStart={(next,file,text)=>void run(next,file,text)}/>;
  return <div className="page create-page">
    <h1>{job.step==='review'||job.step==='applying'||job.step==='done'?'Relire le cours proposé':'Création du cours « '+job.courseName+' »'}</h1>
    {job.step!=='review'&&job.step!=='applying'&&job.step!=='done'&&<Progress job={job} running={running.current!==null}
      onRetry={()=>void run(job)} onRestart={restart}
      onNoPlan={()=>{const next=update({...job,error:undefined,step:job.courseId?'no-plan':'course'});if(!job.courseId)void run({...next,sourceStatus:'skip'});}}/>}
    {(job.step==='review'||job.step==='applying'||job.step==='done')&&<PlanReview job={job} onChange={update} onRestart={restart}
      onRegenerate={()=>void run({...job,step:'plan',review:undefined,plan:undefined})}/>}
  </div>;
}
const messageOf=(cause:unknown)=>cause instanceof DomainApiError||cause instanceof S3CoursePlanApiError?cause.message:errorMessage(cause);
function planExpired(job:CreationJob){return Boolean(job.plan?.expiresAt&&Date.parse(job.plan.expiresAt)<=Date.now()&&!job.applied);}
/** The course name for a document already imported: its title, its page address or its file name. */
function sourceCourseName(source:Source){
  if(source.title)return suggestedCourseName({kind:'text',text:source.title});
  return source.kind==='web'?suggestedCourseName({kind:'web',url:source.filename}):suggestedCourseName({kind:'file',fileName:sourceDisplayName(source)});
}
function demoAllowed(){try{return localStorage.getItem('knowledge.demo-tools')==='1';}catch{return false;}}
async function prepareIfNeeded(id:string,signal:AbortSignal){
  // The list sends metadata only: read the document itself to know whether it is already prepared.
  const found=await readSource(id,signal).catch(()=>null);
  if(found&&found.prepared&&found.status!=='error')return found;
  return prepareSource(id,signal);
}

function Progress({job,running,onRetry,onRestart,onNoPlan}:{job:CreationJob;running:boolean;onRetry:()=>void;onRestart:()=>void;onNoPlan:()=>void}){
  const navigate=useNavigate();
  const index=stepOf(job);
  if(job.step==='no-plan')return <section className="card create-status" aria-labelledby="no-plan-title">
    <h2 id="no-plan-title">Ton cours est créé, sans plan</h2>
    <p>{job.error?.detail??(job.input.kind==='topic'?'L’IA n’est pas configurée : le plan depuis un sujet n’est pas disponible.':
      job.sourceStatus==='partial'?'Le document n’a été lu qu’en partie : le plan automatique n’est pas proposé. Tu peux le préparer depuis le cours.':
        'L’IA n’est pas configurée : aucun plan n’a été proposé. Ton document est rattaché au cours, et tu peux préparer un plan automatique depuis le cours.')}</p>
    <div className="row-actions">
      {job.domainId&&job.courseId&&<button type="button" className="primary" onClick={()=>{clearCreationJob();void navigate({to:'/domains',search:{domainId:job.domainId,courseId:job.courseId}});}}>Ouvrir le cours</button>}
      <button type="button" onClick={onRestart}>Créer un autre cours</button>
    </div>
  </section>;
  return <section className="card create-status" aria-labelledby="progress-title">
    <h2 id="progress-title" className="sr-only">Progression</h2>
    <ol className="create-steps">{stepOrder.map((step,stepIndex)=>{
      if(job.input.kind==='topic'&&step!=='plan')return null;
      const state=job.step==='failed'&&stepIndex===index||job.error&&stepIndex===index?'error':stepIndex<index?'done':stepIndex===index?'doing':'todo';
      return <li key={step} className={'create-step '+state} aria-current={state==='doing'?'step':undefined}>
        <span className="create-step-dot" aria-hidden="true"/>
        <span>{stepLabels[step]}{state==='done'?' · terminé':state==='doing'?' · en cours…':state==='error'?' · interrompu':''}</span>
        {step==='analysis'&&state==='done'&&job.passages?<small>{job.passages} passage{job.passages>1?'s':''} repéré{job.passages>1?'s':''}</small>:null}
      </li>;
    })}</ol>
    {!job.error&&job.step!=='failed'&&<p className="muted" role="status">{running?'Tu peux quitter cette page : la création reprendra là où elle s’est arrêtée.':'En pause.'}</p>}
    {!running&&!job.error&&job.step!=='failed'&&<button type="button" className="primary" onClick={onRetry}>Continuer</button>}
    {(job.error||job.step==='failed')&&<div className="create-error" role="alert">
      <h3>{job.error?.title??'La création s’est arrêtée'}</h3>
      <p>{job.error?.detail}</p>
      <div className="row-actions">
        {job.step!=='failed'&&<button type="button" className="primary" onClick={onRetry}><RotateCcw aria-hidden="true"/>Réessayer</button>}
        {job.sourceId&&<Link to="/sources/$sourceId" params={{sourceId:job.sourceId}} search={{}} className="button-link">Voir le document importé</Link>}
        {job.sourceId&&job.step==='failed'&&<button type="button" onClick={onNoPlan}>Créer le cours sans plan</button>}
        <button type="button" onClick={onRestart}>Recommencer</button>
      </div>
    </div>}
  </section>;
}

function CreationForm({sourceId,onStart}:{sourceId?:string;onStart:(job:CreationJob,file?:File,text?:string)=>void}){
  const id=useId();
  const demo=useDemoTools();
  const [kind,setKind]=useState<InputKind>(sourceId?'source':'file');
  // E16-US10: « Créer un cours avec ce document » starts from a document already imported, without importing it again.
  const [existing,setExisting]=useState<{state:'loading'}|{state:'ready';source:Source}|{state:'error';message:string}|null>(sourceId?{state:'loading'}:null);
  useEffect(()=>{
    if(!sourceId)return;
    const abort=new AbortController();
    readSource(sourceId,abort.signal).then(source=>{if(!abort.signal.aborted)setExisting({state:'ready',source});},
      error=>{if(!abort.signal.aborted)setExisting({state:'error',message:errorMessage(error)});});
    return ()=>abort.abort();
  },[sourceId]);
  const [file,setFile]=useState<File|null>(null),[fileKind,setFileKind]=useState<FileKind|null>(null),[dragging,setDragging]=useState(false);
  const [url,setUrl]=useState(''),[text,setText]=useState(''),[topic,setTopic]=useState(''),[objective,setObjective]=useState('');
  const [name,setName]=useState(''),[nameTouched,setNameTouched]=useState(false);
  const [domains,setDomains]=useState<Domain[]|null>(null),[domainChoice,setDomainChoice]=useState(''),[newDomain,setNewDomain]=useState('');
  const [level,setLevel]=useState<TargetLevel>('beginner');
  const [problem,setProblem]=useState(''),[loadError,setLoadError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const abort=new AbortController();
    listDomains(abort.signal).then(list=>{setDomains(list);setDomainChoice(current=>current||(list[0]?.id??'new'));},
      error=>{if(!abort.signal.aborted)setLoadError(errorMessage(error));});
    readLearningPreferences(abort.signal).then(prefs=>{if(prefs.startingLevel)setLevel(prefs.startingLevel);},()=>{/* default level */});
    return ()=>abort.abort();
  },[attempt]);
  useEffect(()=>{
    if(nameTouched)return;
    setName(kind==='source'?existing?.state==='ready'?sourceCourseName(existing.source):''
      :suggestedCourseName({kind,fileName:file?.name,url,text,topic}));
  },[kind,file,url,text,topic,nameTouched,existing]);
  useEffect(()=>{if(domainChoice==='new'&&!newDomain&&domains?.length===0)setNewDomain('Mes cours');},[domainChoice,domains,newDomain]);

  function pick(next:File|undefined|null){
    setProblem('');
    if(!next){setFile(null);setFileKind(null);return;}
    const detected=detectFileKind(next);
    if(!detected){setFile(null);setFileKind(null);setProblem('Ce format n’est pas pris en charge. Choisis un PDF, un document Word, une image JPEG ou PNG, ou un fichier audio ou vidéo.');return;}
    if(!next.size){setFile(null);setFileKind(null);setProblem('Ce fichier est vide.');return;}
    setFile(next);setFileKind(detected);
  }
  function drop(event:DragEvent<HTMLLabelElement>){event.preventDefault();setDragging(false);pick(event.dataTransfer.files[0]);}
  function submit(event:FormEvent){
    event.preventDefault();
    const courseName=name.trim().replace(/\s+/gu,' ');
    if(kind==='source'&&existing?.state==='error')return setProblem('Ce document est introuvable : choisis un autre point de départ.');
    if(kind==='source'&&existing?.state!=='ready')return setProblem('Le document n’est pas encore chargé.');
    if(kind==='file'&&!file)return setProblem('Choisis ou glisse un fichier.');
    if(kind==='web'&&!/^https?:\/\/\S+$/iu.test(url.trim()))return setProblem('Saisis l’adresse complète de la page, commençant par http:// ou https://.');
    if(kind==='text'&&!text.trim())return setProblem('Colle un texte non vide.');
    if(kind==='topic'){
      if(topic.trim().length<topicPlanLimits.topicMin)return setProblem('Décris ton sujet en quelques mots.');
      if(objective.trim().length<topicPlanLimits.objectiveMin)return setProblem('Dis en une phrase ce que tu veux savoir faire.');
      const question=topicClarificationQuestion({topic:topic.trim(),objective:objective.trim()});
      if(question)return setProblem(question);
    }
    if(!courseName)return setProblem('Donne un nom à ton cours.');
    if(courseName.length>160)return setProblem('Le nom du cours ne doit pas dépasser 160 caractères.');
    if(domainChoice==='new'&&!newDomain.trim())return setProblem('Donne un nom au nouveau domaine.');
    const jobId=newId();
    if(kind==='source'&&existing?.state==='ready'){
      const source=existing.source;
      return onStart({version:1,id:jobId,startedAt:new Date(Date.now()-1000).toISOString(),input:{kind:'source',label:sourceDisplayName(source)},
        courseName,level,domain:domainChoice==='new'?{newName:newDomain.trim()}:{id:domainChoice},
        context:source.context??'',sourceId:source.id,sourceStatus:source.status,step:'analysis'});
    }
    onStart({version:1,id:jobId,startedAt:new Date(Date.now()-1000).toISOString(),
      input:{kind,label:kind==='file'?file!.name:kind==='web'?url.trim():kind==='text'?courseName:topic.trim(),
        ...(kind==='file'?{fileKind:fileKind!}:{}),...(kind==='topic'?{topic:topic.trim(),objective:objective.trim()}:{})},
      courseName,level,domain:domainChoice==='new'?{newName:newDomain.trim()}:{id:domainChoice},
      context:creationContext(courseName,jobId),step:'reading'},kind==='file'?file!:undefined,kind==='text'?text:undefined);
  }
  return <div className="page create-page">
    <h1>Créer un cours</h1>
    <p className="lead">Dépose un document, une page web, un texte ou un simple sujet : Knowledge le lit et te propose un cours à relire.</p>
    <form className="card create-form" onSubmit={submit} noValidate>
      {kind==='source'&&<section className="create-from-source" aria-label="Document de départ">
        <BookOpenText aria-hidden="true"/>
        {existing?.state==='ready'?<p>À partir de <strong>« {sourceDisplayName(existing.source)} »</strong>, déjà dans tes documents : il ne sera pas importé une seconde fois.</p>
          :existing?.state==='error'?<p role="alert">Ce document est introuvable : {existing.message}</p>:<p>Chargement du document…</p>}
        <Link to="/creer" search={{}} className="text-button">Partir d’autre chose</Link>
      </section>}
      {kind!=='source'&&<fieldset className="create-kinds"><legend>Je pars de</legend>
        {kinds.map(entry=><label key={entry.kind} className={'choice'+(kind===entry.kind?' selected':'')}>
          <input type="radio" name="creation-kind" value={entry.kind} checked={kind===entry.kind} onChange={()=>{setKind(entry.kind);setProblem('');}}/>
          <entry.icon aria-hidden="true"/>{entry.label}
        </label>)}
      </fieldset>}
      {kind==='file'&&<label className={'dropzone'+(dragging?' dragging':'')+(file?' filled':'')} htmlFor={id+'file'}
        onDragOver={event=>{event.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)} onDrop={drop}>
        <FileUp aria-hidden="true"/>
        {file?<span><strong>{file.name}</strong><br/><small>{fileKindLabels[fileKind!]} reconnu · clique pour en choisir un autre</small></span>
          :<span><strong>Glisse ton fichier ici</strong> ou clique pour le choisir<br/><small>PDF, Word, image, audio ou vidéo : le format est reconnu tout seul.</small></span>}
        <input id={id+'file'} className="sr-only" type="file" accept={acceptedFiles} aria-label="Fichier du cours" onChange={event=>pick(event.currentTarget.files?.[0])}/>
      </label>}
      {kind==='web'&&<div className="field"><label htmlFor={id+'url'}>Adresse de la page</label>
        <input id={id+'url'} type="url" inputMode="url" placeholder="https://…" value={url} onChange={event=>setUrl(event.currentTarget.value)}/></div>}
      {kind==='text'&&<div className="field"><label htmlFor={id+'text'}>Texte à étudier</label>
        <textarea id={id+'text'} rows={8} value={text} onChange={event=>setText(event.currentTarget.value)}/></div>}
      {kind==='topic'&&<div className="grid-2">
        <div className="field"><label htmlFor={id+'topic'}>Sujet</label>
          <input id={id+'topic'} maxLength={topicPlanLimits.topicMax} placeholder="Par exemple : la photosynthèse" value={topic} onChange={event=>setTopic(event.currentTarget.value)}/></div>
        <div className="field"><label htmlFor={id+'objective'}>Ce que tu veux savoir faire</label>
          <input id={id+'objective'} maxLength={topicPlanLimits.objectiveMax} placeholder="Expliquer chaque étape à un camarade" value={objective} onChange={event=>setObjective(event.currentTarget.value)}/></div>
      </div>}
      <div className="create-details">
        <div className="field"><label htmlFor={id+'name'}>Nom du cours</label>
          <input id={id+'name'} maxLength={160} value={name} onChange={event=>{setName(event.currentTarget.value);setNameTouched(true);}}/></div>
        <div className="field"><label htmlFor={id+'domain'}>Domaine</label>
          {loadError?<ErrorState retry={()=>{setLoadError('');setAttempt(value=>value+1);}}>{loadError}</ErrorState>:
            <select id={id+'domain'} value={domainChoice} disabled={domains===null} onChange={event=>setDomainChoice(event.currentTarget.value)}>
              {domains===null&&<option value="">Chargement…</option>}
              {domains?.map(domain=><option key={domain.id} value={domain.id}>{domain.name}</option>)}
              <option value="new">+ Nouveau domaine…</option>
            </select>}
          {domainChoice==='new'&&<input aria-label="Nom du nouveau domaine" placeholder="Nom du nouveau domaine" maxLength={160} value={newDomain} onChange={event=>setNewDomain(event.currentTarget.value)}/>}
        </div>
        <div className="field"><label htmlFor={id+'level'}>Niveau</label>
          <select id={id+'level'} value={level} onChange={event=>setLevel(event.currentTarget.value as TargetLevel)}>
            {Object.entries(targetLevels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select></div>
      </div>
      {problem&&<p className="state state-error" role="alert">{problem}</p>}
      <p className="create-consent"><Sparkles aria-hidden="true"/>{kind==='topic'?'Ton sujet et ton objectif seront envoyés à l’IA pour proposer un plan.':
        'Le contenu sera lu puis transmis à l’IA pour proposer un plan.'} Lancer la création vaut accord.{demo?' En mode démonstration, sans IA configurée, le plan est simulé.':''}</p>
      <button type="submit" className="primary big"><BookOpenText aria-hidden="true"/>Créer le cours</button>
    </form>
  </div>;
}
