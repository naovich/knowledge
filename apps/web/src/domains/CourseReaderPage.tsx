import {Breadcrumb} from '../ui/Breadcrumb';
import {LearningNotePanel} from './LearningNotePanel';
import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {ArrowLeft,ArrowRight,Sparkles} from 'lucide-react';
import {AssistantPanel} from './AssistantPanel';
import {useFeatureEnabled} from './feature-flags';
import type {NotionIdentity} from './notion-links-model';
import {StarDot} from '../ui/Sky';
import {Link} from '@tanstack/react-router';
import {listDomains,type Domain} from './domain-model';
import {listCourses,type Course} from './course-model';
import {listStructure,orderedChildren,type StructureNode} from './structure-model';
import {ReaderAnnotations,useCourseAnnotations} from './CriticalAnnotations';
import {listNotions,type Notion} from './notion-model';
import {TextBlocks} from './NotionText';
import {LibraryTree} from './LibraryTree';
import {SectionMindMap} from './SectionMindMap';
import {SectionAudio} from './SectionAudio';
import {ChapterBoss} from './ChapterBoss';

/** E16-US09: a link to #chapter-boss lands on the boss once the section has loaded (the anchor does not exist before). */
function scrollToBossOnArrival(node:HTMLDivElement|null){
  if(!node||window.location.hash!=='#chapter-boss'||node.dataset.arrived)return;
  node.dataset.arrived='1';
  requestAnimationFrame(()=>node.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}));
}
import {sourceOriginal} from '../api';
import {passageLabel} from '../ui/wording';
import {CourseOverview} from '../library/CourseOverview';
import {coursesOf,loadProgressMap,useLoad} from '../ui/data';
import './course-reader.css';
import './study.css';

const route='/domains/$domainId/courses/$courseId';
const notionRoute='/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId';
type Plan={domain:Domain;course:Course;nodes:StructureNode[]};
type Section={module:StructureNode;chapter:StructureNode;section:StructureNode};
type Loaded<T>={state:'loading'}|{state:'ready';value:T}|{state:'error';message:string};
const message=(error:unknown)=>error instanceof Error?error.message:'Impossible de charger ce contenu.';

function flatten(nodes:StructureNode[],courseId:string):Section[]{
  return orderedChildren(nodes,courseId).filter(n=>n.kind==='module').flatMap(module=>
    orderedChildren(nodes,module.id).filter(n=>n.kind==='chapter').flatMap(chapter=>
      orderedChildren(nodes,chapter.id).filter(n=>n.kind==='section').map(section=>({module,chapter,section}))));
}

const excerpt=(text:string,limit=400)=>{
  const points=Array.from(text.trim());
  return points.length<=limit?points.join(''):points.slice(0,limit-1).join('').trimEnd()+'…';
};
function StudyCard({notion}:{notion:Notion}){
  const highlights=notion.blocks.flatMap(block=>block.kind==='list'?block.items:[]).filter(point=>point.trim()).slice(0,4);
  const savedBlock=(kind:'example'|'caution')=>notion.blocks.flatMap(block=>
    'text' in block&&block.kind===kind&&block.text.trim()?[block.text.trim()]:[])[0];
  const keyPoint=notion.definition.trim()||notion.explanation.trim(),example=notion.example.trim()||savedBlock('example'),
    caution=notion.caution.trim()||savedBlock('caution');
  return <div className="reader-study-card">
    {keyPoint||highlights.length?<div><h4>Points clés</h4>
      {keyPoint&&<p className="reader-prose">{excerpt(keyPoint)}</p>}
      {!!highlights.length&&<ul>{highlights.map((value,i)=><li key={i}>{excerpt(value,220)}</li>)}</ul>}
    </div>:<p>Aucun point clé enregistré pour cette fiche.</p>}
    {example&&<div><h4>Exemple</h4><p className="reader-prose">{excerpt(example)}</p></div>}
    {caution&&<div><h4>Piège à éviter</h4><p className="reader-prose">{excerpt(caution)}</p></div>}
  </div>;
}

