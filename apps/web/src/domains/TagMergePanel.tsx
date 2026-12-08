import {useEffect,useId,useRef,useState} from 'react';
import {domainRequest} from './domain-model';
import {tagDescription,type ScopeNames,type Tag,type TagScope} from './tag-model';

type Impact={name:string;context:Array<{name:string}>};
type MergeRecord={id:string;targetTag:Tag;sourceTags:Tag[];affectedCount:number;mergedAt:string};
type Preview={token:string;sourceTags:Tag[];targetTag:Tag;affectedCount:number;items:Impact[]};
const endpoint='/api/tag-merges';
const humanTime=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const scopeKey=(scope:TagScope)=>scope.kind==='global'?'global':scope.kind==='domain'?'domain:'+scope.domainId:'course:'+scope.domainId+':'+scope.courseId;
const failure=(error:unknown)=>error instanceof Error?error.message:'La fusion n’a pas pu aboutir.';

export function TagMergePanel({tags,names,onMerged}:{tags:Tag[];names:ScopeNames;onMerged:()=>void}){
  const suffix=useId(),[open,setOpen]=useState(false),[targetId,setTarget]=useState(''),[sources,setSources]=useState<string[]>([]);
  const [preview,setPreview]=useState<Preview|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [records,setRecords]=useState<MergeRecord[]|null>(null),[historyError,setHistoryError]=useState(''),[refresh,reload]=useState(0);
  const request=useRef<AbortController|null>(null);
  const target=tags.find(tag=>tag.id===targetId);
  const choices=target?tags.filter(tag=>tag.id!==target.id&&scopeKey(tag.scope)===scopeKey(target.scope)):[];
  useEffect(()=>{
    if(!open)return;
    const c=new AbortController();setHistoryError('');
    domainRequest<{merges:MergeRecord[]}>(endpoint,c.signal).then(result=>{
      if(!Array.isArray(result.merges))throw Error('Historique invalide.');
      if(!c.signal.aborted)setRecords(result.merges);
    }).catch(error=>{if(!c.signal.aborted)setHistoryError(failure(error));});
    return ()=>c.abort();
  },[open,refresh]);
  useEffect(()=>()=>{request.current?.abort();},[]);
  const selected=sources.filter(id=>choices.some(choice=>choice.id===id));
  const signature=JSON.stringify({targetId,selected});
  const previewSignature=useRef('');
  const usable=preview!==null&&previewSignature.current===signature;
  async function run(confirm:boolean){
    if(request.current||!target||!selected.length||(confirm&&(!usable||!preview)))return;
    const controller=new AbortController();request.current=controller;setBusy(true);setError('');setNotice('');
    const input={sourceTagIds:selected,targetTagId:target.id};
    try{
      if(confirm){
        const {merge}=await domainRequest<{merge:MergeRecord}>(endpoint,controller.signal,'POST',{...input,token:preview!.token,confirm:true});
        if(controller.signal.aborted)return;
        setPreview(null);setSources([]);setTarget('');
        setNotice('Fusion effectuée vers « '+merge.targetTag.label+' ». Aucun contenu n’a été supprimé.');
        reload(n=>n+1);onMerged();
      }else{
        setPreview(null);
        const result=await domainRequest<Preview>(endpoint+'/preview',controller.signal,'POST',input);
        if(controller.signal.aborted)return;
        if(!result.token||result.targetTag?.id!==target.id||!Array.isArray(result.items)||!Array.isArray(result.sourceTags)||
          !Number.isSafeInteger(result.affectedCount)||result.affectedCount!==result.items.length||
          JSON.stringify(result.sourceTags.map(tag=>tag.id).sort())!==JSON.stringify([...selected].sort()))
          throw Error('Aperçu de fusion incomplet ou invalide. Aucun tag n’a été fusionné.');
        previewSignature.current=signature;setPreview(result);
      }
    }catch(error){if(!controller.signal.aborted){setPreview(null);setError(failure(error));}}
    finally{if(request.current===controller){request.current=null;if(!controller.signal.aborted)setBusy(false);}}
  }
  function toggle(id:string,checked:boolean){
    setSources(current=>checked?[...current,id]:current.filter(old=>old!==id));
    setPreview(null);setError('');setNotice('');
  }
  return <details className="domains-card tag-merge-panel" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Fusionner des tags</summary>
    {open&&<div aria-busy={busy}>
      <p>Choisis un tag final, puis vérifie les contenus concernés. Seuls les tags de même portée peuvent être fusionnés. Un même libellé ne signifie pas que deux tags ont le même sens.</p>
      <div className="field">
        <label htmlFor={suffix+'target'}>Tag final à conserver</label>
        <select id={suffix+'target'} value={targetId} disabled={busy} onChange={event=>{
          setTarget(event.currentTarget.value);setSources([]);setPreview(null);setError('');setNotice('');
        }}>
          <option value="">Choisir un tag final…</option>
          {tags.map(tag=><option key={tag.id} value={tag.id}>{tagDescription(tag,names)}</option>)}
        </select>
      </div>
      {target&&<fieldset disabled={busy}><legend>Tags à rattacher au tag final</legend>
        {!choices.length?<p>Aucun autre tag de même portée.</p>:choices.map(choice=><label key={choice.id} style={{display:'block'}}>
          <input type="checkbox" checked={selected.includes(choice.id)} disabled={!selected.includes(choice.id)&&selected.length>=19}
            onChange={event=>toggle(choice.id,event.currentTarget.checked)}/> {tagDescription(choice,names)}
        </label>)}
      </fieldset>}
      <button type="button" className="secondary" disabled={busy||!target||!selected.length} onClick={()=>void run(false)}>Voir l’impact de la fusion</button>
      {usable&&<section aria-label="Aperçu avant fusion">
        <h3>Aperçu avant fusion</h3>
        <p>Tag conservé : {tagDescription(preview.targetTag,names)}.</p>
        <p>{preview.affectedCount} contenu{preview.affectedCount===1?'':'s'} concerné{preview.affectedCount===1?'':'s'}. Les anciens tags ne seront plus proposés.</p>
        {!!preview.items.length&&<ul>{preview.items.map((row,i)=><li key={i}>{row.name}{row.context.length?' · '+row.context.map(item=>item.name).join(' → '):''}</li>)}</ul>}
        <div className="domains-actions">
          <button type="button" disabled={busy} onClick={()=>void run(true)}>Confirmer la fusion</button>
          <button type="button" disabled={busy} onClick={()=>setPreview(null)}>Annuler l’aperçu</button>
        </div>
      </section>}
      {busy&&<p role="status">Opération en cours…</p>}
      {error&&<p role="alert" className="domains-error">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
      <section aria-label="Historique des fusions">
        <h3>Historique des fusions</h3>
        {historyError&&<div role="alert"><p>{historyError}</p><button type="button" onClick={()=>reload(n=>n+1)}>Réessayer</button></div>}
        {!records&&!historyError&&<p role="status">Chargement de l’historique…</p>}
        {records?.length===0&&<p>Aucune fusion enregistrée.</p>}
        {!!records?.length&&<ul>{records.map(item=><li key={item.id}>
          <strong>{tagDescription(item.targetTag,names)}</strong>{' ← '}
          {item.sourceTags.map(tag=>tagDescription(tag,names)).join(', ')}{' · '+item.affectedCount+' contenu(s) · '}
          <time dateTime={item.mergedAt}>{humanTime.format(new Date(item.mergedAt))}</time>
        </li>)}</ul>}
      </section>
    </div>}
  </details>;
}
