import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {Link} from '@tanstack/react-router';
import {DomainApiError,listDomains,type Domain} from '../domains/domain-model';
import {listCourses,type Course} from '../domains/course-model';
import {listStructure,type StructureNode} from '../domains/structure-model';
import {createNotion,notionCaps,notionNameError,type Notion,type NotionScope} from '../domains/notion-model';

type Scope=Partial<NotionScope>;
type Load<T>={key:string;revision:number;rows:T[]}|{key:string;revision:number;error:string};
const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer cette destination.';
const codeOf=(error:unknown)=>error instanceof DomainApiError?error.code:'';
function useChoices<T>(key:string,load:(signal:AbortSignal)=>Promise<T[]>,revision:number){
  const [snapshot,setSnapshot]=useState<Load<T>|null>(null);
  useEffect(()=>{
    if(!key)return;
    const controller=new AbortController();
    setSnapshot(null);
    void load(controller.signal).then(rows=>{
      if(!controller.signal.aborted)setSnapshot({key,revision,rows});
    }).catch(error=>{if(!controller.signal.aborted)setSnapshot({key,revision,error:failure(error)});});
    return ()=>controller.abort();
  },[key,revision]);
  return snapshot?.key===key&&snapshot.revision===revision?snapshot:null;
}
const choices=<T,>(load:Load<T>|null)=>load&&'rows'in load?load.rows:[];
const error=<T,>(load:Load<T>|null)=>load&&'error'in load?load.error:'';

function sectionPath(section:StructureNode,course:Course,byId:Map<string,StructureNode>){
  const chapter=byId.get(section.parentId), module=chapter&&byId.get(chapter.parentId);
  if(chapter?.kind!=='chapter'||module?.kind!=='module'||module.parentId!==course.id)return null;
  return [module.name,chapter.name,section.name].join(' → ');
}

