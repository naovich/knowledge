import {useCallback,useEffect,useState,type ReactNode} from 'react';
import {Link,useNavigate} from '@tanstack/react-router';
import {ArrowRightLeft,BookOpen,FileText,FileUp,ListTree,RotateCcw,Settings,Sparkles,Tags as TagsIcon,Wand2} from 'lucide-react';
import {Breadcrumb} from '../ui/Breadcrumb';
import {SkyArt} from '../ui/Sky';
import {DangerZone,Tabs,ToolCard,type TabItem} from '../ui/Workshop';
import {useLoad} from '../ui/data';
import {ErrorState,LoadingState} from '../ui/States';
import {TargetSourceAttachments} from '../SourceAttachments';
import {listDomains} from './domain-model';
import {getCourse,targetLevels,type Course} from './course-model';
import {HierarchyEditor} from './HierarchyEditor';
import type {EditableElement} from './element-edit-model';
import {ContentTags} from './TagPanels';
import {Enrichments} from './Enrichments';
import {CourseStructurePanel} from './CourseStructurePanel';
import {CoursePlanPanel} from './CoursePlanPanel';
import {MoveCourse} from './MoveCourse';
import {DeleteElement} from './DeleteElement';
import {affectedText,deleteCourse,descendants} from './delete-model';
import {readStructureSnapshot} from './structure-model';
import {CourseMasteryProgress} from './MasteryProgress';
import {LibraryReviewAttention} from './LibraryReviewAttention';
import {workshopTabs,type WorkshopTab} from './workshop-tabs';

const tabItems:readonly TabItem<WorkshopTab>[]=[
  {id:'plan',label:'Plan',icon:ListTree},{id:'sources',label:'Documents',icon:FileText},{id:'ia',label:'IA',icon:Sparkles},
  {id:'infos',label:'Infos et tags',icon:TagsIcon},{id:'parametres',label:'Paramètres',icon:Settings},
];

