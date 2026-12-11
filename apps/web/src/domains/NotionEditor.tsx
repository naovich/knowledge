import {Link} from '@tanstack/react-router';
import { useEffect,useId,useMemo,useRef,useState,type ChangeEvent,type ReactNode } from 'react';
import { NotionLinks } from './NotionLinks';
import { DomainApiError } from './domain-model';
import {passageLabel} from '../ui/wording';
import { asDraft,blankPracticalCase,blockLabels,getNotion,hasLocalNotionDraft,normalizeNotion,notionCaps,notionChanges,notionConflictFields,practicalCaseCaps,readNotionDraft,safeSourceUrl,saveNotion,shift,sourceLabels,storeNotionDraft,
  type BlockKind,type DraftBlock,type DraftSource,type Notion,type NotionBlock,type NotionDraft,type NotionScope,type NotionSource,type NotionTextKey,
} from './notion-model';

const fields:Record<NotionTextKey,string>={
  name:'Nom de la notion',title:'Titre de lecture (facultatif)',definition:'Définition courte',explanation:'Explication',example:'Exemple',caution:'Piège ou confusion fréquente',
};
const phaseLabels={saved:'Enregistré.',pending:'Modifications à enregistrer…',saving:'Enregistrement…',error:'Non enregistré.',conflict:'Conflit : modifications non enregistrées.',recovered:'Brouillon récupéré, non enregistré.',duplicate:'Nom déjà utilisé : modifications non enregistrées.'};
const debounceMs=450;
const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible d’enregistrer la notion. Réessaie.';
const isCode=(error:unknown,code:string)=>error instanceof DomainApiError&&error.code===code;

function NotionPreview({blocks,sources}:{blocks:NotionBlock[];sources:NotionSource[]}){
  function blockPreview(block:NotionBlock):ReactNode {
    switch(block.kind){
      case 'heading':return <p role="heading" aria-level={2} className="notion-preview-title">{block.text}</p>;
      case 'subheading':return <p role="heading" aria-level={3} className="notion-preview-subtitle">{block.text}</p>;
      case 'list':return <ul>{block.items.map((item,index)=><li key={index}>{item}</li>)}</ul>;
      case 'quote':return <blockquote>{block.text}</blockquote>;
      case 'example':return <p><strong>Exemple :</strong> {block.text}</p>;
      case 'caution':return <p><strong>Point d’attention :</strong> {block.text}</p>;
      case 'paragraph':return <p>{block.text}</p>;
    }
  }
  return <details className="notion-preview">
    <summary>Aperçu des blocs et des sources</summary>
    {blocks.length===0&&<p>Aucun bloc de lecture.</p>}
    {blocks.map((block,index)=><div key={index}>{blockPreview(block)}</div>)}
    {sources.filter(source=>Boolean(source.label)).length>0&&<><p><strong>Sources associées</strong></p><ul>{sources.filter(source=>Boolean(source.label)).map((source,index)=>{
      const href=source.url?safeSourceUrl(source.url):null;
      return <li key={index}>{sourceLabels[source.kind]} : {href?<a href={href} target="_blank" rel="noopener noreferrer">{source.label}</a>:source.label}{source.locator?' · '+source.locator:''}</li>;
    })}</ul></>}
  </details>;
}