function SectionContent({domainId,courseId,item,focusOnOpen,cardView,onAsk,end}:{domainId:string;courseId:string;item:Section;focusOnOpen:boolean;cardView:boolean;
  onAsk?:(notion:Notion)=>void;end?:ReactNode}){
  const sectionId=item.section.id;
  const [load,setLoad]=useState<Loaded<Notion[]>>({state:'loading'}),[retry,setRetry]=useState(0);
  const title=useRef<HTMLHeadingElement>(null);
  const annotations=useCourseAnnotations(domainId,courseId);
  useEffect(()=>{
    const c=new AbortController();setLoad({state:'loading'});
    listNotions({domainId,courseId,sectionId},c.signal).then(value=>{if(!c.signal.aborted)setLoad({state:'ready',value});})
      .catch(error=>{if(!c.signal.aborted)setLoad({state:'error',message:message(error)});});
    return ()=>c.abort();
  },[domainId,courseId,sectionId,retry]);
  useEffect(()=>{if(focusOnOpen)title.current?.focus();},[sectionId,focusOnOpen]);
  const refs=item.section.origin?.refs??[];
  return <article className="panel lesson-content" aria-labelledby="reader-section">
    <p className="eyebrow">{item.module.name}{item.chapter.name===item.section.name?'':' › '+item.chapter.name}</p>
    <h2 id="reader-section" ref={title} tabIndex={-1}>{item.section.name}</h2>
    {cardView&&<p>Fiches : extraits des notions enregistrées, sans génération automatique.</p>}
    {item.section.description&&<p className="reader-prose">{item.section.description}</p>}
    {load.state==='loading'&&<p role="status">Chargement des notions…</p>}
    {load.state==='error'&&<div role="alert"><p>{load.message}</p><button type="button" onClick={()=>setRetry(x=>x+1)}>Réessayer</button></div>}
    {load.state==='ready'&&(load.value.length===0?<div className="reader-empty"><p>Aucune notion n’est enregistrée dans cette section.</p>
      <Link to={route} params={{domainId,courseId}} search={{}} className="secondary">Compléter depuis la page du cours</Link></div>:load.value.map(notion=><section key={notion.id} className="reader-notion" aria-label={notion.name}>
      <h3>{notion.title||notion.name}</h3>
      {!cardView&&![notion.definition,notion.explanation,notion.example,notion.caution].some(text=>text.trim())&&!notion.blocks.length&&<p>Le contenu de cette notion est encore vide.</p>}
      {cardView?<StudyCard notion={notion}/>:<TextBlocks notion={notion}/>}
      <ReaderAnnotations annotations={annotations.filter(item=>item.target.kind==='notion'&&item.target.notionId===notion.id&&item.target.sectionId===sectionId)}/>
      <div className="reader-notion-actions">
        <Link to={notionRoute} params={{domainId,courseId,sectionId,notionId:notion.id}}>Ouvrir la fiche « {notion.name} »</Link>
        {onAsk&&<button type="button" className="ghost" onClick={()=>onAsk(notion)} aria-label={'Demander à l’assistant sur « '+notion.name+' »'}>
          <Sparkles aria-hidden="true"/>Demander à l’assistant</button>}
      </div>
    </section>))}
    {load.state==='ready'&&end}
    {load.state==='ready'&&!cardView&&<SectionAudio key={JSON.stringify([domainId,courseId,sectionId])} name={item.section.name} description={item.section.description??''} notions={load.value}/>}
    <div className="reader-extras">
      <LearningNotePanel scope={{domainId,courseId,sectionId}} title={item.section.name} label="Note personnelle de la section"/>
      {!!refs.length&&<details className="reader-sources"><summary>Sources de la section ({refs.length})</summary><ul aria-label="Passages sources de la section">{refs.map((ref,i)=>{
      const label=ref.sourceName+(ref.page?' · page '+ref.page:'')+' · '+passageLabel(ref.blockId,undefined,false);
      return <li key={i}>{ref.preparedVersion?
        <Link to="/sources/$sourceId" params={{sourceId:ref.sourceId}}
          search={{domainId,courseId,block:ref.blockId,version:ref.preparedVersion}}>{label}</Link>:
        <a href={sourceOriginal(ref.sourceId,ref.page)} target="_blank" rel="noopener noreferrer">{label}</a>}</li>;
    })}</ul></details>}
    </div>
  </article>;
}

