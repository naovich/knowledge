import {useEffect,useId,useMemo,useRef,useState,type FormEvent} from 'react';
import {Link} from '@tanstack/react-router';
import {TypedGraphLink} from '../knowledge-graph/TypedGraph';
import {DomainApiError} from '../domains/domain-model';
import {hierarchy,identity,listLinkCandidates,matchesTarget,type NotionIdentity,type NotionTarget} from '../domains/notion-links-model';
import {
  createTypedRelation,readTypedRelations,relationLabels,relationSentence,type RelationType,type TypedRelation,
} from './typed-relation-model';
import {PrerequisitesDisclosure} from './PrerequisitesDisclosure';

import './typed-relations.css';

type Result={relations:TypedRelation[];truncated:boolean};
const errorMessage=(error:unknown)=>{
  const code=error instanceof DomainApiError?error.code:'';
  if(code==='DUPLICATE_TYPED_RELATION')return 'Cette relation de même type et de même sens existe déjà.';
  if(code==='TYPED_RELATION_CYCLE')return 'Ce lien formerait une boucle dans les prérequis ou dépendances. Vérifie le sens choisi.';
  if(code==='NOT_FOUND')return 'Les relations typées ne sont pas disponibles sur ce pilote, ou cette notion n’est plus disponible.';
  return error instanceof Error?error.message:'Impossible de récupérer les relations typées.';
};
const options=Object.entries(relationLabels) as [RelationType,string][];
const label=(type:RelationType)=>Object.hasOwn(relationLabels,type)?relationLabels[type]:'Type non pris en charge';
const contextLabel=(target:TypedRelation['target'])=>
  [target.domainName,target.courseName,target.moduleName,target.chapterName,target.sectionName].filter(Boolean).join(' → ');

export function TypedRelationsPanel({scope,notionName,active=true}:{scope:NotionIdentity;notionName:string;active?:boolean}){
  const prefix=useId();
  const {domainId,courseId,sectionId,notionId}=scope;
  const from=useMemo(()=>({domainId,courseId,sectionId,notionId}),[domainId,courseId,sectionId,notionId]);
  const [filter,setFilter]=useState<RelationType|''>(''),[forming,setForming]=useState(false),[reload,setReload]=useState(0);
  const [loaded,setLoaded]=useState<{filter:RelationType|'';data:Result}|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const opener=useRef<HTMLButtonElement>(null),rememberFocus=useRef(false);
  const data=loaded?.filter===filter?loaded.data:null;
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    setError('');setLoaded(null);
    void readTypedRelations(from,filter,controller.signal).then(result=>{
      if(!controller.signal.aborted)setLoaded({filter,data:result});
    }).catch(cause=>{if(!controller.signal.aborted)setError(errorMessage(cause));});
    return ()=>controller.abort();
  },[active,from,filter,reload]);
  useEffect(()=>{if(!forming&&data&&rememberFocus.current){rememberFocus.current=false;opener.current?.focus();}},[forming,data]);
  function close(){rememberFocus.current=true;setForming(false);}
  function created(type:RelationType){
    close();
    if(filter&&filter!==type)setFilter(type);
    setReload(n=>n+1);setNotice('Relation typée créée.');
  }
  return <section className="notion-group typed-relations" aria-labelledby={prefix+'heading'}>
    <h3 id={prefix+'heading'}>Relations typées (E12)</h3>
    <TypedGraphLink scope={{...from,type:filter||undefined}} label="Afficher le graphe de cette notion"/>
    <p>Indique pourquoi deux notions sont liées. Cette liste est distincte des relations directes non typées et ne calcule aucun niveau de maîtrise.</p>
    <PrerequisitesDisclosure key={JSON.stringify(from)} scope={from} notionName={notionName} active={active} version={reload}/>

    <div className="notion-input">
      <label htmlFor={prefix+'filter'}>Filtrer les relations par type</label>
      <select id={prefix+'filter'} value={filter} onChange={event=>setFilter(event.currentTarget.value as RelationType|'')}>
        <option value="">Tous les types</option>
        {options.map(([type,name])=><option key={type} value={type}>{name}</option>)}
      </select>
    </div>
    {!data&&!error&&<p role="status">Chargement des relations typées…</p>}
    {error&&<><p role="alert" className="domains-error">{error}</p><button type="button" onClick={()=>setReload(n=>n+1)}>Recharger les relations typées</button></>}
    {data&&<>
      {data.truncated&&<p role="status">La liste est limitée. Filtre par type pour cibler l’affichage.</p>}
      {data.relations.length===0
        ?<p>{filter?'Aucune relation de ce type.':'Aucune relation typée pour cette notion.'}</p>
        :<ul className="domains-list" aria-label="Relations typées de la notion">
          {data.relations.map(relation=><li key={relation.id} className="domains-card typed-relation">
            <p><strong className="typed-relation-label">{label(relation.type)}</strong> {relationSentence(relation.type,relation.direction,notionName,relation.target.name)}</p>
            <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId" params={identity(relation.target)}>Ouvrir {relation.target.name}</Link>
            <p className="notion-link-path">{contextLabel(relation.target)}</p>
            {relation.rationale&&<p className="typed-rationale"><strong>Justification :</strong> {relation.rationale}</p>}
          </li>)}
        </ul>}
    </>}
    {data&&!forming&&<button ref={opener} type="button" onClick={()=>{setNotice('');setForming(true);}}>Créer une relation typée</button>}
    {forming&&<RelationForm from={from} notionName={notionName} onCancel={close} onCreated={created}/>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}

