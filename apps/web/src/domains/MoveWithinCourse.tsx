import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {listCourses} from './course-model';
import {listDomains,maxDomainName} from './domain-model';
import {moveToCourse,moveWithinCourse,readStructureSnapshot,structureLabels,structureNameError,type StructureNode,type StructureSnapshot} from './structure-model';

const key=(name:string)=>name.trim().normalize('NFC').toLocaleLowerCase('fr');
const parentKind={module:null,chapter:'module',section:'chapter'} as const;
const pathLabel=(nodes:StructureNode[],target:StructureNode)=>{
  const parent=nodes.find(node=>node.id===target.parentId);
  return (parent?parent.name+' › ':'')+target.name;
};
const explain=(error:unknown)=>error instanceof Error?error.message:'Impossible de vérifier le déplacement.';
type CourseChoice={key:string;domainId:string;courseId:string;label:string};
const courseKey=(domainId:string,courseId:string)=>domainId+'/'+courseId;
/** A destination parent: the course itself for a module, otherwise a module or chapter of the chosen course. */
type Parent={id:string;label:string};

/**
 * E1-US07: moves a chapter or section inside its course, or a module, chapter or section (with its content) to
 * another course or domain. The current course is preselected; modules can only go to another course.
 */
export function MoveWithinCourse({domainId,courseId,courseName,node,nodes,disabled,onMoved}:{
  domainId:string;courseId:string;courseName:string;node:StructureNode;nodes:StructureNode[];disabled:boolean;
  onMoved:(snapshot:StructureSnapshot&{node:StructureNode},destination:string)=>void;
}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const here=courseKey(domainId,courseId);
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [snapshot,setSnapshot]=useState<StructureSnapshot|null>(null),[destinationId,setDestination]=useState(''),[name,setName]=useState('');
  const [courses,setCourses]=useState<CourseChoice[]>([]),[choice,setChoice]=useState(here);
  /** Structure of the chosen other course; null while it loads or when the current course is chosen. */
  const [target,setTarget]=useState<StructureSnapshot|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const elsewhere=choice!==here,chosen=courses.find(item=>item.key===choice);
  const source=snapshot?.nodes.find(item=>item.id===node.id);
  const wanted=parentKind[node.kind];
  const parents:Parent[]=!source?[]:elsewhere?(!target||!chosen?[]:wanted===null?[{id:chosen.courseId,label:'Racine du cours'}]:
    target.nodes.filter(item=>item.kind===wanted).map(item=>({id:item.id,label:pathLabel(target.nodes,item)}))):
    wanted===null?[]:snapshot!.nodes.filter(item=>item.kind===wanted&&item.id!==source.parentId).map(item=>({id:item.id,label:pathLabel(snapshot!.nodes,item)}));
  const destination=parents.find(item=>item.id===destinationId);
  const siblingsAt=(parentId:string)=>(elsewhere?target?.nodes:snapshot?.nodes)?.filter(item=>item.parentId===parentId)??[];
  const duplicate=Boolean(destination&&siblingsAt(destination.id).some(item=>key(item.name)===key(name)));
  const stale=!!snapshot&&!source;
  const destinationPath=destination?(elsewhere&&chosen?chosen.label:courseName)+(destination.id===chosen?.courseId&&elsewhere?'':' › '+destination.label):'';
  const otherCourses=courses.filter(item=>item.key!==here);

  async function run<T>(work:(signal:AbortSignal)=>Promise<T>,done:(value:T)=>void,failed?:()=>void){
    request.current?.abort();
    const c=new AbortController();request.current=c;
    setError('');setBusy(true);
    try{const value=await work(c.signal);if(!c.signal.aborted)done(value);}
    catch(cause){if(!c.signal.aborted){setError(explain(cause));failed?.();}}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  /** Other courses are optional: if they cannot be listed, the move inside the course stays available. */
  async function courseChoices(signal:AbortSignal){
    try{
      const domains=await listDomains(signal);
      return (await Promise.all(domains.map(async domain=>(await listCourses(domain.id,signal)).map(course=>({
        key:courseKey(domain.id,course.id),domainId:domain.id,courseId:course.id,label:domain.name+' › '+course.name}))))).flat();
    }catch(cause){if(signal.aborted)throw cause;return [];}
  }
  function load(){
    setOpen(true);setSnapshot(null);setDestination('');setTarget(null);setChoice(here);
    void run(signal=>Promise.all([readStructureSnapshot(domainId,courseId,signal),courseChoices(signal)]),([latest,choices])=>{
      setSnapshot(latest);setCourses(choices);setName(latest.nodes.find(item=>item.id===node.id)?.name??'');
      if(node.kind==='module'){const first=choices.find(item=>item.key!==here);if(first)chooseCourse(first.key,choices);}
    });
  }
  function chooseCourse(next:string,list=courses){
    setChoice(next);setDestination('');setTarget(null);
    const course=list.find(item=>item.key===next);
    if(next===here||!course)return;
    void run(signal=>readStructureSnapshot(course.domainId,course.courseId,signal),setTarget);
  }

  function confirm(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(disabled||busy||!snapshot||!source||!destination||duplicate||structureNameError(name))return;
    const rename=source.name!==name?{name}:{},path=destinationPath;
    if(!elsewhere){
      void run(signal=>moveWithinCourse(domainId,courseId,{nodeId:source.id,destinationId:destination.id,
        expectedStructureRevision:snapshot.structureRevision,...rename},signal),result=>{setOpen(false);onMoved(result,path);},()=>setSnapshot(null));
      return;
    }
    const course=chosen!;
    void run(async signal=>{
      const result=await moveToCourse(domainId,courseId,{nodeId:source.id,destinationCourseId:course.courseId,
        ...(course.domainId!==domainId?{destinationDomainId:course.domainId}:{}),destinationId:destination.id,
        expectedStructureRevision:snapshot.structureRevision,...rename},signal);
      // The node left this course: report this course's structure as it is now.
      const origin=await readStructureSnapshot(domainId,courseId,signal);
      return {...origin,node:result.node};
    },result=>{setOpen(false);onMoved(result,path);},()=>{setSnapshot(null);setTarget(null);});
  }

  const label=structureLabels[node.kind].toLowerCase();
  if(!open)return <button type="button" disabled={disabled} onClick={load}
    aria-label={'Déplacer '+label+' : '+node.name}>{node.kind==='module'?'Déplacer vers un autre cours':'Déplacer'}</button>;
  return <form className="domains-form" aria-label={'Déplacer '+node.name} onSubmit={confirm}>
    <p>Les enfants suivent ce déplacement. Les identifiants, les sources, les notes et les tags restent inchangés.</p>
    {busy&&!snapshot&&<p role="status">Vérification des destinations…</p>}
    {error&&<p role="alert">{error}</p>}
    {stale&&<p role="alert">Cet élément ne se trouve plus dans le cours.</p>}
    {source&&otherCourses.length>0&&<>
      <label htmlFor={id+'-course'}>Cours de destination</label>
      <select id={id+'-course'} value={choice} disabled={disabled||busy} onChange={event=>chooseCourse(event.currentTarget.value)}>
        {courses.filter(item=>node.kind!=='module'||item.key!==here).map(item=>
          <option key={item.key} value={item.key}>{item.key===here?item.label+' (cours actuel)':item.label}</option>)}
      </select>
      {elsewhere&&<p>Vers un autre cours, les notions de l’élément le suivent. Un tag propre à l’ancien cours (ou à l’ancien domaine) doit d’abord être retiré.</p>}
    </>}
    {source&&node.kind==='module'&&!otherCourses.length&&<p>Aucun autre cours ne peut recevoir ce module.</p>}
    {source&&!busy&&(!elsewhere||target)&&!parents.length&&(node.kind!=='module'||otherCourses.length>0)&&<p>Aucune autre destination compatible.</p>}
    {parents.length>0&&<>
      <label htmlFor={id+'-destination'}>Nouvel emplacement</label>
      <select id={id+'-destination'} value={destinationId} disabled={disabled||busy} onChange={event=>setDestination(event.currentTarget.value)}>
        <option value="">Choisir où déplacer l’élément…</option>
        {parents.map(item=><option key={item.id} value={item.id}>{item.label} · {item.id.slice(0,8)}</option>)}
      </select>
      {destination&&<>
        <p>Nouvel emplacement : {destinationPath}.</p>
        <label htmlFor={id+'-name'}>Nom à destination</label>
        <input id={id+'-name'} value={name} onChange={event=>setName(event.currentTarget.value)} maxLength={maxDomainName} disabled={disabled||busy}/>
        {duplicate&&<p role="alert">Un élément porte déjà ce nom à destination. Choisis un nom distinct.</p>}
        <button type="submit" disabled={disabled||busy||duplicate||!!structureNameError(name)}>Confirmer le déplacement</button>
      </>}
    </>}
    {error&&<button type="button" disabled={disabled||busy} onClick={load}>Revérifier les destinations</button>}
    <button type="button" disabled={busy} onClick={()=>setOpen(false)}>Annuler le déplacement</button>
  </form>;
}
