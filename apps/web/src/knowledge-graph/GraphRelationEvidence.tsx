import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {Link} from '@tanstack/react-router';
import {listSources,readSource,sourceOriginal,type Source} from '../api';
import {DomainApiError,domainRequest} from '../domains/domain-model';
import {sourceReferences,type AttachmentReference} from '../source-attachments/model';

type EvidenceSource={id:string;filename:string;title?:string;kind?:Source['kind']};
type Evidence={id:string;relationId:string;source:EvidenceSource;reference?:AttachmentReference;referenceStale?:true;createdAt:string};
type EvidenceResult={evidence:Evidence[];truncated:boolean};
type State<T>={kind:'loading'}|{kind:'unavailable';message:string}|{kind:'ready';value:T};
const path=(id:string)=>'/api/typed-relations/'+encodeURIComponent(id)+'/evidence';
const failMessages:Record<string,string>={
  DUPLICATE_RELATION_EVIDENCE:'Cette source ou ce passage est déjà lié à la relation.',
  INVALID_RELATION_EVIDENCE_REFERENCE:'Ce passage n’est plus disponible dans la préparation de cette source.',
  SOURCE_NOT_FOUND:'La source sélectionnée n’est plus disponible.',
  TYPED_RELATION_NOT_FOUND:'Cette relation n’est plus disponible.',
};
const issue=(cause:unknown)=>cause instanceof DomainApiError&&failMessages[cause.code]||'Les sources justificatives sont momentanément indisponibles.';

export function GraphEvidenceLinks({source,reference}:{source:EvidenceSource;reference?:AttachmentReference}){
  const {id,kind}=source,{page,blockId}=reference??{};
  const verifiedPage=(kind==='pdf'||kind===undefined)&&typeof page==='number'&&Number.isSafeInteger(page)&&page>0?page:undefined;
  return <>
    {(verifiedPage||blockId)&&<p>{verifiedPage?'Page '+verifiedPage:''}{verifiedPage&&blockId?' · ':''}{blockId?'Bloc '+blockId:''}</p>}
    <div className="reader-actions">
      <Link to="/sources/$sourceId" params={{sourceId:id}} search={{context:undefined}}>Ouvrir la fiche source</Link>
      <a href={sourceOriginal(id,verifiedPage)} target="_blank" rel="noopener noreferrer">{verifiedPage?'Page '+verifiedPage+' de l’original':'Consulter l’original'}</a>
    </div>
  </>;
}

export function GraphRelationEvidence({relationId}:{relationId:string}){
  const [opened,setOpened]=useState(false);
  return <details className="typed-graph-node-sources" onToggle={event=>setOpened(event.currentTarget.open)}>
    <summary>Sources justificatives de cette relation</summary>
    {opened&&<RelationEvidenceBody key={relationId} relationId={relationId}/>}
  </details>;
}
function RelationEvidenceBody({relationId}:{relationId:string}){
  const [data,setData]=useState<State<EvidenceResult>>({kind:'loading'});
  const [attempt,setAttempt]=useState(0),[forming,setForming]=useState(false),[notice,setNotice]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    void domainRequest<EvidenceResult>(path(relationId),controller.signal)
      .then(value=>{if(!controller.signal.aborted)setData({kind:'ready',value});})
      .catch(cause=>{if(!controller.signal.aborted)setData({kind:'unavailable',message:issue(cause)});});
    return ()=>controller.abort();
  },[relationId,attempt]);
  return <div className="typed-graph-node-sources">
    <p>Seules les sources ajoutées explicitement à cette relation figurent ici.</p>
    {data.kind==='loading'&&<p role="status">Chargement des sources justificatives…</p>}
    {data.kind==='unavailable'&&<>
      <p role="alert">{data.message}</p>
      <button type="button" className="secondary" onClick={()=>{setData({kind:'loading'});setAttempt(n=>n+1);}}>Recharger les sources justificatives</button>
    </>}
    {notice&&<p role="status">{notice}</p>}
    {data.kind==='ready'&&<>
      {!data.value.evidence.length?<p>Aucune source ne justifie directement cette relation pour l’instant.</p>
        :<ul aria-label="Sources liées à cette relation">
          {data.value.evidence.map(row=><li key={row.id}>
            <strong>{row.source.title||row.source.filename}</strong>
            {row.referenceStale&&<p>Le repère a changé depuis la préparation de la source. Seul le document est lié.</p>}
            <GraphEvidenceLinks source={row.source} reference={row.referenceStale?undefined:row.reference}/>
          </li>)}
        </ul>}
      {data.value.truncated&&<p className="notice">La liste de sources est limitée.</p>}
      {forming?<AttachRelationEvidence relationId={relationId} onCancel={()=>setForming(false)} onSaved={()=>{
        setForming(false);setNotice('Source ajoutée à cette relation.');setAttempt(n=>n+1);
      }}/>:<button type="button" className="secondary" onClick={()=>{setNotice('');setForming(true);}}>Ajouter une source justificative</button>}
    </>}
  </div>;
}

