import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {courseMovedEvent,getCourse,listCourses,moveCourseToDomain,type Course,type CourseMovedDetail} from './course-model';
import {listDomains,maxDomainName,type Domain} from './domain-model';

const key=(name:string)=>name.trim().normalize('NFC').toLocaleLowerCase('fr');
const explain=(error:unknown)=>error instanceof Error?error.message:'Impossible de vérifier le déplacement.';

/**
 * E1-US07: moves a course to another domain with its structure, notions, sources, notes and course tags. The course
 * is read again before confirming, so only its current revision is sent.
 */
export function MoveCourse({domainId,course,disabled,onMoved}:{domainId:string;course:Course;disabled:boolean;
  onMoved:(course:Course,destination:string)=>void}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [domains,setDomains]=useState<Domain[]|null>(null),[current,setCurrent]=useState<Course|null>(null);
  const [destinationId,setDestination]=useState(''),[taken,setTaken]=useState<string[]|null>(null),[name,setName]=useState(course.name);
  useEffect(()=>()=>request.current?.abort(),[]);
  const destination=domains?.find(item=>item.id===destinationId);
  const trimmed=name.trim().normalize('NFC');
  const duplicate=!!taken&&taken.includes(key(name));

  async function run<T>(work:(signal:AbortSignal)=>Promise<T>,done:(value:T)=>void){
    request.current?.abort();
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');
    try{const value=await work(c.signal);if(!c.signal.aborted)done(value);}
    catch(cause){if(!c.signal.aborted)setError(explain(cause));}
    finally{if(request.current===c){request.current=null;setBusy(false);}}
  }
  function load(){
    setOpen(true);setDomains(null);setCurrent(null);setDestination('');setTaken(null);
    void run(signal=>Promise.all([listDomains(signal),getCourse(domainId,course.id,signal)]),([all,fresh])=>{
      setDomains(all.filter(item=>item.id!==domainId));setCurrent(fresh);setName(fresh.name);
    });
  }
  function choose(next:string){
    setDestination(next);setTaken(null);
    if(next)void run(signal=>listCourses(next,signal),list=>setTaken(list.map(item=>key(item.name))));
  }
  function confirm(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(disabled||busy||!current||!destination||!taken||duplicate||!trimmed||trimmed.length>maxDomainName)return;
    const target=destination;
    void run(signal=>moveCourseToDomain(domainId,course.id,{destinationDomainId:target.id,expectedRevision:current.revision,
      ...(trimmed!==current.name?{name:trimmed}:{})},signal),moved=>{
      setOpen(false);
      window.dispatchEvent(new CustomEvent<CourseMovedDetail>(courseMovedEvent,{detail:{courseId:moved.id,from:domainId,to:target.id}}));
      onMoved(moved,target.name);
    });
  }

  if(!open)return <button type="button" disabled={disabled} onClick={load} aria-label={'Déplacer vers un autre domaine : '+course.name}>Déplacer vers un autre domaine</button>;
  return <form className="domains-form" aria-label={'Déplacer le cours '+course.name} onSubmit={confirm} noValidate>
    <p>Le cours garde son identifiant, sa structure, ses notions, ses sources rattachées, tes notes et ses tags de cours. Un tag propre à l’ancien domaine doit d’abord être retiré.</p>
    {busy&&!domains&&<p role="status">Vérification du cours et des domaines…</p>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
    {domains&&!domains.length&&<p>Aucun autre domaine dans la bibliothèque.</p>}
    {current&&domains&&domains.length>0&&<>
      <label htmlFor={id+'-domain'}>Domaine de destination</label>
      <select id={id+'-domain'} value={destinationId} disabled={disabled||busy} onChange={event=>choose(event.currentTarget.value)}>
        <option value="">Choisir un domaine…</option>
        {domains.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      {destination&&<>
        <p>Nouvel emplacement : {destination.name}.</p>
        <label htmlFor={id+'-name'}>Nom à destination</label>
        <input id={id+'-name'} value={name} maxLength={maxDomainName} disabled={disabled||busy} onChange={event=>setName(event.currentTarget.value)}/>
        {duplicate&&<p role="alert" className="domains-error">Un cours porte déjà ce nom dans ce domaine. Choisis un nom distinct.</p>}
        <button type="submit" disabled={disabled||busy||!taken||duplicate||!trimmed}>Confirmer le déplacement</button>
      </>}
    </>}
    {error&&<button type="button" disabled={busy} onClick={load}>Revérifier le cours et les domaines</button>}
    <button type="button" disabled={busy} onClick={()=>setOpen(false)}>Annuler le déplacement</button>
  </form>;
}
