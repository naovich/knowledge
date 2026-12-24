import {Link,useNavigate} from '@tanstack/react-router';
import {Ellipsis,PencilRuler,Play,RotateCcw,Sparkles,Square} from 'lucide-react';
import {useEffect,useRef,useState,type RefObject} from 'react';
import {takeFirstChapter,useCourseWriting} from './course-writing';
import {setFlash,takeFlash} from './library-model';
import {TargetSourceAttachments} from '../SourceAttachments';
import {getCourse,targetLevels,type Course} from '../domains/course-model';
import {affectedText,deleteCourse,descendants} from '../domains/delete-model';
import {DeleteElement} from '../domains/DeleteElement';
import type {Domain} from '../domains/domain-model';
import {LearningNotePanel} from '../domains/LearningNotePanel';
import {Enrichments} from '../domains/Enrichments';
import {useFeatureEnabled} from '../domains/feature-flags';
import {MoveCourse} from '../domains/MoveCourse';
import {orderedChildren,readStructureSnapshot,type StructureNode} from '../domains/structure-model';
import {ContentTags} from '../domains/TagPanels';
import {Breadcrumb} from '../ui/Breadcrumb';
import {SkyArt,StarDot,type StarState} from '../ui/Sky';
import {chapterState,coursesOf,loadProgressMap,plural,resumeSection,useLoad} from '../ui/data';
import './library.css';