/** E16-US13: the course workshop. Editing a course shows only that course, under its sky, with one tab per kind of work. */
export function CourseWorkshop({domainId,courseId,tab,focusNodeId,planSourceId,onNotice}:{
  domainId:string;courseId:string;tab:WorkshopTab;focusNodeId?:string;planSourceId?:string;onNotice:(text:string,at:string)=>void;
}){
  const navigate=useNavigate();
  const [load,retry]=useLoad(async signal=>{
    const [course,domains]=await Promise.all([getCourse(domainId,courseId,signal),listDomains(signal)]);
    return {course,domainName:domains.find(domain=>domain.id===domainId)?.name??'Domaine'};
  },[domainId,courseId]);
  const [course,setCourse]=useState<Course|null>(null);
  useEffect(()=>{setCourse(load.state==='ready'?load.value.course:null);},[load]);
  // Tabs already opened stay mounted (hidden), so a plan draft or a search survives a tab switch.
  const [visited,setVisited]=useState<ReadonlySet<WorkshopTab>>(()=>new Set([tab]));
  useEffect(()=>{setVisited(current=>current.has(tab)?current:new Set([...current,tab]));},[tab]);
  const [editing,setEditing]=useState(false);
  const [planning,setPlanning]=useState(Boolean(planSourceId)),[planned,setPlanned]=useState(Boolean(planSourceId));
  useEffect(()=>{if(planSourceId){setPlanning(true);setPlanned(true);}},[planSourceId]);
  const updated=useCallback((value:EditableElement)=>{
    if('level' in value)setCourse(current=>current&&current.id===value.id&&current.revision<=value.revision?value:current);
  },[]);
  // Only the tab changes: the rest of the address (node to focus, book for the plan) is kept.
  const choose=(next:WorkshopTab)=>void navigate({from:'/domains',to:'/domains',search:previous=>({...previous,tab:next==='plan'?undefined:next}),replace:true,resetScroll:false});

  if(load.state==='loading')return <LoadingState>Chargement du cours…</LoadingState>;
  if(load.state==='error')return <div className="domains-card">
    <ErrorState retry={retry}>{load.message}</ErrorState>
    <Link to="/domains" search={{domainId}} className="secondary">Revenir aux cours du domaine</Link>
  </div>;
  if(!course)return null;
  const {domainName}=load.value;
  const names={courses:{[course.id]:course.name},domains:{[domainId]:domainName}};
  const panels:Record<WorkshopTab,()=>ReactNode>={
    plan:()=><>
      <div className="card workshop-structure">
        <CourseStructurePanel domainId={domainId} courseId={course.id} courseName={course.name} focusNodeId={focusNodeId}/>
      </div>
      <ToolCard icon={Wand2} tone="sun" title="Plan automatique depuis tes documents"
        action={<button type="button" className={planning?'secondary':'primary'} aria-expanded={planning} aria-controls="workshop-plan-draft"
          onClick={()=>{setPlanned(true);setPlanning(value=>!value);}}>
          {planning?'Masquer le brouillon de plan':'Préparer un plan depuis des sources'}
        </button>}>
        <p>Range les parties de tes documents en modules et chapitres. Rien ne change sans ton accord.</p>
      </ToolCard>
      <div id="workshop-plan-draft" hidden={!planning} className="card">
        {planned&&<CoursePlanPanel domainId={domainId} course={course} active={planning} initialSourceId={planSourceId}/>}
      </div>
    </>,
    sources:()=><>
      <div className="card"><TargetSourceAttachments target={{kind:'course',id:course.id,domainId}} label={course.name} defaultOpen/></div>
      <ToolCard icon={FileUp} tone="ok" title="Ajouter un document"
        action={<Link to="/sources" search={{context:domainName+' · '+course.name,domainId,courseId:course.id}} className="primary">
          Importer une source pour ce cours</Link>}>
        <p>PDF, Word, page web, audio ou texte : il sera rattaché à ce cours.</p>
      </ToolCard>
    </>,
    ia:()=><div className="card"><Enrichments target={{kind:'course',domainId,courseId:course.id}} label={course.name}/></div>,
    infos:()=><>
      <div className="card"><h2 className="workshop-h">Informations du cours</h2>
        <HierarchyEditor element={course} domainId={domainId} courseId={course.id} onUpdated={updated} onBusy={setEditing}/></div>
      <div className="ws-grid">
        <div className="card"><h2 className="workshop-h">Tags</h2><ContentTags target={{kind:'course',id:course.id,domainId,label:course.name}} names={names}/></div>
        <div className="card"><h2 className="workshop-h">Maîtrise</h2><CourseMasteryProgress domainId={domainId} courseId={course.id}/></div>
      </div>
      <LibraryReviewAttention domainId={domainId} courseId={course.id}/>
    </>,
    parametres:()=><>
      <ToolCard icon={ArrowRightLeft} title="Changer de domaine">
        <p>Le cours garde son plan, ses notions et ses sources.</p>
        <div className="ws-tool-action"><MoveCourse domainId={domainId} course={course} disabled={editing} onMoved={(moved,destination)=>{
          onNotice('Cours « '+moved.name+' » déplacé vers le domaine « '+destination+' ».',moved.domainId+':'+moved.id);
          void navigate({to:'/domains',search:{domainId:moved.domainId,courseId:moved.id,tab:'parametres'},replace:true});
        }}/></div>
      </ToolCard>
      <DangerZone>
        <p>Supprimer ce cours retire aussi son plan et ses notions de ta bibliothèque active.</p>
        {editing&&<p role="note">Termine d’abord l’enregistrement des informations du cours.</p>}
        <DeleteElement label={'le cours « '+course.name+' »'} disabled={editing}
          check={async signal=>{
            const [fresh,snapshot]=await Promise.all([getCourse(domainId,course.id,signal),readStructureSnapshot(domainId,course.id,signal)]);
            return {course:fresh,nodes:snapshot.nodes,structureRevision:snapshot.structureRevision};
          }}
          describe={({nodes})=>{const counts=descendants(nodes,course.id);return counts.modules?'toute sa structure ('+affectedText(counts,true)+')':'';}}
          remove={({course:fresh,structureRevision},signal)=>deleteCourse(domainId,fresh.id,fresh.revision,structureRevision,signal)}
          onMissing={retry}
          onDeleted={result=>{
            onNotice('Cours « '+result.deleted.name+' » supprimé de ta bibliothèque active.',domainId+':');
            void navigate({to:'/domains',search:{domainId},replace:true});
          }}/>
      </DangerZone>
    </>,
  };
  return <section className="domains-page course-workshop" aria-labelledby="course-workshop-title">
    <Breadcrumb items={[{label:'Bibliothèque'},{label:domainName,domainId},{label:course.name}]}/>
    <div className="sky hero workshop-hero">
      <SkyArt seed={course.id} stars={5} lit={0} aside/>
      <p>Atelier du cours · {domainName} · {targetLevels[course.level]}</p>
      <h1 id="course-workshop-title">{course.name}</h1>
      {course.description&&<p className="workshop-lead">{course.description}</p>}
      <div className="row-actions">
        <Link to="/domains/$domainId/courses/$courseId" params={{domainId,courseId:course.id}} search={{}} className="primary">
          <BookOpen aria-hidden="true"/>Lire ce cours</Link>
        <Link to="/revision" search={{courseId:course.id}} className="secondary"><RotateCcw aria-hidden="true"/>Réviser ce cours</Link>
      </div>
    </div>
    <Tabs label="Atelier du cours" items={tabItems} value={tab} onChange={choose}>
      {workshopTabs.filter(id=>visited.has(id)).map(id=><div key={id} hidden={tab!==id} className="workshop-pane"><h2 className="sr-only">{tabItems.find(item=>item.id===id)!.label}</h2>{panels[id]()}</div>)}
    </Tabs>
  </section>;
}
