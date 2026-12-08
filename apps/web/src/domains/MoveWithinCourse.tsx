import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {maxDomainName} from './domain-model';
import {moveWithinCourse,readStructureSnapshot,structureLabels,structureNameError,type StructureNode,type StructureSnapshot} from './structure-model';

const key=(name:string)=>name.trim().normalize('NFC').toLocaleLowerCase('fr');
const parentsOf=(nodes:StructureNode[],node:StructureNode)=>nodes.filter(other=>other.id!==node.parentId&&
  other.kind===(node.kind==='chapter'?'module':'chapter'));
const pathLabel=(nodes:StructureNode[],target:StructureNode)=>{
  const parent=nodes.find(node=>node.id===target.parentId);
  return (parent?parent.name+' › ':'')+target.name;
};
const explain=(error:unknown)=>error instanceof Error?error.message:'Impossible de vérifier le déplacement.';

export function MoveWithinCourse({domainId,courseId,courseName,node,nodes,disabled,onMoved}:{
  domainId:string;courseId:string;courseName:string;node:StructureNode;nodes:StructureNode[];disabled:boolean;
  onMoved:(snapshot:StructureSnapshot&{node:StructureNode},destination:string)=>void;
}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [snapshot,setSnapshot]=useState<StructureSnapshot|null>(null),[destinationId,setDestination]=useState(''),[name,setName]=useState('');
  useEffect(()=>()=>request.current?.abort(),[]);
  if(node.kind==='module'||(!open&&!parentsOf(nodes,node).length))return null;
  const source=snapshot?.nodes.find(item=>item.id===node.id);
  const choices=source&&snapshot?parentsOf(snapshot.nodes,source):[];
  const destination=choices.find(item=>item.id===destinationId);
  const duplicate=Boolean(snapshot&&destination&&snapshot.nodes.some(item=>item.parentId===destination.id&&key(item.name)===key(name)));
  const stale=!!snapshot&&!source;
  const destinationPath=snapshot&&destination?courseName+' › '+pathLabel(snapshot.nodes,destination):'';

  async function load(){
    if(request.current)return;
    const c=new AbortController();request.current=c;
    setError('');setBusy(true);setOpen(true);setSnapshot(null);setDestination('');
    try{
      const latest=await readStructureSnapshot(domainId,courseId,c.signal);
      if(!c.signal.aborted){setSnapshot(latest);setName(latest.nodes.find(item=>item.id===node.id)?.name??'');}
    }catch(error){if(!c.signal.aborted)setError(explain(error));}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }

  async function confirm(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(disabled||request.current||!snapshot||!source||!destination||duplicate||structureNameError(name))return;
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');
    try{
      const result=await moveWithinCourse(domainId,courseId,{nodeId:source.id,destinationId:destination.id,
        expectedStructureRevision:snapshot.structureRevision,...(source.name!==name?{name}:{})},c.signal);
      if(!c.signal.aborted){setOpen(false);onMoved(result,destinationPath);}
    }catch(error){if(!c.signal.aborted){setSnapshot(null);setError(explain(error));}}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }

  if(!open)return <button type="button" disabled={disabled} onClick={()=>void load()}
    aria-label={'Déplacer '+structureLabels[node.kind].toLowerCase()+' : '+node.name}>Déplacer dans le cours</button>;
  return <form className="domains-form" aria-label={'Déplacer '+node.name} onSubmit={confirm}>
    <p>Les enfants suivent ce déplacement. Les identifiants, les sources et les tags restent inchangés.</p>
    {busy&&!snapshot&&<p role="status">Vérification des destinations…</p>}
    {error&&<p role="alert">{error}</p>}
    {stale&&<p role="alert">Cet élément ne se trouve plus dans le cours.</p>}
    {source&&!choices.length&&<p>Aucune autre destination compatible.</p>}
    {choices.length>0&&<>
      <label htmlFor={id+'-destination'}>Nouvel emplacement</label>
      <select id={id+'-destination'} value={destinationId} disabled={disabled||busy} onChange={event=>setDestination(event.currentTarget.value)}>
        <option value="">Choisir où déplacer l’élément…</option>
        {choices.map(item=><option key={item.id} value={item.id}>{pathLabel(snapshot!.nodes,item)} · {item.id.slice(0,8)}</option>)}
      </select>
      {destination&&<>
        <p>Nouvel emplacement : {destinationPath}.</p>
        <label htmlFor={id+'-name'}>Nom à destination</label>
        <input id={id+'-name'} value={name} onChange={event=>setName(event.currentTarget.value)} maxLength={maxDomainName} disabled={disabled||busy}/>
        {duplicate&&<p role="alert">Un élément porte déjà ce nom à destination. Choisis un nom distinct.</p>}
        <button type="submit" disabled={disabled||busy||duplicate||!!structureNameError(name)}>Confirmer le déplacement</button>
      </>}
    </>}
    {error&&<button type="button" disabled={disabled||busy} onClick={()=>void load()}>Revérifier les destinations</button>}
    <button type="button" disabled={busy} onClick={()=>setOpen(false)}>Annuler le déplacement</button>
  </form>;
}
