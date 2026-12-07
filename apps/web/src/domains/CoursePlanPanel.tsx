import {useEffect,useId,useRef,useState} from 'react';
import {errorMessage,listSources,readConceptCandidates,readSource,readSummary,sourceOriginal,type Source} from '../api';
import type {Course,TargetLevel} from './course-model';
import {
  coursePlanLevelLabels,proposeCoursePlan,readCoursePlanDraft,removeCoursePlanDraft,storeCoursePlanDraft,
  type CoursePlanArtifact,type CoursePlanDraft,
} from './course-plan-model';

const name=(source:Source)=>source.kind==='text'?source.title||'Texte sans titre':source.filename;
const status:Record<Source['status'],string>={ready:'Prête',partial:'Partielle',empty:'Vide',error:'En erreur'};
const basis={
  's2-mock':'Notion issue d’un artefact S2 simulé déjà disponible.',
  's1-outline':'Partie issue de la structure préparée par S1.',
  's1-block':'Partie de repli issue d’un bloc préparé par S1.',
} as const;
function Provenance({refs}:{refs:CoursePlanDraft['modules'][number]['refs']}){
  return <p className="course-plan-provenance"><strong>Provenance :</strong> {refs.length?refs.map((ref,index)=><span key={ref.sourceId+'-'+ref.blockId}>{index?', ':''}{ref.sourceName} · bloc {ref.blockId}{ref.page?<a href={sourceOriginal(ref.sourceId,ref.page)} target="_blank" rel="noopener noreferrer"> · page {ref.page}</a>:null}</span>):'aucun bloc vérifié — à contrôler avant toute intégration'}</p>;
}

