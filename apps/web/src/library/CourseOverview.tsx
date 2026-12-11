import {Link,useNavigate} from '@tanstack/react-router';
import {Ellipsis,PencilRuler,Play,RotateCcw} from 'lucide-react';
import {useState,type RefObject} from 'react';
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
export function CourseOverview({domain,course,nodes,heading}:{domain:Domain;course:Course;nodes:StructureNode[];heading:RefObject<HTMLHeadingElement|null>}){
  const navigate=useNavigate();
  const [map]=useLoad(loadProgressMap,[course.id]);
  const [notice,setNotice]=useState(takeFlash);
  const research=useFeatureEnabled('/api/enrichments/capability');
  const summary=map.state==='ready'?coursesOf(map.value).find(entry=>entry.courseId===course.id):undefined;
  const modules=orderedChildren(nodes,course.id).filter(node=>node.kind==='module');
  const chapters=modules.flatMap(module=>orderedChildren(nodes,module.id).filter(node=>node.kind==='chapter'));
  const firstSection=(chapterId:string)=>orderedChildren(nodes,chapterId).find(node=>node.kind==='section')?.id;
  const stateOf=(chapterId:string):StarState=>{const entry=summary?.chapters.find(chapter=>chapter.chapterId===chapterId);return entry?chapterState(entry):'todo';};
  const started=summary?.chapters.some(chapter=>chapterState(chapter)!=='todo')??false;
  const next=chapters.find(chapter=>stateOf(chapter.id)!=='done');
  const nextSummary=next?summary?.chapters.find(chapter=>chapter.chapterId===next.id):undefined;
  const target=(next&&(resumeSection(nextSummary)??firstSection(next.id)))??chapters.map(chapter=>firstSection(chapter.id)).find(Boolean);
  const mastered=summary?.summary.mastered??0,total=summary?.summary.notions??0;
  const finished=total>0&&mastered>=total;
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
      <SkyArt seed={course.id} stars={Math.max(total,3)} lit={mastered}/>
      <p>{domain.name} · {targetLevels[course.level]}</p>
      <h1 id="course-reader-title" ref={heading} tabIndex={-1}>{course.name}</h1>
      <p>{total?plural(mastered,'étoile allumée','étoiles allumées')+' sur '+total:'Aucune notion pour l’instant'}{chapters.length?' · '+plural(chapters.length,'chapitre'):''}</p>
      {total>0&&<span className="bar" role="img" aria-label={percent+' % des notions acquises'}><i style={{width:percent+'%'}}/></span>}
      <div className="row-actions">
        {target?<Link to={route} params={{domainId:domain.id,courseId:course.id}} search={{sectionId:target}} className="primary big">
          {finished?<RotateCcw aria-hidden="true"/>:<Play aria-hidden="true"/>}{finished?'Relire le cours':started?'Continuer':'Commencer'}</Link>
          :<Link to="/domains" search={{domainId:domain.id,courseId:course.id}} className="primary big"><PencilRuler aria-hidden="true"/>Préparer le plan</Link>}
        {total>0&&<Link to="/revision" search={{courseId:course.id}} className="secondary">Réviser ce cours</Link>}
      </div>
    </div>
    {notice&&<p className="state state-success" role="status">{notice}</p>}
    <div className="course-columns">
      <nav className="card course-plan-overview" aria-label="Plan du cours">
        <h2>Plan du cours</h2>
        {!modules.length&&<p className="muted">Ce cours n’a pas encore de plan. <Link to="/domains" search={{domainId:domain.id,courseId:course.id}}>Préparer le plan</Link></p>}
        {modules.map(module=><div key={module.id}>
          <h3>{module.name}</h3>
          <ol>{orderedChildren(nodes,module.id).filter(node=>node.kind==='chapter').map(chapter=>{
            const section=firstSection(chapter.id);
            return <li key={chapter.id}><StarDot state={stateOf(chapter.id)} size={30}/>
              {section?<Link to={route} params={{domainId:domain.id,courseId:course.id}} search={{sectionId:section}}>{chapter.name}</Link>:<span>{chapter.name}</span>}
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