export function CourseReaderPage({domainId,courseId,sectionId,mode}:{domainId:string;courseId:string;sectionId?:string;mode?:'focus'|'tree'|'card'|'mind-map'}){
  const [load,setLoad]=useState<Loaded<Plan>>({state:'loading'}),[retry,setRetry]=useState(0);
  useEffect(()=>{
    const c=new AbortController();setLoad({state:'loading'});
    void (async()=>{
      const [domains,courses]=await Promise.all([listDomains(c.signal),listCourses(domainId,c.signal)]);
      const domain=domains.find(d=>d.id===domainId),course=courses.find(d=>d.id===courseId);
      if(!domain||!course)throw Error('Ce cours n’existe pas dans ce domaine.');
      const nodes=await listStructure(domainId,courseId,c.signal);
      if(!c.signal.aborted)setLoad({state:'ready',value:{domain,course,nodes}});
    })().catch(error=>{if(!c.signal.aborted)setLoad({state:'error',message:message(error)});});
    return ()=>c.abort();
  },[domainId,courseId,retry]);
  const plan=load.state==='ready'?load.value:null;
  /** Reads the plan again without going back to the loading screen (the AI just wrote a chapter). */
  const refreshPlan=async()=>{
    const nodes=await listStructure(domainId,courseId,new AbortController().signal);
    setLoad(current=>current.state==='ready'&&current.value.course.id===courseId?{state:'ready',value:{...current.value,nodes}}:current);
    reloadProgress();
  };
  const [progress,reloadProgress]=useLoad(loadProgressMap,[domainId,courseId]);
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(plan&&!sectionId)heading.current?.focus();},[plan,sectionId]);
  const sections=plan?flatten(plan.nodes,courseId):[];
  const sectionsOf=(chapterId:string)=>plan?orderedChildren(plan.nodes,chapterId).filter(node=>node.kind==='section'):[];
  const active=sectionId?sections.find(item=>item.section.id===sectionId):sections[0];
  const index=active?sections.indexOf(active):-1;
  const focused=mode==='focus',treeView=mode==='tree',cardView=mode==='card',mindMap=mode==='mind-map',focusSection=active?.section.id??sectionId;
  const previousMode=useRef<typeof mode>(undefined);
  useEffect(()=>{
    // Both entry and exit replace the main link; move focus to the visible course title.
    if(plan&&previousMode.current!==mode){previousMode.current=mode;heading.current?.focus();}
  },[mode,plan]);
  const tutorEnabled=useFeatureEnabled('/api/tutor'),bossEnabled=useFeatureEnabled('/api/chapter-boss');
  const [asking,setAsking]=useState<{identity:NotionIdentity;name:string;open:boolean}|null>(null);
  const closeAssistant=useCallback(()=>setAsking(current=>current&&{...current,open:false}),[]);
  useEffect(()=>{setAsking(null);},[sectionId,mode]);
  if(plan&&!sectionId&&!mode)return <CourseOverview domain={plan.domain} course={plan.course} nodes={plan.nodes} heading={heading} onChanged={refreshPlan}/>;
  const views:Array<{mode:typeof mode;label:string;needsSection?:boolean}>=[
    {mode:undefined,label:'Lecture'},{mode:'focus',label:'Focus',needsSection:true},{mode:'card',label:'Fiche',needsSection:true},
    {mode:'mind-map',label:'Carte mentale'},{mode:'tree',label:'Arbre'}];
  const current=views.find(view=>view.mode===mode)??views[0]!;
  const last=active?sections.filter(item=>item.chapter.id===active.chapter.id).at(-1)===active:false;
  // No exercise or boss on an empty chapter: there is nothing to be asked about yet.
  const chapterNotions=progress.state==='ready'?coursesOf(progress.value).find(entry=>entry.courseId===courseId)?.chapters
    .find(chapter=>chapter.chapterId===active?.chapter.id)?.summary.notions:undefined;
  const playable=chapterNotions!==0;
  const following=index>=0?sections[index+1]:undefined;
  const end=active&&!focused?<section className="section-end" aria-label="Fin de la section">
    <p className="section-end-title"><StarDot state="done" size={24} label={false}/>Fin de « {active.section.name} »</p>
    <div className="row wrap">
      {following&&<Link className="primary" to={route} params={{domainId,courseId}} search={{sectionId:following.section.id,mode}}>
        Continuer : {following.section.name}<ArrowRight aria-hidden="true"/></Link>}
      {playable&&<Link className="secondary" to="/revision" search={{courseId}}>S’exercer sur ce cours</Link>}
      {last&&playable&&bossEnabled&&<a className="secondary" href="#chapter-boss">Affronter le boss du chapitre</a>}
    </div>
  </section>:null;
  return <section className={'course-reader'+(focused?' course-reader-focus':'')} aria-labelledby="course-reader-title">
    {plan&&<Breadcrumb items={[{label:'Bibliothèque'},{label:plan.domain.name,domainId},
      ...(active?[{label:plan.course.name,domainId,courseId},{label:active.chapter.name}]:[{label:plan.course.name}])]}/>}
    <div className="reader-toolbar">
      {focused?<Link to={route} params={{domainId,courseId}} search={{sectionId:focusSection}}>Quitter le mode focus</Link>:<>
        <Link to={route} params={{domainId,courseId}} search={{}}><ArrowLeft aria-hidden="true"/>Retour au cours</Link>
        {plan&&<nav className="reader-views" aria-label="Affichage">
          <span className="reader-views-label" aria-hidden="true">Affichage</span>
          {views.filter(view=>!view.needsSection||active).map(view=><Link key={view.label} to={route} params={{domainId,courseId}}
            search={{sectionId:focusSection,mode:view.mode}} aria-current={view===current?'page':undefined}>{view.label}</Link>)}
        </nav>}
        {plan&&<Link className="secondary" to="/revision" search={{courseId}}>Réviser ce cours</Link>}
      </>}
    </div>
    <h1 id="course-reader-title" ref={heading} tabIndex={-1} className={plan&&!treeView?'reader-course-title':undefined}>{plan?.course.name??'Lire un cours'}</h1>
    {load.state==='loading'&&<p role="status">Chargement du cours…</p>}
    {load.state==='error'&&<div role="alert"><p>{load.message}</p><button type="button" onClick={()=>setRetry(x=>x+1)}>Réessayer</button></div>}
    {plan&&<>
      {treeView?<LibraryTree domains={[plan.domain]} courseRoot={{domain:plan.domain,course:plan.course}}/>:
      !sections.length?<p role="status">{mindMap?'Aucune section de ce cours à représenter sur la carte mentale.':'Ce cours ne contient encore aucune section à lire.'}</p>:<div className={focused?'reader-focus-content':'reader-columns'}>
        {!focused&&<nav className="panel reader-plan" aria-label="Plan du cours">
          <h2>Plan du cours</h2>
          {orderedChildren(plan.nodes,courseId).filter(node=>node.kind==='module').map(module=><section key={module.id}>
            <h3>{module.name}</h3>
            {orderedChildren(plan.nodes,module.id).filter(node=>node.kind==='chapter').map(chapter=><div key={chapter.id}>
              {/* A chapter whose only section has its own name is shown once, as the link. */}
              {!(sectionsOf(chapter.id).length===1&&sectionsOf(chapter.id)[0]!.name===chapter.name)&&<h4>{chapter.name}</h4>}
              <ul>{sectionsOf(chapter.id).map(section=><li key={section.id}>
                <Link to={route} params={{domainId,courseId}} search={{sectionId:section.id,mode}}
                  aria-current={section.id===active?.section.id?'location':undefined}>{section.name}</Link>
              </li>)}</ul>
            </div>)}
          </section>)}
        </nav>}
        <div className="reader-main">
          {active?(mindMap?<SectionMindMap key={JSON.stringify([domainId,courseId,active.section.id])}
            domainId={domainId} courseId={courseId} courseName={plan.course.name} moduleName={active.module.name} chapterName={active.chapter.name} section={active.section} focusOnOpen={!!sectionId}/>:
            <SectionContent key={active.section.id} domainId={domainId} courseId={courseId} item={active} focusOnOpen={!!sectionId} cardView={cardView}
              onAsk={tutorEnabled&&!focused?notion=>setAsking({identity:{domainId,courseId,sectionId:active.section.id,notionId:notion.id},name:notion.title||notion.name,open:true}):undefined}
              end={end}/>):
            <div role="alert"><p>Cette section ne se trouve pas dans ce cours.</p><Link to={route} params={{domainId,courseId}} search={{sectionId:sections[0]?.section.id,mode}}>Reprendre au début</Link></div>}
          {active&&<nav aria-label="Continuer la lecture" className="revision-actions">
            {index>0&&<Link to={route} params={{domainId,courseId}} search={{sectionId:sections[index-1]!.section.id,mode}}>Section précédente</Link>}
            {index+1<sections.length&&<Link to={route} params={{domainId,courseId}} search={{sectionId:sections[index+1]!.section.id,mode}}>Section suivante</Link>}
          </nav>}
          {active&&playable&&!focused&&!mindMap&&<div id="chapter-boss" ref={scrollToBossOnArrival}><ChapterBoss key={active.chapter.id} domainId={domainId} courseId={courseId} chapter={active.chapter}/></div>}
        </div>
      </div>}
      {!focused&&!treeView&&<div className="reader-extras"><LearningNotePanel scope={{domainId,courseId}} title={plan.course.name} label="Note personnelle du cours"/></div>}
    </>}
    {asking&&<AssistantPanel key={asking.identity.notionId} identity={asking.identity} notionName={asking.name} open={asking.open} onClose={closeAssistant}/>}
  </section>;
}