export function CoursePlanPanel({course}:{course:Course}){
  const id=useId();
  const [inventory,setInventory]=useState<{sources:Source[];unavailableCount:number}|null>(null);
  const [loading,setLoading]=useState(true),[loadError,setLoadError]=useState(''),[revision,setRevision]=useState(0);
  const [selected,setSelected]=useState<ReadonlySet<string>>(()=>new Set());
  const [level,setLevel]=useState<TargetLevel|''>(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [draft,setDraft]=useState<CoursePlanDraft|null>(()=>readCoursePlanDraft(course.id));
  const [dirty,setDirty]=useState(false),[replaceConfirm,setReplaceConfirm]=useState(false);
  const [notice,setNotice]=useState(draft?'Brouillon local récupéré. La structure du cours est inchangée.':'');
  const [unavailable,setUnavailable]=useState<string[]>([]);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>{
    const abort=new AbortController();setLoading(true);setLoadError('');
    void listSources('',abort.signal).then(result=>{if(!abort.signal.aborted){setInventory(result);setLoading(false);}})
      .catch(cause=>{if(!abort.signal.aborted){setLoadError(errorMessage(cause));setLoading(false);}});
    return ()=>abort.abort();
  },[revision]);
  useEffect(()=>()=>request.current?.abort(),[]);

  function choose(sourceId:string,checked:boolean){
    setSelected(current=>{const next=new Set(current);if(checked)next.add(sourceId);else next.delete(sourceId);return next;});
    setError('');
  }
  async function generate(confirmed=false){
    if(request.current)return;
    setError('');
    if(!level){setError('Choisis explicitement le niveau cible de cette proposition.');return;}
    if(!selected.size){setError('Choisis au moins une source prête.');return;}
    if(draft&&dirty&&!confirmed){setReplaceConfirm(true);return;}
    setNotice('');setUnavailable([]);setReplaceConfirm(false);
    const abort=new AbortController();request.current=abort;setBusy(true);
    try{
      const attempts=await Promise.all([...selected].map(async sourceId=>{
        try{
          const source=await readSource(sourceId,abort.signal);
          if(source.status!=='ready'||!source.prepared)throw new Error('SOURCE_NOT_READY');
          const [summary,concepts]=await Promise.all([
            readSummary(sourceId,abort.signal).catch(()=>null),
            readConceptCandidates(sourceId,abort.signal).catch(()=>null),
          ]);
          return {ok:true as const,artifact:{source,summary,concepts} satisfies CoursePlanArtifact};
        }catch(cause){if(abort.signal.aborted)throw cause;return {ok:false as const,sourceId};}
      }));
      if(abort.signal.aborted)return;
      const artifacts=attempts.flatMap(result=>result.ok?[result.artifact]:[]);
      const missing=attempts.flatMap(result=>result.ok?[]:[result.sourceId]);
      setSelected(current=>new Set([...current].filter(sourceId=>!missing.includes(sourceId))));
      setUnavailable(missing.map(sourceId=>{const source=sources.find(item=>item.id===sourceId);return source?name(source):sourceId;}));
      if(!artifacts.length){setError('Aucune des sources choisies n’est encore exploitable. Recharge la liste ou prépare-les depuis leur fiche.');return;}
      setDraft(proposeCoursePlan({courseId:course.id,courseName:course.name,targetLevel:level,artifacts}));
      setDirty(false);
      setNotice('Prévisualisation créée localement. Rien n’a été ajouté à la structure du cours.');
    }catch(cause){if(!abort.signal.aborted)setError(errorMessage(cause));}
    finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setBusy(false);}}
  }
  function changeModule(moduleId:string,field:'title'|'description',value:string){
    setDraft(current=>current?{...current,modules:current.modules.map(module=>module.id===moduleId?{...module,[field]:value}:module)}:current);
    setDirty(true);setNotice('Modifications locales non conservées.');
  }
  function changeItem(moduleId:string,itemId:string,field:'title'|'description',value:string){
    setDraft(current=>current?{...current,modules:current.modules.map(module=>module.id===moduleId?{
      ...module,items:module.items.map(item=>item.id===itemId?{...item,[field]:value}:item),
    }:module)}:current);
    setDirty(true);setNotice('Modifications locales non conservées.');
  }
  function save(){
    if(!draft)return;
    const stored=storeCoursePlanDraft(draft);if(stored)setDirty(false);
    setNotice(stored?'Brouillon conservé dans ce navigateur. La structure du cours est inchangée.':'Impossible de conserver ce brouillon dans le navigateur.');
  }
  function discard(){
    removeCoursePlanDraft(course.id);setDraft(null);setDirty(false);setReplaceConfirm(false);setNotice('Brouillon supprimé. La structure du cours est inchangée.');setUnavailable([]);
  }
  const sources=inventory?.sources??[],ready=sources.filter(source=>source.status==='ready');
  return <section className="course-plan" aria-labelledby={id+'heading'}>
    <h5 id={id+'heading'}>Préparer un plan depuis des sources</h5>
    <p><strong>Prévisualisation déterministe, sans S3.</strong> Elle range des blocs S1 et, lorsqu’ils existent déjà, des artefacts S2 simulés. Elle ne génère pas un plan pédagogique validé.</p>
    <p>Aucune action ici ne modifie la structure actuelle du cours.</p>
    {loading&&<p role="status">Chargement des sources disponibles…</p>}
    {loadError&&<><p role="alert" className="domains-error">{loadError}</p><button type="button" onClick={()=>setRevision(value=>value+1)}>Recharger les sources</button></>}
    {!loading&&!loadError&&<div className="course-plan-controls">
      {inventory?.unavailableCount?<p className="domains-warning" role="status">{inventory.unavailableCount} source(s) locale(s) sont illisibles et ne peuvent pas être sélectionnées.</p>:null}
      {!sources.length&&<p>Aucune source importée n’est disponible.</p>}
      {!!sources.length&&<fieldset><legend>Sources à utiliser</legend><ul className="course-plan-sources">
        {sources.map(source=><li key={source.id}>
          <label><input type="checkbox" checked={selected.has(source.id)} disabled={busy||source.status!=='ready'} onChange={event=>choose(source.id,event.currentTarget.checked)}/>
            <span><strong>{name(source)}</strong> — {status[source.status]}{source.status!=='ready'?' (indisponible pour ce plan)':''}</span>
          </label>
        </li>)}
      </ul></fieldset>}
      {!!sources.length&&<p>Cette sélection réutilise les sources prêtes de la bibliothèque, indépendamment du contexte proposé lors d’un nouvel import. Elle ne crée aucune association persistante avec ce cours.</p>}
      <label htmlFor={id+'level'}><strong>Niveau cible de la proposition</strong></label>
      <select id={id+'level'} value={level} disabled={busy} onChange={event=>setLevel(event.currentTarget.value as TargetLevel|'')}>
        <option value="">Choisir explicitement un niveau</option>
        {Object.entries(coursePlanLevelLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
      <button type="button" disabled={busy||!ready.length} onClick={()=>void generate()}>{busy?'Préparation de la prévisualisation…':'Créer la prévisualisation du plan'}</button>
    </div>}
    {replaceConfirm&&<aside className="domains-conflict" role="alert">
      <p>Ce brouillon contient des modifications non conservées. Confirme son remplacement par une nouvelle prévisualisation.</p>
      <div className="domains-actions"><button type="button" onClick={()=>void generate(true)}>Remplacer le brouillon non conservé</button>
        <button type="button" onClick={()=>setReplaceConfirm(false)}>Garder le brouillon actuel</button></div>
    </aside>}
    {unavailable.length>0&&<p className="domains-warning" role="status">Sources devenues indisponibles, désélectionnées et exclues de la proposition : {unavailable.join(', ')}.</p>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
    {draft&&<div className="course-plan-draft">
      <p className="course-plan-preview-label">Brouillon modifiable · Niveau {coursePlanLevelLabels[draft.targetLevel]} · S3 non disponible</p>
      <label htmlFor={id+'title'}><strong>Titre du plan</strong></label>
      <input id={id+'title'} value={draft.title} maxLength={160} onChange={event=>{setDraft({...draft,title:event.currentTarget.value});setDirty(true);setNotice('Modifications locales non conservées.');}}/>
      {draft.modules.map((module,moduleIndex)=><section key={module.id} className="course-plan-module">
        <label><strong>Module {moduleIndex+1}</strong><input value={module.title} maxLength={160} onChange={event=>changeModule(module.id,'title',event.currentTarget.value)}/></label>
        <label>Description<textarea rows={2} value={module.description} maxLength={4000} onChange={event=>changeModule(module.id,'description',event.currentTarget.value)}/></label>
        <p>{module.basis==='s2-mock'?'Description issue d’un résumé S2 simulé déjà disponible.':'Organisation déterministe de la source, sans résumé S2.'}</p>
        {module.basis==='s2-mock'&&<Provenance refs={module.refs}/>}
        {!module.items.length&&<p>Aucun bloc exploitable n’a été retenu pour cette source.</p>}
        <ol>{module.items.map((item,itemIndex)=><li key={item.id}>
          <label><strong>Partie {itemIndex+1}</strong><input value={item.title} maxLength={160} onChange={event=>changeItem(module.id,item.id,'title',event.currentTarget.value)}/></label>
          <label>Description<textarea rows={2} value={item.description} maxLength={4000} onChange={event=>changeItem(module.id,item.id,'description',event.currentTarget.value)}/></label>
          <p>{basis[item.basis]}</p>
          <Provenance refs={item.refs}/>
        </li>)}</ol>
      </section>)}
      <div className="domains-actions"><button type="button" onClick={save}>Conserver ce brouillon</button><button type="button" onClick={discard}>Supprimer le brouillon</button></div>
    </div>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}