export function NotionEditor({notion,scope,onUpdated,active=true,links=true}:{notion:Notion;scope:NotionScope;onUpdated:(notion:Notion)=>void;active?:boolean;links?:boolean}){
  const prefix=useId();
  const [restored]=useState(()=>readNotionDraft(scope,notion));
  const [saved,setSaved]=useState(restored?.baseline??notion),[draft,setDraft]=useState<NotionDraft>(()=>restored?.draft??asDraft(notion));
  const [phase,setPhase]=useState<keyof typeof phaseLabels>(()=>!restored?'saved':saved.revision===notion.revision?'recovered':'conflict');
  const [error,setError]=useState(''),[recoverable,setRecoverable]=useState(true);
  const [duplicateName,setDuplicateName]=useState<string|null>(null);
  const [remote,setRemote]=useState<Notion|null>(()=>phase==='conflict'?notion:null),[checking,setChecking]=useState(false);
  const live=useRef(draft),baseline=useRef(saved);
  const [nextBlock,setNextBlock]=useState<BlockKind>('paragraph');
  const request=useRef<AbortController|null>(null),lookup=useRef<AbortController|null>(null);
  const result=useMemo(()=>normalizeNotion(draft),[draft]);
  const dirty=Object.keys(notionChanges(saved,result.values)).length>0,invalid=Object.keys(result.issues).length>0;
  const overlaps=remote?notionConflictFields(saved,result.values,remote):[];
  const localDirty=hasLocalNotionDraft(saved,draft);
  useEffect(()=>()=>{request.current?.abort();lookup.current?.abort();},[]);
  useEffect(()=>{
    if(recoverable||!localDirty)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[recoverable,localDirty]);
  useEffect(()=>{
    // Only one write can be in flight. Updates advance the baseline; typing is
    // never replaced by a response received after the user entered more text.
    if(!dirty||invalid||(phase!=='pending'&&phase!=='saved'))return;
    const timer=setTimeout(()=>{
      if(request.current)return;
      const abort=new AbortController();
      request.current=abort;setPhase('saving');setError('');
      const patch=notionChanges(saved,result.values);
      void saveNotion(scope,saved.id,patch,saved.revision,abort.signal)
        .then(updated=>{
          if(!abort.signal.aborted){
            baseline.current=updated;
            setRecoverable(storeNotionDraft(scope,updated,live.current));
            setSaved(updated);onUpdated(updated);setPhase('saved');
          }
        })
        .catch(cause=>{
          if(abort.signal.aborted)return;
          if(isCode(cause,'DUPLICATE_NOTION')&&patch.name){
            if(normalizeNotion(live.current).values.name===patch.name){
              setDuplicateName(patch.name);setPhase('duplicate');
            }else setPhase('pending');
          }else{
            setPhase(isCode(cause,'STALE_REVISION')?'conflict':'error');setError(failure(cause));setRemote(null);
          }
        })
        .finally(()=>{if(request.current===abort)request.current=null;});
    },debounceMs);
    return ()=>clearTimeout(timer);
  },[dirty,invalid,phase,result,saved,scope,onUpdated]);

  function change(update:(previous:NotionDraft)=>NotionDraft){
    const next=update(live.current);
    live.current=next;
    setRecoverable(storeNotionDraft(scope,baseline.current,next));
    setDraft(next);
    if(phase==='saving'||phase==='conflict'||phase==='recovered'||phase==='error')return;
    if(phase==='duplicate'&&normalizeNotion(next).values.name===duplicateName)return;
    setDuplicateName(null);setPhase('pending');setError('');
  }
  async function loadRemote(){
    if(lookup.current)return;
    const abort=new AbortController();
    lookup.current=abort;setChecking(true);setError('');
    try{
      const latest=await getNotion(scope,saved.id,abort.signal);
      if(!abort.signal.aborted)setRemote(latest);
    }catch(cause){if(!abort.signal.aborted)setError(failure(cause));}
    finally{if(lookup.current===abort){lookup.current=null;if(!abort.signal.aborted)setChecking(false);}}
  }
  function reconcile(useMine:boolean){
    if(!remote||(useMine&&(invalid||overlaps.length>0)))return;
    const data=useMine?{...remote,...notionChanges(saved,result.values)}:remote;
    baseline.current=remote;live.current=asDraft(data);
    setRecoverable(storeNotionDraft(scope,remote,live.current));
    setSaved(remote);onUpdated(remote);setDraft(live.current);setPhase('saved');setRemote(null);setError('');
  }
  function patchBlock(key:string,update:Partial<Omit<DraftBlock,'key'>>){
    change(current=>({...current,blocks:current.blocks.map(block=>block.key===key?{...block,...update}:block)}));
  }
  function patchSource(key:string,update:Partial<Omit<DraftSource,'key'>>){
    change(current=>({...current,sources:current.sources.map(source=>source.key===key?{...source,...update}:source)}));
  }
  const status=invalid&&(phase==='saved'||phase==='pending')?'Modifications invalides non enregistrées.':phase==='saved'||phase==='pending'
    ?(dirty?phaseLabels.pending:phaseLabels.saved):phaseLabels[phase];

  return <div className="notion-editor">
    <p role="status">{status}</p>
    {saved.planOrigin?.kind==='s3-model-plan'&&<section aria-label="Passages cités lors de l’ajout">
      <p>Notion proposée par l’IA, ajoutée après confirmation. Voici les passages qu’elle citait :</p>
      <ul>{saved.planOrigin.refs.map(ref=><li key={JSON.stringify([ref.sourceId,ref.blockId])}>
        <Link to="/sources/$sourceId" params={{sourceId:ref.sourceId}}
          search={{domainId:scope.domainId,courseId:scope.courseId,block:ref.blockId,version:ref.preparedVersion}}>
          Ouvrir le {passageLabel(ref.blockId,undefined,false)}
        </Link>
      </li>)}</ul>
    </section>}
    <p>Les modifications valides sont enregistrées automatiquement. Les blocs organisent cette notion, sans créer de niveaux dans le cours.</p>
    {invalid&&<p className="domains-error" role="alert">Tant qu’un champ est invalide, aucune nouvelle modification de cette notion n’est enregistrée, même dans les autres champs. Corrige les champs signalés pour reprendre l’enregistrement.</p>}
    {(Object.keys(fields) as NotionTextKey[]).map(field=>{
      const id=prefix+field,issue=result.issues[field]||(field==='name'&&phase==='duplicate'
        ?'Une notion porte déjà ce nom dans cette section. Choisis un autre nom pour enregistrer tes modifications.':'');
      const input={id,value:draft[field],maxLength:notionCaps[field],onChange:(event:ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
        const value=event.currentTarget.value;change(current=>({...current,[field]:value}));
      },'aria-invalid':Boolean(issue),'aria-describedby':issue?id+'error':undefined};
      return <div key={field} className="notion-input">
        <label htmlFor={id}>{fields[field]}</label>
        {field==='name'||field==='title'?<input {...input} aria-required={field==='name'}/>:<textarea {...input} rows={field==='explanation'?4:2}/>}
        {issue&&<p id={id+'error'} className="domains-error" role="alert">{issue}</p>}
      </div>;
    })}
    <details className="notion-preview" open={draft.practicalCase?true:undefined}>
      <summary>Cas pratique de la notion</summary>
      <p>Prépare un scénario, une consigne et les critères à lire avant de répondre. Les indices apparaissent un à un. Le corrigé reste séparé.</p>
      {!draft.practicalCase?<button type="button" className="secondary"
        onClick={()=>change(current=>({...current,practicalCase:blankPracticalCase()}))}>Préparer un cas pratique</button>:
        <fieldset className="notion-group"><legend>Cas pratique</legend>
          {([
            ['context','Contexte du cas'],['instruction','Consigne du cas'],['criteria','Critères (un par ligne)'],['hint','Indices facultatifs (un par ligne)'],['referenceAnswer','Corrigé de référence'],
          ] as const).map(([field,label])=>{
            const id=prefix+'practical-'+field;
            return <div key={field} className="notion-input">
              <label htmlFor={id}>{label}</label>
              <textarea id={id} rows={field==='criteria'?4:3} maxLength={practicalCaseCaps[field]} value={draft.practicalCase?.[field]??''}
                aria-describedby={result.issues.practicalCase?prefix+'practical-error':undefined}
                onChange={event=>{
                  const value=event.currentTarget.value;
                  change(current=>current.practicalCase?{...current,practicalCase:{...current.practicalCase,[field]:value}}:current);
                }}/>
            </div>;
          })}
          {result.issues.practicalCase&&<p id={prefix+'practical-error'} className="domains-error" role="alert">{result.issues.practicalCase}</p>}
          <button type="button" className="secondary" onClick={()=>change(current=>({...current,practicalCase:null}))}>Retirer le cas pratique</button>
        </fieldset>}
    </details>
    <fieldset className="notion-group"><legend>Blocs de lecture</legend>
      {draft.blocks.length>0&&<ol className="notion-blocks">
        {draft.blocks.map((block,index)=>{
          const id=prefix+block.key,identity='Bloc '+(index+1)+' : '+blockLabels[block.kind],issue=result.issues[block.key];
          return <li key={block.key} className="domains-card">
            <label htmlFor={id}>{identity}</label>
            <textarea id={id} rows={block.kind==='heading'||block.kind==='subheading'?2:3} value={block.value}
              maxLength={block.kind==='list'?40039:4000} onChange={event=>patchBlock(block.key,{value:event.currentTarget.value})}
              aria-describedby={block.kind==='list'?id+'hint'+(issue?' '+id+'error':''):issue?id+'error':undefined} aria-invalid={Boolean(issue)}/>
            {block.kind==='list'&&<small id={id+'hint'}>Un élément de liste par ligne.</small>}
            {issue&&<p id={id+'error'} role="alert" className="domains-error">{issue}</p>}
            <div className="domains-actions">
              <button type="button" disabled={index===0} aria-label={'Monter '+identity} onClick={()=>change(current=>({...current,blocks:shift(current.blocks,index,-1)}))}>Monter</button>
              <button type="button" disabled={index===draft.blocks.length-1} aria-label={'Descendre '+identity} onClick={()=>change(current=>({...current,blocks:shift(current.blocks,index,1)}))}>Descendre</button>
              <button type="button" aria-label={'Retirer '+identity} onClick={()=>change(current=>({...current,blocks:current.blocks.filter(item=>item.key!==block.key)}))}>Retirer</button>
            </div>
          </li>;
        })}
      </ol>}
      <div className="domains-actions">
        <label htmlFor={prefix+'block'}>Type de bloc</label>
        <select id={prefix+'block'} value={nextBlock} onChange={event=>setNextBlock(event.currentTarget.value as BlockKind)}>
          {Object.entries(blockLabels).map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}
        </select>
        <button type="button" disabled={draft.blocks.length>=100} onClick={()=>{
          const block:DraftBlock={key:crypto.randomUUID(),kind:nextBlock,value:''};
          change(current=>({...current,blocks:[...current.blocks,block]}));
        }}>Ajouter un bloc</button>
      </div>
    </fieldset>
    <fieldset className="notion-group"><legend>Sources associées (facultatives)</legend>
      {draft.sources.map((source,index)=>{
        const id=prefix+source.key,indexLabel='Source '+(index+1),issue=result.issues[source.key];
        return <fieldset key={source.key} className="domains-card notion-input"><legend>{indexLabel}</legend>
          <label htmlFor={id+'kind'}>Type de source</label>
          <select id={id+'kind'} value={source.kind} onChange={event=>patchSource(source.key,{kind:event.currentTarget.value as DraftSource['kind']})}>
            {Object.entries(sourceLabels).map(([kind,label])=><option value={kind} key={kind}>{label}</option>)}
          </select>
          <label htmlFor={id+'label'}>Nom de la source</label>
          <input id={id+'label'} maxLength={160} value={source.label} onChange={event=>patchSource(source.key,{label:event.currentTarget.value})}/>
          <label htmlFor={id+'url'}>Lien HTTP ou HTTPS (facultatif)</label>
          <input id={id+'url'} type="url" maxLength={2048} value={source.url} onChange={event=>patchSource(source.key,{url:event.currentTarget.value})}/>
          <label htmlFor={id+'locator'}>Repère : page, minute ou passage (facultatif)</label>
          <input id={id+'locator'} maxLength={500} value={source.locator} onChange={event=>patchSource(source.key,{locator:event.currentTarget.value})}/>
          {issue&&<p className="domains-error" role="alert">{issue}</p>}
          <button type="button" aria-label={'Retirer '+indexLabel} onClick={()=>change(current=>({...current,sources:current.sources.filter(item=>item.key!==source.key)}))}>Retirer</button>
        </fieldset>;
      })}
      <button type="button" disabled={draft.sources.length>=30} onClick={()=>{
        const source:DraftSource={key:crypto.randomUUID(),kind:'document',label:'',url:'',locator:''};
        change(current=>({...current,sources:[...current.sources,source]}));
      }}>Ajouter une source</button>
    </fieldset>
    <NotionPreview blocks={result.values.blocks} sources={result.values.sources}/>
    {links&&<NotionLinks scope={scope} notionId={notion.id} notionName={saved.name} sources={saved.sources} active={active}/>}
    {phase==='error'&&<div className="domains-conflict">
      <p className="domains-error" role="alert">{error}</p>
      <p>Tes modifications sont toujours dans l’éditeur. Réessaie sans avoir à ressaisir le contenu.</p>
      <button type="button" disabled={!dirty||invalid} onClick={()=>{setPhase('pending');setError('');}}>Réessayer l’enregistrement</button>
    </div>}
    {!recoverable&&localDirty&&<p role="alert">Ce navigateur n’a pas pu conserver le brouillon. Copie tes saisies avant de quitter cette page.</p>}
    {phase==='recovered'&&<div className="domains-conflict">
      <p>Les saisies de cet onglet sont récupérées, sans nouvelle tentative automatique.</p>
      <div className="domains-actions">
        <button type="button" disabled={!dirty||invalid} onClick={()=>setPhase('pending')}>Reprendre l’enregistrement</button>
        <button type="button" onClick={()=>{
          live.current=asDraft(saved);setRecoverable(storeNotionDraft(scope,saved,live.current));setDraft(live.current);setPhase('saved');
        }}>Abandonner le brouillon</button>
      </div>
    </div>}
    {phase==='conflict'&&<div className="domains-conflict">
      <p role="alert">Cette notion a été modifiée ailleurs. Tes saisies sont conservées et n’écrasent pas la version enregistrée.</p>
      {error&&<p>{error}</p>}
      {!remote?<button type="button" disabled={checking} onClick={()=>void loadRemote()}>
        {checking?'Chargement…':'Voir la version enregistrée'}
      </button>:<>
        <p>Version enregistrée : <strong>{remote.name}</strong> · {remote.blocks.length} bloc(s), {remote.sources.length} source(s).</p>
        {overlaps.length>0?<p>Modifiés des deux côtés : {overlaps.map(key=>key==='blocks'?'blocs de lecture':key==='sources'?'sources associées':key==='practicalCase'?'cas pratique':fields[key]).join(', ')}.
          La réapplication est bloquée pour ne pas effacer l’autre version. Tu peux copier tes saisies, garder la version enregistrée puis réunir les deux versions manuellement.</p>:
          <p>Réappliquer conserve les champs modifiés ailleurs et n’envoie que tes modifications sans conflit.</p>}
        <details><summary>Comparer avec le contenu enregistré</summary>
          <dl>{(Object.keys(fields) as NotionTextKey[]).map(key=><div key={key}><dt>{fields[key]}</dt><dd>{remote[key]||'Non renseigné'}</dd></div>)}</dl>
          <NotionPreview blocks={remote.blocks} sources={remote.sources}/>
        </details>
        <div className="domains-actions">
          <button type="button" onClick={()=>reconcile(false)}>Garder la version enregistrée</button>
          <button type="button" disabled={invalid||overlaps.length>0} onClick={()=>reconcile(true)}>Réappliquer mes modifications</button>
        </div>
      </>}
    </div>}
  </div>;
}