function AttachRelationEvidence({relationId,onCancel,onSaved}:{relationId:string;onCancel:()=>void;onSaved:()=>void}){
  const prefix=useId();
  const [catalog,setCatalog]=useState<State<Source[]>>({kind:'loading'});
  const [selection,setSelection]=useState(''),[choice,setChoice]=useState('');
  const [passages,setPassages]=useState<{id:string;data:State<ReturnType<typeof sourceReferences>>}|null>(null);
  const [error,setError]=useState(''),[saving,setSaving]=useState(false);
  const writing=useRef<AbortController|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    void listSources('',controller.signal).then(result=>{
      if(!controller.signal.aborted)setCatalog({kind:'ready',value:result.sources});
    }).catch(()=>{if(!controller.signal.aborted)setCatalog({kind:'unavailable',message:'La bibliothèque de sources n’est pas accessible.'});});
    return ()=>{controller.abort();writing.current?.abort();};
  },[]);
  useEffect(()=>{
    if(!selection)return;
    const controller=new AbortController(),id=selection;
    void readSource(id,controller.signal).then(source=>{
      if(!controller.signal.aborted)setPassages({id,data:{kind:'ready',value:sourceReferences(source)}});
    }).catch(()=>{if(!controller.signal.aborted)setPassages({id,data:{kind:'unavailable',message:'Les repères de cette source sont indisponibles.'}});});
    return ()=>controller.abort();
  },[selection]);
  const refs=passages?.id===selection?passages.data:null;
  async function submit(event:FormEvent){
    event.preventDefault();
    if(!selection||writing.current)return;
    const reference=refs?.kind==='ready'?refs.value.find(row=>row.key===choice)?.reference:undefined;
    if(choice&&!reference)return;
    const controller=new AbortController();writing.current=controller;
    setSaving(true);setError('');
    try{
      await domainRequest(path(relationId),controller.signal,'POST',{sourceId:selection,...(reference?{reference}:{})});
      if(!controller.signal.aborted)onSaved();
    }catch(cause){if(!controller.signal.aborted)setError(issue(cause));}
    finally{if(writing.current===controller)writing.current=null;if(!controller.signal.aborted)setSaving(false);}
  }
  return <form className="typed-graph-node-sources" aria-label="Lier une source à cette relation" onSubmit={submit}>
    {catalog.kind==='loading'&&<p role="status">Chargement de la bibliothèque…</p>}
    {catalog.kind==='unavailable'&&<p role="alert">{catalog.message}</p>}
    {catalog.kind==='ready'&&(catalog.value.length===0
      ?<p>La bibliothèque est vide. Importe une source avant de créer ce lien.</p>
      :<>
        <label htmlFor={prefix+'doc'}>Source de la bibliothèque</label>
        <select id={prefix+'doc'} value={selection} disabled={saving} onChange={event=>{setSelection(event.currentTarget.value);setChoice('');setPassages(null);setError('');}}>
          <option value="">Choisir une source</option>
          {catalog.value.map(source=><option value={source.id} key={source.id}>{source.title||source.filename}{source.context?' · '+source.context:''}</option>)}
        </select>
        {!!selection&&<>
          <label htmlFor={prefix+'passage'}>Page ou bloc (facultatif)</label>
          <select id={prefix+'passage'} value={choice} disabled={saving} onChange={event=>setChoice(event.currentTarget.value)}>
            <option value="">Document entier</option>
            {refs?.kind==='ready'&&refs.value.map(row=><option value={row.key} key={row.key}>{row.label}</option>)}
          </select>
          {!refs&&<p role="status">Chargement des repères…</p>}
          {refs?.kind==='unavailable'&&<p role="status">{refs.message} Le document entier peut toujours être lié s’il est disponible.</p>}
        </>}
        <button className="primary" type="submit" disabled={!selection||saving}>{saving?'Enregistrement…':'Lier à la relation'}</button>
      </>)}
    {error&&<p role="alert">{error}</p>}
    <button className="secondary" type="button" disabled={saving} onClick={onCancel}>Annuler</button>
  </form>;
}
