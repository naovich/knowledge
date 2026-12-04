import {useEffect,useId,useRef,useState} from 'react';
import {DomainApiError,maxDomainName} from './domain-model';
import {confirmStructureTransfer,previewStructureTransfer,structureLabels,structureNameError,
  type StructureNode,type StructureTransferPreview,type StructureTransferInput} from './structure-model';

type Props={
  id:string;domainId:string;courseId:string;source:StructureNode;destinations:{id:string;label:string}[];
  canSubmit:()=>boolean;blockMessage:string;onCancel:()=>void;onSaved:(nodes:StructureNode[])=>void;onStale:()=>void;
};
type Planned={preview:StructureTransferPreview;input:StructureTransferInput};

export function StructureTransferDraft({id,domainId,courseId,source,destinations,canSubmit,blockMessage,onCancel,onSaved,onStale}:Props){
  const prefix=useId(),group=useRef<HTMLFieldSetElement|null>(null);
  const renameInput=useRef<HTMLInputElement|null>(null);
  const request=useRef<AbortController|null>(null);
  const [destination,setDestination]=useState(''),[rename,setRename]=useState('');
  const [planned,setPlanned]=useState<Planned|null>(null),[renameRequired,setRenameRequired]=useState(false);
  const [pending,setPending]=useState<'preview'|'commit'|null>(null),[error,setError]=useState('');
  const validDestination=destinations.some(item=>item.id===destination);
  useEffect(()=>{
    group.current?.focus();
    return ()=>request.current?.abort();
  },[]);
  useEffect(()=>{if(renameRequired)renameInput.current?.focus();},[renameRequired]);

  async function act(intent:'preview'|'commit'){
    if(request.current||!validDestination)return;
    if(!canSubmit()){setError(blockMessage);return;}
    const candidate=renameRequired?rename.trim().normalize('NFC'):'';
    if(intent==='preview'&&renameRequired&&structureNameError(candidate)){
      setError(structureNameError(candidate));renameInput.current?.focus();return;
    }
    const input={nodeId:source.id,destinationParentId:destination,...(candidate?{rename:candidate}:{})};
    if(intent==='commit'&&(!planned||planned.preview.status!=='ready'))return;
    const controller=new AbortController();request.current=controller;setPending(intent);setError('');
    if(intent==='preview')setPlanned(null);
    try{
      if(intent==='preview'){
        const preview=await previewStructureTransfer(domainId,courseId,input,controller.signal);
        if(!controller.signal.aborted){
          setPlanned({preview,input});
          if(preview.status==='rename_required'){
            if(renameRequired)renameInput.current?.focus();
            setRenameRequired(true);
          }
        }
      }else if(planned){
        const nodes=await confirmStructureTransfer(domainId,courseId,planned.input,planned.preview.fingerprint,controller.signal);
        if(!controller.signal.aborted)onSaved(nodes);
      }
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof DomainApiError&&['STALE_STRUCTURE_MOVE','STRUCTURE_MOVE_RENAME_REQUIRED'].includes(cause.code)){
        onStale();
      }else{
        setPlanned(null);
        setError(cause instanceof Error?cause.message:'Impossible de préparer le déplacement.');
      }
    }finally{
      if(request.current===controller){request.current=null;if(!controller.signal.aborted)setPending(null);}
    }
  }

  return <fieldset id={id} ref={group} tabIndex={-1} className="domains-card">
    <legend>Déplacer {source.name} dans ce cours</legend>
    <p>L’aperçu ne modifie rien. Tu devras ensuite confirmer le nouvel emplacement.</p>
    <div className="domains-form">
      <label htmlFor={prefix+'destination'}>{source.kind==='chapter'?'Module de destination':'Chapitre de destination'}</label>
      <select id={prefix+'destination'} value={destination} disabled={pending!==null} onChange={event=>{
        setDestination(event.currentTarget.value);setPlanned(null);setRename('');setRenameRequired(false);setError('');
      }}>
        <option value="">Choisir une destination</option>
        {destinations.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
      {renameRequired&&<>
        <p>{source.kind==='section'?'Une section':'Un '+structureLabels[source.kind].toLocaleLowerCase('fr')} porte déjà ce nom à destination.</p>
        <label htmlFor={prefix+'rename'}>Nouveau nom</label>
        <input id={prefix+'rename'} ref={renameInput} value={rename} maxLength={maxDomainName} disabled={pending!==null}
          onChange={event=>{setRename(event.currentTarget.value);setPlanned(null);setError('');}}/>
      </>}
      <div className="domains-actions">
        <button type="button" disabled={!validDestination||pending!==null} onClick={()=>{void act('preview');}}>
          {pending==='preview'?'Calcul de l’aperçu…':'Voir le nouvel emplacement'}
        </button>
        <button type="button" disabled={pending!==null} onClick={onCancel}>Annuler le déplacement</button>
      </div>
      {error&&<p role="alert" className="domains-error">{error}</p>}
      {planned&&<div aria-live="polite">
        <dl style={{overflowWrap:'anywhere'}}>
          <dt>Emplacement actuel</dt><dd>{planned.preview.beforePath.join(' → ')}</dd>
          <dt>Nouvel emplacement</dt><dd>{planned.preview.afterPath.join(' → ')}</dd>
        </dl>
        {planned.preview.status==='no_op'&&<p>Cet élément est déjà à cet emplacement.</p>}
        {planned.preview.status==='ready'&&<button type="button" disabled={pending!==null}
          onClick={()=>{void act('commit');}}>{pending==='commit'?'Déplacement…':'Confirmer le déplacement'}</button>}
      </div>}
    </div>
  </fieldset>;
}