export function CreateGraphNode({scope,onCancel,onCreated}:{
  scope:Scope;onCancel:()=>void;onCreated:(target:NotionScope,notion:Notion)=>void;
}){
  const prefix=useId(),nameInput=useRef<HTMLInputElement>(null),write=useRef<AbortController|null>(null);
  const [name,setName]=useState(''),[domainId,setDomainId]=useState(scope.domainId??'');
  const [courseId,setCourseId]=useState(scope.courseId??''),[sectionId,setSectionId]=useState(scope.sectionId??'');
  const [revision,setRevision]=useState(0),[attempted,setAttempted]=useState(false),[busy,setBusy]=useState(false),[writeError,setWriteError]=useState('');
  const [stale,setStale]=useState(false);
  const domainLoad=useChoices<Domain>('domains',listDomains,revision);
  const domain=choices(domainLoad).find(item=>item.id===domainId);
  const courseLoad=useChoices<Course>(domain?.id??'',signal=>listCourses(domainId,signal),revision);
  const course=choices(courseLoad).find(item=>item.id===courseId);
  const structureLoad=useChoices<StructureNode>(domain&&course?domain.id+'/'+course.id:'',signal=>listStructure(domainId,courseId,signal),revision);
  const structure=choices(structureLoad),byId=new Map(structure.map(node=>[node.id,node]));
  const paths=course?structure.flatMap(node=>{
    if(node.kind!=='section')return [];
    const label=sectionPath(node,course,byId);
    return label?[{id:node.id,label}]:[];
  }):[];
  const counts=new Map<string,number>();
  for(const path of paths)counts.set(path.label,(counts.get(path.label)??0)+1);
  const sections=paths.map(item=>({...item,label:counts.get(item.label)!>1?item.label+' · Réf. '+item.id.slice(0,8):item.label}));
  const section=sections.find(node=>node.id===sectionId);
  const issue=attempted?notionNameError(name):'';
  const unavailable=error(domainLoad)||error(courseLoad)||error(structureLoad);
  useEffect(()=>{nameInput.current?.focus();return ()=>write.current?.abort();},[]);
  const scopeMissing=Boolean((scope.domainId&&domainLoad&&!domain&&!error(domainLoad))||
    (scope.courseId&&courseLoad&&!course&&!error(courseLoad))||(scope.sectionId&&structureLoad&&!section&&!error(structureLoad)));
  const canChoose=Boolean(domain&&course&&section&&!unavailable&&!scopeMissing&&!stale);

  function refresh(){
    setWriteError('');setStale(false);setRevision(n=>n+1);
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(write.current)return;
    setAttempted(true);setWriteError('');
    if(notionNameError(name)){nameInput.current?.focus();return;}
    if(!canChoose||!domain||!course||!section){setWriteError('Choisis une section de destination disponible.');return;}
    const target:NotionScope={domainId:domain.id,courseId:course.id,sectionId:section.id};
    const controller=new AbortController();write.current=controller;setBusy(true);
    try{
      const notion=await createNotion(target,name,controller.signal);
      if(!controller.signal.aborted)onCreated(target,notion);
    }catch(cause){
      if(controller.signal.aborted)return;
      const code=codeOf(cause);
      if(code==='DUPLICATE_NOTION'){setWriteError('Une notion porte déjà ce nom dans cette section. Choisis un autre nom.');nameInput.current?.focus();}
      else if(['DOMAIN_NOT_FOUND','COURSE_NOT_FOUND','SECTION_NOT_FOUND'].includes(code)){
        setWriteError('La section choisie n’est plus disponible. Recharge les destinations avant de réessayer.');setStale(true);
      }else setWriteError(failure(cause));
    }finally{if(write.current===controller){write.current=null;if(!controller.signal.aborted)setBusy(false);}}
  }

  return <form className="graph-create-form" aria-label="Créer un nœud de connaissance" onSubmit={submit} noValidate>
    <p>Un nœud correspond à une vraie notion dans une section. La création n’ajoute aucune relation au graphe.</p>
    <div className="field"><label htmlFor={prefix+'name'}>Nom de la notion</label>
      <input id={prefix+'name'} ref={nameInput} value={name} onChange={event=>{setName(event.currentTarget.value);setWriteError('');}}
        aria-required="true" aria-invalid={Boolean(issue)} aria-describedby={issue?prefix+'issue':undefined} maxLength={notionCaps.name} disabled={busy}/>
      {issue&&<p id={prefix+'issue'} role="alert" className="notice notice-error">{issue}</p>}
    </div>
    {!domainLoad&&<p role="status">Chargement des domaines…</p>}
    {choices(domainLoad).length>0&&(scope.domainId
      ?domain&&<p><strong>Domaine actif :</strong> {domain.name}</p>
      :<div className="field"><label htmlFor={prefix+'domain'}>Domaine de destination</label>
        <select id={prefix+'domain'} value={domainId} disabled={busy} onChange={event=>{
          setDomainId(event.currentTarget.value);setCourseId('');setSectionId('');setWriteError('');setStale(false);
        }}><option value="">Choisir un domaine</option>{choices(domainLoad).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select>
      </div>)}
    {domainLoad&&'rows'in domainLoad&&!domainLoad.rows.length&&<p>Aucun domaine n’est disponible. <Link to="/domains">Créer un domaine</Link></p>}

    {domain&&!courseLoad&&<p role="status">Chargement des cours…</p>}
    {domain&&choices(courseLoad).length>0&&(scope.courseId
      ?course&&<p><strong>Cours actif :</strong> {course.name}</p>
      :<div className="field"><label htmlFor={prefix+'course'}>Cours de destination</label>
        <select id={prefix+'course'} value={courseId} disabled={busy} onChange={event=>{
          setCourseId(event.currentTarget.value);setSectionId('');setWriteError('');setStale(false);
        }}><option value="">Choisir un cours</option>{choices(courseLoad).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select>
      </div>)}
    {domain&&courseLoad&&'rows'in courseLoad&&!courseLoad.rows.length&&<p>Aucun cours dans ce domaine. <Link to="/domains">Gérer les domaines et les cours</Link></p>}

    {course&&!structureLoad&&<p role="status">Chargement des sections…</p>}
    {course&&sections.length>0&&(scope.sectionId
      ?section&&<p><strong>Section de destination :</strong> {section.label}</p>
      :<div className="field"><label htmlFor={prefix+'section'}>Section de destination</label>
        <select id={prefix+'section'} value={sectionId} disabled={busy} onChange={event=>{
          setSectionId(event.currentTarget.value);setWriteError('');setStale(false);
        }}><option value="">Choisir une section</option>{sections.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select>
      </div>)}
    {course&&structureLoad&&'rows'in structureLoad&&!sections.length&&<p>Aucune section dans ce cours. <Link to="/domains">Ouvrir la structure des cours</Link></p>}

    {scopeMissing&&<p role="alert" className="notice notice-error">Le contexte de ce graphe n’est plus disponible.</p>}
    {unavailable&&<p role="alert" className="notice notice-error">{unavailable}</p>}
    {writeError&&<p role="alert" className="notice notice-error">{writeError}</p>}
    {(unavailable||scopeMissing||stale)&&<button className="secondary" type="button" disabled={busy} onClick={refresh}>Recharger les destinations</button>}
    <div className="reader-actions">
      <button className="primary" type="submit" disabled={!canChoose||busy}>{busy?'Création…':'Créer la notion dans le graphe'}</button>
      <button className="secondary" type="button" disabled={busy} onClick={onCancel}>Annuler</button>
    </div>
  </form>;
}