const route='/domains/$domainId/courses/$courseId';
/** E16-US06: the course page. Plan, progress and sources first, one main action, everything else under « Plus ». */
export function CourseOverview({domain,course,nodes,heading,onChanged}:{domain:Domain;course:Course;nodes:StructureNode[];heading:RefObject<HTMLHeadingElement|null>;
  onChanged:()=>Promise<void>}){
  const navigate=useNavigate();
  const [loadedMap,reloadMap]=useLoad(loadProgressMap,[course.id]);
  // While the AI writes, the page keeps the last known progress instead of blinking back to « aucune notion ».
  const lastMap=useRef(loadedMap);
  if(loadedMap.state!=='loading')lastMap.current=loadedMap;
  const map=loadedMap.state==='loading'?lastMap.current:loadedMap;
  const writing=useCourseWriting(domain.id,course.id,async()=>{await onChanged();reloadMap();});
  const [notice,setNotice]=useState(takeFlash);
  const research=useFeatureEnabled('/api/enrichments/capability');
  const summary=map.state==='ready'?coursesOf(map.value).find(entry=>entry.courseId===course.id):undefined;
  const modules=orderedChildren(nodes,course.id).filter(node=>node.kind==='module');
  const chapters=modules.flatMap(module=>orderedChildren(nodes,module.id).filter(node=>node.kind==='chapter'));
  const chapterOf=(chapterId:string)=>summary?.chapters.find(chapter=>chapter.chapterId===chapterId);
  /** The first section with something to read, else the first section. */
  const firstSection=(chapterId:string)=>{
    const sections=orderedChildren(nodes,chapterId).filter(node=>node.kind==='section'),filled=new Set(chapterOf(chapterId)?.notions.map(notion=>notion.sectionId));
    return (sections.find(section=>filled.has(section.id))??sections[0])?.id;
  };
  const stateOf=(chapterId:string):StarState=>{const entry=chapterOf(chapterId);return entry?chapterState(entry):'todo';};
  const started=summary?.chapters.some(chapter=>chapterState(chapter)!=='todo')??false;
  const next=chapters.find(chapter=>stateOf(chapter.id)!=='done');
  const nextSummary=next?summary?.chapters.find(chapter=>chapter.chapterId===next.id):undefined;
  const target=(next&&(resumeSection(nextSummary)??firstSection(next.id)))??chapters.map(chapter=>firstSection(chapter.id)).find(Boolean);
  const mastered=summary?.summary.mastered??0,total=summary?.summary.notions??0;
  const finished=total>0&&mastered>=total;
  // Chapters that still miss lessons. A chapter without any notion is « à écrire », the others are « à compléter ».
  const toWrite=chapters.filter(chapter=>(writing.missing.get(chapter.id)??0)>0);
  const isEmpty=(chapterId:string)=>map.state==='ready'&&!(chapterOf(chapterId)?.summary.notions);
  const busyChapter=chapters.find(chapter=>chapter.id===writing.current);
  const writingReady=writing.enabled&&map.state==='ready',firstToWrite=toWrite[0]?.id,startWriting=writing.write;
  const toWriteIds=toWrite.map(chapter=>chapter.id).join(' ');
  useEffect(()=>{
    if(!writingReady||!toWriteIds)return;
    // Only a chapter the creation just added: one the learner already had is never written without a click.
    const before=takeFirstChapter(course.id),added=before&&toWriteIds.split(' ').find(id=>!before.includes(id));
    if(added)void startWriting([added]);
  },[writingReady,toWriteIds,course.id,startWriting]);
  const percent=total?Math.round(mastered/total*100):0;
  return <section className="course-reader course-page" aria-labelledby="course-reader-title">
    <div className="row between wrap course-top">
      <Breadcrumb items={[{label:'Bibliothèque'},{label:domain.name,domainId:domain.id},{label:course.name}]}/>
      <details className="course-more">
        <summary><Ellipsis aria-hidden="true"/>Plus</summary>
        <div className="course-more-panel">
          <Link to="/domains" search={{domainId:domain.id,courseId:course.id}} className="secondary"><PencilRuler aria-hidden="true"/>Modifier le cours et son plan</Link>
          <MoveCourse domainId={domain.id} course={course} disabled={false} onMoved={(moved,destination)=>{
            setFlash('Cours « '+moved.name+' » déplacé vers le domaine « '+destination+' ».');
            void navigate({to:route,params:{domainId:moved.domainId,courseId:moved.id},search:{}});
          }}/>
          <ContentTags target={{kind:'course',id:course.id,domainId:domain.id,label:course.name}} names={{courses:{[course.id]:course.name},domains:{[domain.id]:domain.name}}}/>
          <DeleteElement label={'le cours « '+course.name+' »'} disabled={false}
            check={async signal=>{
              const [fresh,snapshot]=await Promise.all([getCourse(domain.id,course.id,signal),readStructureSnapshot(domain.id,course.id,signal)]);
              return {course:fresh,nodes:snapshot.nodes,structureRevision:snapshot.structureRevision};
            }}
            describe={({nodes:fresh})=>{const counts=descendants(fresh,course.id);return counts.modules?'toute sa structure ('+affectedText(counts,true)+')':'';}}
            remove={({course:fresh,structureRevision},signal)=>deleteCourse(domain.id,fresh.id,fresh.revision,structureRevision,signal)}
            onDeleted={()=>void navigate({to:'/bibliotheque'})}/>
        </div>
      </details>
    </div>
    <div className="sky hero course-hero">
      <SkyArt seed={course.id} stars={Math.max(total,3)} lit={mastered} aside/>
      <p>{domain.name} · {targetLevels[course.level]}</p>
      <h1 id="course-reader-title" ref={heading} tabIndex={-1}>{course.name}</h1>
      <p>{total?plural(mastered,'étoile allumée','étoiles allumées')+' sur '+total:'Aucune notion pour l’instant'}{chapters.length?' · '+plural(chapters.length,'chapitre'):''}</p>
      {total>0&&<span className="bar" role="img" aria-label={percent+' % des notions acquises'}><i style={{width:percent+'%'}}/></span>}
      <div className="row-actions">
        {target&&!(map.state==='ready'&&total===0)?<Link to={route} params={{domainId:domain.id,courseId:course.id}} search={{sectionId:target}} className="primary big">
          {finished?<RotateCcw aria-hidden="true"/>:<Play aria-hidden="true"/>}{finished?'Relire le cours':started?'Continuer':'Commencer'}</Link>
          :writing.enabled&&firstToWrite?<button type="button" className="primary big" disabled={writing.current!==null} onClick={()=>void writing.write([firstToWrite])}>
            <Sparkles aria-hidden="true"/>{writing.current?'Écriture en cours…':'Écrire le premier chapitre'}</button>
          :<Link to="/domains" search={{domainId:domain.id,courseId:course.id}} className="primary big"><PencilRuler aria-hidden="true"/>{chapters.length?'Ajouter des notions':'Préparer le plan'}</Link>}
        {total>0&&<Link to="/revision" search={{courseId:course.id}} className="secondary">Réviser ce cours</Link>}
      </div>
    </div>
    {notice&&<p className="state state-success" role="status">{notice}</p>}
    <div className="course-columns">
      <nav className="card course-plan-overview" aria-label="Plan du cours">
        <h2>Plan du cours</h2>
        {writing.enabled&&(toWrite.length>0||writing.current)&&<div className="course-writing">
          {busyChapter?<>
            <p role="status"><Sparkles aria-hidden="true"/> L’IA écrit « {busyChapter.name} »{writing.total>1?' ('+(writing.done+1)+' sur '+writing.total+')':''}. Compte environ une minute par chapitre, et reste sur cette page.</p>
            <button type="button" className="secondary" onClick={writing.stop}><Square aria-hidden="true"/>Arrêter</button>
          </>:<>
            <p>{toWrite.length>1?toWrite.length+' chapitres sont à écrire ou à compléter':'Un chapitre est à écrire ou à compléter'} : l’IA y ajoute des explications et des exemples, sans toucher à tes textes. À relire, comme tout contenu d’IA.</p>
            {toWrite.length>1&&<button type="button" className="secondary" onClick={()=>void writing.write(toWrite.map(chapter=>chapter.id))}><Sparkles aria-hidden="true"/>Tout écrire</button>}
          </>}
        </div>}
        {writing.error&&<p className="state state-error" role="alert">{writing.error}</p>}
        {!modules.length&&<p className="muted">Ce cours n’a pas encore de plan. <Link to="/domains" search={{domainId:domain.id,courseId:course.id}}>Préparer le plan</Link></p>}
        {modules.map(module=><div key={module.id}>
          <h3>{module.name}</h3>
          <ol>{orderedChildren(nodes,module.id).filter(node=>node.kind==='chapter').map(chapter=>{
            const section=firstSection(chapter.id);
            return <li key={chapter.id}><StarDot state={stateOf(chapter.id)} size={30}/>
              {section?<Link to={route} params={{domainId:domain.id,courseId:course.id}} search={{sectionId:section}}>{chapter.name}</Link>:<span>{chapter.name}</span>}
              {writing.enabled&&(writing.missing.get(chapter.id)??0)>0&&(writing.current===chapter.id
                ?<span className="muted course-write">Écriture…</span>
                :<button type="button" className="ghost course-write" disabled={writing.current!==null} onClick={()=>void writing.write([chapter.id])}
                  aria-label={(isEmpty(chapter.id)?'Écrire':'Compléter')+' le chapitre « '+chapter.name+' » avec l’IA'}><Sparkles aria-hidden="true"/>{isEmpty(chapter.id)?'Écrire':'Compléter'}</button>)}
            </li>;
          })}</ol>
        </div>)}
      </nav>
      <div className="page">
        {(course.description||course.goal)&&<div className="card">
          {course.description&&<p>{course.description}</p>}
          {course.goal&&<p><strong>Objectif :</strong> {course.goal}</p>}
        </div>}
        <div className="card"><TargetSourceAttachments target={{kind:'course',id:course.id,domainId:domain.id}} label={course.name} defaultOpen/></div>
        <div className="card"><LearningNotePanel scope={{domainId:domain.id,courseId:course.id}} title={course.name} label="Note personnelle du cours"/></div>
        {research&&<details className="card course-research">
          <summary>Chercher des compléments avec l’IA</summary>
          <p className="muted">Lance une recherche ou programme-la : les résultats arrivent dans <Link to="/propositions">Propositions</Link>.</p>
          <Enrichments target={{kind:'course',domainId:domain.id,courseId:course.id}} label={course.name}/>
        </details>}
      </div>
    </div>
  </section>;
}
