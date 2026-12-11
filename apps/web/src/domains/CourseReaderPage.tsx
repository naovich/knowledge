import {Breadcrumb} from '../ui/Breadcrumb';
import {LearningNotePanel} from './LearningNotePanel';
import {useEffect,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {listDomains,type Domain} from './domain-model';
import {listCourses,targetLevels,type Course} from './course-model';
import {listStructure,orderedChildren,type StructureNode} from './structure-model';
import {ReaderAnnotations,useCourseAnnotations} from './CriticalAnnotations';
import {listNotions,safeSourceUrl,sourceLabels,type Notion} from './notion-model';
import {LibraryTree} from './LibraryTree';
import {SectionMindMap} from './SectionMindMap';
import {SectionAudio} from './SectionAudio';
import {ChapterBoss} from './ChapterBoss';
import {sourceOriginal} from '../api';
import {passageLabel} from '../ui/wording';
import {CourseOverview} from '../library/CourseOverview';
import './course-reader.css';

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

function TextBlocks({notion}:{notion:Notion}){
  return <>
    {([['Définition',notion.definition],['Explication',notion.explanation],['Exemple',notion.example],['Point d’attention',notion.caution]] as const)
      .map(([label,value])=>value.trim()&&<div key={label}><h4>{label}</h4><p className="reader-prose">{value}</p></div>)}
    {notion.blocks.map((block,i)=>{
      if(block.kind==='list')return <ul key={i}>{block.items.map((item,j)=><li key={j}>{item}</li>)}</ul>;
      if(block.kind==='heading'||block.kind==='subheading')return <h4 key={i}>{block.text}</h4>;
      if(block.kind==='quote')return <blockquote key={i}>{block.text}</blockquote>;
      return <p key={i} className="reader-prose">{block.kind==='caution'&&<strong>Attention : </strong>}{block.text}</p>;
    })}
    {!!notion.sources.length&&<div><h4>Sources de la notion</h4><ul>{notion.sources.map((source,i)=>{
      const url=source.url?safeSourceUrl(source.url):undefined;
      return <li key={i}>{sourceLabels[source.kind]} : {url?<a href={url} target="_blank" rel="noopener noreferrer">{source.label}</a>:source.label}
        {source.locator?' · '+source.locator:''}</li>;
    })}</ul></div>}
  </>;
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

function SectionContent({domainId,courseId,item,focusOnOpen,cardView}:{domainId:string;courseId:string;item:Section;focusOnOpen:boolean;cardView:boolean}){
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
    <p>{item.module.name} › {item.chapter.name}</p>
    <h2 id="reader-section" ref={title} tabIndex={-1}>{item.section.name}</h2>
    <LearningNotePanel scope={{domainId,courseId,sectionId}} title={item.section.name} label="Note personnelle de la section"/>
    {cardView&&<p>Fiches : extraits des notions enregistrées, sans génération automatique.</p>}
    {item.section.description&&<p className="reader-prose">{item.section.description}</p>}
    {!!refs.length&&<ul aria-label="Passages sources de la section">{refs.map((ref,i)=>{
      const label=ref.sourceName+(ref.page?' · page '+ref.page:'')+' · '+passageLabel(ref.blockId,undefined,false);
      return <li key={i}>{ref.preparedVersion?
        <Link to="/sources/$sourceId" params={{sourceId:ref.sourceId}}
          search={{domainId,courseId,block:ref.blockId,version:ref.preparedVersion}}>{label}</Link>:
        <a href={sourceOriginal(ref.sourceId,ref.page)} target="_blank" rel="noopener noreferrer">{label}</a>}</li>;
    })}</ul>}
    {load.state==='loading'&&<p role="status">Chargement des notions…</p>}
    {load.state==='error'&&<div role="alert"><p>{load.message}</p><button type="button" onClick={()=>setRetry(x=>x+1)}>Réessayer</button></div>}
    {load.state==='ready'&&!cardView&&<SectionAudio key={JSON.stringify([domainId,courseId,sectionId])} name={item.section.name} description={item.section.description??''} notions={load.value}/>}
    {load.state==='ready'&&(load.value.length===0?<p>Aucune notion n’est enregistrée dans cette section.</p>:load.value.map(notion=><section key={notion.id} className="reader-notion" aria-label={notion.name}>
      <h3>{notion.title||notion.name}</h3>
      {!cardView&&![notion.definition,notion.explanation,notion.example,notion.caution].some(text=>text.trim())&&!notion.blocks.length&&<p>Le contenu de cette notion est encore vide.</p>}
      {cardView?<StudyCard notion={notion}/>:<TextBlocks notion={notion}/>}
      <ReaderAnnotations annotations={annotations.filter(item=>item.target.kind==='notion'&&item.target.notionId===notion.id&&item.target.sectionId===sectionId)}/>
      <Link to={notionRoute} params={{domainId,courseId,sectionId,notionId:notion.id}}>Ouvrir la fiche « {notion.name} »</Link>
    </section>))}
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
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(plan&&!sectionId)heading.current?.focus();},[plan,sectionId]);
  const sections=plan?flatten(plan.nodes,courseId):[];
  const active=sectionId?sections.find(item=>item.section.id===sectionId):sections[0];
  const index=active?sections.indexOf(active):-1;
  const focused=mode==='focus',treeView=mode==='tree',cardView=mode==='card',mindMap=mode==='mind-map',focusSection=active?.section.id??sectionId;
  const previousMode=useRef<typeof mode>(undefined);
  useEffect(()=>{
    // Both entry and exit replace the main link; move focus to the visible course title.
    if(plan&&previousMode.current!==mode){previousMode.current=mode;heading.current?.focus();}
  },[mode,plan]);
  if(plan&&!sectionId&&!mode)return <CourseOverview domain={plan.domain} course={plan.course} nodes={plan.nodes} heading={heading}/>;
  return <section className={'course-reader'+(focused?' course-reader-focus':'')} aria-labelledby="course-reader-title">
    {plan&&<Breadcrumb items={[{label:'Bibliothèque'},{label:plan.domain.name,domainId},
      ...(active?[{label:plan.course.name,domainId,courseId},{label:active.chapter.name}]:[{label:plan.course.name}])]}/>}
    <div className="revision-actions">
      {focused||treeView||cardView||mindMap?<Link to={route} params={{domainId,courseId}} search={{sectionId:focusSection}}>
        {focused?'Quitter le mode focus':'Revenir à la lecture'}
      </Link>:<Link to={route} params={{domainId,courseId}} search={{}}>Retour au cours</Link>}
      {!focused&&plan&&<Link to="/revision" search={{courseId}}>Réviser ce cours</Link>}
      {!focused&&!treeView&&!cardView&&!mindMap&&active&&<Link to={route} params={{domainId,courseId}} search={{sectionId:focusSection,mode:'focus'}}>Apprendre en mode focus</Link>}
      {!focused&&!treeView&&!cardView&&!mindMap&&plan&&<Link to={route} params={{domainId,courseId}} search={{sectionId:focusSection,mode:'tree'}}>Consulter l’arbre de connaissance</Link>}
      {!focused&&!treeView&&!cardView&&!mindMap&&active&&<Link to={route} params={{domainId,courseId}} search={{sectionId:focusSection,mode:'card'}}>Consulter en mode fiche</Link>}
      {!focused&&!treeView&&!cardView&&!mindMap&&plan&&<Link to={route} params={{domainId,courseId}} search={{sectionId:focusSection,mode:'mind-map'}}>Consulter la carte mentale</Link>}
    </div>
    <h1 id="course-reader-title" ref={heading} tabIndex={-1}>{plan?.course.name??'Lire un cours'}</h1>
    {load.state==='loading'&&<p role="status">Chargement du cours…</p>}
    {load.state==='error'&&<div role="alert"><p>{load.message}</p><button type="button" onClick={()=>setRetry(x=>x+1)}>Réessayer</button></div>}
    {plan&&<>
      <p>{plan.domain.name} · Niveau cible : {targetLevels[plan.course.level]}</p>
      {!focused&&!treeView&&plan.course.description&&<p>{plan.course.description}</p>}
      {!focused&&!treeView&&plan.course.goal&&<p><strong>Objectif :</strong> {plan.course.goal}</p>}
      {!focused&&!treeView&&<LearningNotePanel scope={{domainId,courseId}} title={plan.course.name} label="Note personnelle du cours"/>}
      {treeView?<LibraryTree domains={[plan.domain]} courseRoot={{domain:plan.domain,course:plan.course}}/>:
      !sections.length?<p role="status">{mindMap?'Aucune section de ce cours à représenter sur la carte mentale.':'Ce cours ne contient encore aucune section à lire.'}</p>:<div className={focused?'reader-focus-content':'reader-columns'}>
        {!focused&&<nav className="panel reader-plan" aria-label="Plan du cours">
          <h2>Plan du cours</h2>
          {orderedChildren(plan.nodes,courseId).filter(node=>node.kind==='module').map(module=><section key={module.id}>
            <h3>{module.name}</h3>
            {orderedChildren(plan.nodes,module.id).filter(node=>node.kind==='chapter').map(chapter=><div key={chapter.id}>
              <h4>{chapter.name}</h4>
              <ul>{orderedChildren(plan.nodes,chapter.id).filter(node=>node.kind==='section').map(section=><li key={section.id}>
                <Link to={route} params={{domainId,courseId}} search={{sectionId:section.id,mode}}
                  aria-current={section.id===active?.section.id?'location':undefined}>{section.name}</Link>
              </li>)}</ul>
            </div>)}
          </section>)}
        </nav>}
        <div>
          {active?(mindMap?<SectionMindMap key={JSON.stringify([domainId,courseId,active.section.id])}
            domainId={domainId} courseId={courseId} courseName={plan.course.name} moduleName={active.module.name} chapterName={active.chapter.name} section={active.section} focusOnOpen={!!sectionId}/>:
            <SectionContent key={active.section.id} domainId={domainId} courseId={courseId} item={active} focusOnOpen={!!sectionId} cardView={cardView}/>):
            <div role="alert"><p>Cette section ne se trouve pas dans ce cours.</p><Link to={route} params={{domainId,courseId}} search={{sectionId:sections[0]?.section.id,mode}}>Reprendre au début</Link></div>}
          {active&&<nav aria-label="Continuer la lecture" className="revision-actions">
            {index>0&&<Link to={route} params={{domainId,courseId}} search={{sectionId:sections[index-1]!.section.id,mode}}>Section précédente</Link>}
            {index+1<sections.length&&<Link to={route} params={{domainId,courseId}} search={{sectionId:sections[index+1]!.section.id,mode}}>Section suivante</Link>}
          </nav>}
          {active&&!focused&&!mindMap&&<ChapterBoss key={active.chapter.id} domainId={domainId} courseId={courseId} chapter={active.chapter}/>}
        </div>
      </div>}
    </>}
  </section>;
}