function RelationForm({from,notionName,onCancel,onCreated}:{
  from:NotionIdentity;notionName:string;onCancel:()=>void;onCreated:(type:RelationType)=>void;
}){
  const prefix=useId(),finder=useRef<HTMLInputElement>(null);
  const [candidates,setCandidates]=useState<NotionTarget[]|null>(null),[loadError,setLoadError]=useState(''),[reload,setReload]=useState(0);
  const [search,setSearch]=useState(''),[selected,setSelected]=useState(''),[type,setType]=useState<RelationType|''>('');
  const [direction,setDirection]=useState<'outgoing'|'incoming'|''>(''),[rationale,setRationale]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const request=useRef<AbortController|null>(null);
  useEffect(()=>{finder.current?.focus();return ()=>request.current?.abort();},[]);
  useEffect(()=>{
    const controller=new AbortController();
    setCandidates(null);setLoadError('');
    void listLinkCandidates(from,controller.signal).then(result=>{
      if(!controller.signal.aborted)setCandidates(result);
    }).catch(cause=>{if(!controller.signal.aborted)setLoadError(errorMessage(cause));});
    return ()=>controller.abort();
  },[from,reload]);
  const visible=(candidates??[]).filter(target=>target.notionId!==from.notionId&&matchesTarget(target,search));
  const destination=visible.find(target=>target.notionId===selected);
  const needsDirection=type!==''&&type!=='contradiction';
  const canCreate=Boolean(destination&&type&&(!needsDirection||direction));
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!canCreate||!destination||!type||request.current)return;
    const controller=new AbortController();request.current=controller;setBusy(true);setError('');
    const reverse=needsDirection&&direction==='incoming';
    try{
      await createTypedRelation(reverse?destination:from,reverse?from:destination,type,rationale,controller.signal);
      if(!controller.signal.aborted)onCreated(type);
    }catch(cause){if(!controller.signal.aborted)setError(errorMessage(cause));}
    finally{if(request.current===controller){request.current=null;if(!controller.signal.aborted)setBusy(false);}}
  }

  return <form className="domains-card notion-input typed-relation-form" aria-label="Créer une relation typée" onSubmit={submit}>
    <label htmlFor={prefix+'search'}>Rechercher une notion cible</label>
    <input id={prefix+'search'} type="search" ref={finder} value={search} disabled={busy}
      onChange={event=>{setSearch(event.currentTarget.value);setSelected('');setError('');}}/>
    {!candidates&&!loadError&&<p role="status">Chargement des notions disponibles…</p>}
    {loadError&&<><p role="alert" className="domains-error">{loadError}</p><button type="button" onClick={()=>setReload(n=>n+1)}>Réessayer la recherche</button></>}
    {candidates&&(!visible.length?<p>Aucune notion cible disponible pour ce filtre.</p>:<>
      <label htmlFor={prefix+'notion'}>Notion cible</label>
      <select id={prefix+'notion'} value={selected} disabled={busy} onChange={event=>{setSelected(event.currentTarget.value);setError('');}}>
        <option value="">Choisir une notion</option>
        {visible.map(target=><option key={target.notionId} value={target.notionId}>{target.name} — {hierarchy(target)}</option>)}
      </select>
      {destination&&<p className="notion-link-path">{hierarchy(destination)}</p>}
    </>)}
    <label htmlFor={prefix+'type'}>Type de relation</label>
    <select id={prefix+'type'} value={type} disabled={busy} onChange={event=>{
      setType(event.currentTarget.value as RelationType|'');setDirection('');setError('');
    }}>
      <option value="">Choisir un type</option>
      {options.map(([kind,name])=><option key={kind} value={kind}>{name}</option>)}
    </select>
    {needsDirection&&<><label htmlFor={prefix+'direction'}>Sens de la relation</label>
      <select id={prefix+'direction'} value={direction} disabled={busy} onChange={event=>{
        setDirection(event.currentTarget.value as 'outgoing'|'incoming'|'');setError('');
      }}>
        <option value="">Choisir un sens</option>
        <option value="outgoing">{relationSentence(type,'outgoing',notionName,destination?.name??'la notion cible')}</option>
        <option value="incoming">{relationSentence(type,'incoming',notionName,destination?.name??'la notion cible')}</option>
      </select></>}
    {type==='contradiction'&&<p>La contradiction est réciproque : aucun sens à choisir.</p>}
    {destination&&type&&(type==='contradiction'||direction)&&<p className="typed-confirmation">
      {relationSentence(type,type==='contradiction'?'symmetric':direction||'outgoing',notionName,destination.name)}
    </p>}
    <label htmlFor={prefix+'why'}>Justification (facultative)</label>
    <textarea id={prefix+'why'} maxLength={4000} rows={3} value={rationale} disabled={busy} placeholder="Décris la raison, une référence de source ou une évaluation."
      onChange={event=>setRationale(event.currentTarget.value)}/>
    {error&&<p role="alert" className="domains-error">{error}</p>}
    <div className="domains-actions">
      <button type="submit" disabled={!canCreate||busy}>{busy?'Création…':'Confirmer la relation'}</button>
      <button type="button" disabled={busy} onClick={onCancel}>Annuler</button>
    </div>
  </form>;
}
