import {plainDisclosure,passageLabel} from '../ui/wording';
import {useDemoTools} from '../ui/demo-tools';
import {useEffect,useId,useRef,useState} from 'react';
import {Link,useNavigate} from '@tanstack/react-router';
import {errorMessage,listSources,readConceptCandidates,readSource,readSummary,sourceDisplayName,sourceOriginal,type Source} from '../api';
import type {Course,TargetLevel} from './course-model';
import {DomainApiError} from './domain-model';
import {applyCoursePlanDraft,readStructureSnapshot} from './structure-model';
import {
  applyS3MockCoursePlan,generateS3MockCoursePlan,readS3CoursePlanCapability,S3CoursePlanApiError,type S3Capability,type S3MockCoursePlanProposal,type S3MockCoursePlanApplied,
} from './s3-course-plan-api';
import {
  coursePlanLevelLabels,proposeCoursePlan,readCoursePlanDraft,removeCoursePlanDraft,storeCoursePlanDraft,
  type CoursePlanArtifact,type CoursePlanDraft,
} from './course-plan-model';
import {ModelPlanPreview} from './ModelPlanPreview';
import {TopicPlanPreview} from './TopicPlanPreview';

const name=sourceDisplayName;
const status:Record<Source['status'],string>={ready:'Prête',partial:'Partielle',empty:'Vide',error:'En erreur'};
const basis={
  's2-mock':'Notion déjà détectée en mode démonstration.',
  's1-outline':'Partie issue de la structure du document.',
  's1-block':'Partie issue d’un passage du document.',
} as const;
function Provenance({refs}:{refs:CoursePlanDraft['modules'][number]['refs']}){
  return <p className="course-plan-provenance"><strong>Provenance :</strong> {refs.length?refs.map((ref,index)=><span key={ref.sourceId+'-'+ref.blockId}>{index?', ':''}{ref.sourceName} · {passageLabel(ref.blockId,undefined,false)}{ref.page?<a href={sourceOriginal(ref.sourceId,ref.page)} target="_blank" rel="noopener noreferrer"> · page {ref.page}</a>:null}</span>):'aucun passage vérifié, à contrôler avant de l’ajouter'}</p>;
}
function S3Provenance({refs,domainId,courseId}:{refs:S3MockCoursePlanProposal['modules'][number]['items'][number]['refs'];domainId:string;courseId:string}){
  return <p className="course-plan-provenance"><strong>Provenance vérifiée :</strong> {refs.length?refs.map((ref,index)=><span key={ref.sourceId+'-'+ref.blockId}>{index?', ':''}
    <Link to="/sources/$sourceId" params={{sourceId:ref.sourceId}} search={{domainId,courseId,block:ref.blockId,version:ref.preparedVersion}}
      target="_blank" rel="noopener noreferrer">
      {ref.sourceName} · {passageLabel(ref.blockId,undefined,false)} (nouvel onglet)
    </Link>
    {ref.page?<a href={sourceOriginal(ref.sourceId,ref.page)} target="_blank" rel="noopener noreferrer"> · page {ref.page}</a>:null}
  </span>):'contenu simulé sans source'}</p>;
}

export function CoursePlanPanel({domainId,course,active,initialSourceId}:{domainId:string;course:Course;active:boolean;initialSourceId?:string}){
  const id=useId();
  const demo=useDemoTools();
  const [inventory,setInventory]=useState<{sources:Source[];unavailableCount:number}|null>(null);
  const [loading,setLoading]=useState(true),[loadError,setLoadError]=useState(''),[revision,setRevision]=useState(0);
  const [selected,setSelected]=useState<ReadonlySet<string>>(()=>new Set());
  const [level,setLevel]=useState<TargetLevel|''>(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [draft,setDraft]=useState<CoursePlanDraft|null>(()=>readCoursePlanDraft(course.id));
  const [s3Capability,setS3Capability]=useState<S3Capability|null>(null),[s3Busy,setS3Busy]=useState(false);
  const [s3Draft,setS3Draft]=useState<S3MockCoursePlanProposal|null>(null),[s3Dirty,setS3Dirty]=useState(false),[s3ReplaceConfirm,setS3ReplaceConfirm]=useState(false);
  const [s3Selection,setS3Selection]=useState<string|null>(null);
  const selectionKey=JSON.stringify([level,[...selected].sort()]);
  const s3SelectionChanged=s3Selection!==null&&s3Selection!==selectionKey;
  const [confirmS3,setConfirmS3]=useState(false),[applyingS3,setApplyingS3]=useState(false),[appliedS3,setAppliedS3]=useState<S3MockCoursePlanApplied|null>(null),[staleS3,setStaleS3]=useState(false);
  const confirmS3Ref=useRef<HTMLButtonElement>(null),integrateS3Ref=useRef<HTMLButtonElement>(null);
  const [dirty,setDirty]=useState(false),[replaceConfirm,setReplaceConfirm]=useState(false);
  const [integration,setIntegration]=useState<{structureRevision:number;existingNodes:number;existingModules:number}|null>(null);
  const [integrationBusy,setIntegrationBusy]=useState(false),[applied,setApplied]=useState(false);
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
  // E11-US03: opened from a book, the book is chosen once the list shows it ready, with the course's level as target.
  // The URL then forgets it, so a reload or a shared link keeps the learner's own later choice.
  const navigate=useNavigate(),initialApplied=useRef(false);
  useEffect(()=>{
    if(!initialSourceId||!inventory||initialApplied.current)return;
    initialApplied.current=true;
    const book=inventory.sources.find(source=>source.id===initialSourceId);
    if(book?.status==='ready'){setSelected(new Set([book.id]));setLevel(course.level);}
    else setNotice(book?'Le livre n’est pas entièrement préparé : choisis une source prête pour ce plan.':'Le livre n’est plus dans tes sources : choisis une source prête pour ce plan.');
    void navigate({from:'/domains',to:'/domains',search:previous=>({...previous,planSourceId:undefined}),replace:true});
  },[initialSourceId,inventory,course.level,navigate]);
  useEffect(()=>{if(confirmS3)confirmS3Ref.current?.focus();},[confirmS3]);
  useEffect(()=>{
    const abort=new AbortController();
    void readS3CoursePlanCapability(domainId,course.id,abort.signal)
      .then(value=>{if(!abort.signal.aborted)setS3Capability(value);})
      .catch(()=>{if(!abort.signal.aborted)setS3Capability({enabled:false,mode:'off',disclosure:'S3 mock — pas une IA'});});
    return ()=>abort.abort();
  },[domainId,course.id]);

  function choose(sourceId:string,checked:boolean){
    setSelected(current=>{const next=new Set(current);if(checked)next.add(sourceId);else next.delete(sourceId);return next;});
    setConfirmS3(false);setError('');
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
      setDraft(proposeCoursePlan({courseId:course.id,courseName:course.name,targetLevel:level,artifacts}));setIntegration(null);setApplied(false);
      setDirty(false);
      setNotice('Prévisualisation créée localement. Rien n’a été ajouté à la structure du cours.');
    }catch(cause){if(!abort.signal.aborted)setError(errorMessage(cause));}
    finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setBusy(false);}}
  }
  async function generateS3(confirmed=false){
    if(request.current)return;
    setError('');
    if(!level){setError('Choisis explicitement le niveau cible de cette proposition.');return;}
    if(!selected.size){setError('Choisis au moins une source prête.');return;}
    if(!s3Capability?.enabled){setError('La création de plan n’est pas activée. Le plan automatique reste disponible.');return;}
    if(s3Draft&&s3Dirty&&!confirmed){setS3ReplaceConfirm(true);return;}
    setS3ReplaceConfirm(false);setConfirmS3(false);setNotice('');
    const abort=new AbortController();request.current=abort;setS3Busy(true);
    try{
      const proposal=await generateS3MockCoursePlan(domainId,course.id,[...selected],level,abort.signal);
      if(!abort.signal.aborted){setS3Draft(proposal);setS3Selection(selectionKey);setS3Dirty(false);setAppliedS3(null);setStaleS3(false);setNotice('Plan de démonstration prêt. Le plan automatique et la structure du cours sont inchangés.');}
    }catch(cause){if(!abort.signal.aborted)setError(cause instanceof Error?cause.message:'Le plan de démonstration n’a pas pu être créé.');}
    finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setS3Busy(false);}}
  }
  async function applyConfirmedS3(){
    const adoption=s3Draft?.adoption;
    if(!confirmS3||!adoption?.eligible||s3SelectionChanged||s3Dirty||appliedS3||staleS3||request.current)return;
    const abort=new AbortController();request.current=abort;setApplyingS3(true);setError('');setNotice('');
    try{
      const result=await applyS3MockCoursePlan(domainId,course.id,adoption.proposalId,abort.signal);
      if(abort.signal.aborted)return;
      setAppliedS3(result);setConfirmS3(false);
      window.dispatchEvent(new CustomEvent('knowledge:course-structure-changed',{detail:{domainId,courseId:course.id}}));
      setNotice(result.replayed?'Ce plan est déjà intégré. Aucun doublon ajouté.':
        'Plan intégré : '+result.createdCount+' élément(s) ajouté(s), sans remplacer la structure existante.');
    }catch(cause){
      if(abort.signal.aborted)return;
      setConfirmS3(false);
      if(cause instanceof S3CoursePlanApiError&&cause.status===409){
        setStaleS3(true);setError('Cette proposition ne peut plus être appliquée. Vérifie la structure et recrée le plan.');
      }else{
        setStaleS3(true);setError('L’intégration n’a pas pu être confirmée. Vérifie la structure avant de recréer le plan.');
      }
    }finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setApplyingS3(false);}}
  }
  function changeS3Module(moduleId:string,value:string){
    setS3Draft(current=>current?{...current,modules:current.modules.map(module=>module.id===moduleId?{...module,title:value}:module)}:current);
    setS3Dirty(true);setConfirmS3(false);setNotice('Modifications du plan de démonstration non conservées.');
  }
  function changeS3Item(moduleId:string,itemId:string,field:'title'|'description',value:string){
    setS3Draft(current=>current?{...current,modules:current.modules.map(module=>module.id===moduleId?{
      ...module,items:module.items.map(item=>item.id===itemId?{...item,[field]:value}:item),
    }:module)}:current);
    setS3Dirty(true);setConfirmS3(false);setNotice('Modifications du plan de démonstration non conservées.');
  }
  function changeModule(moduleId:string,field:'title'|'description',value:string){
    setDraft(current=>current?{...current,modules:current.modules.map(module=>module.id===moduleId?{...module,[field]:value}:module)}:current);
    setDirty(true);setIntegration(null);setNotice('Modifications locales non conservées.');
  }
  function changeItem(moduleId:string,itemId:string,field:'title'|'description',value:string){
    setDraft(current=>current?{...current,modules:current.modules.map(module=>module.id===moduleId?{
      ...module,items:module.items.map(item=>item.id===itemId?{...item,[field]:value}:item),
    }:module)}:current);
    setDirty(true);setIntegration(null);setNotice('Modifications locales non conservées.');
  }
  function save(){
    if(!draft)return;
    const stored=storeCoursePlanDraft(draft);if(stored)setDirty(false);
    setNotice(stored?'Brouillon conservé dans ce navigateur. La structure du cours est inchangée.':'Impossible de conserver ce brouillon dans le navigateur.');
  }
  function discard(){
    removeCoursePlanDraft(course.id);setDraft(null);setDirty(false);setReplaceConfirm(false);setIntegration(null);setApplied(false);
    setNotice('Brouillon supprimé. La structure du cours est inchangée.');setUnavailable([]);
  }
  async function reviewIntegration(){
    if(!draft||request.current)return;
    setError('');setNotice('');setIntegration(null);
    if(!draft.title.trim()||!draft.modules.length||draft.modules.some(module=>!module.title.trim()||!module.items.length||
      module.items.some(item=>!item.title.trim()||!item.refs.length))){
      setError('Intégration refusée : le plan, chaque module et chaque partie doivent être nommés, et chaque partie doit conserver une référence source vérifiée.');return;
    }
    const abort=new AbortController();request.current=abort;setIntegrationBusy(true);
    try{
      const snapshot=await readStructureSnapshot(domainId,course.id,abort.signal);
      if(!abort.signal.aborted)setIntegration({structureRevision:snapshot.structureRevision,existingNodes:snapshot.nodes.length,
        existingModules:snapshot.nodes.filter(node=>node.kind==='module').length});
    }catch(cause){if(!abort.signal.aborted)setError(cause instanceof Error?cause.message:'Impossible de vérifier la structure actuelle.');}
    finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setIntegrationBusy(false);}}
  }
  async function applyIntegration(){
    if(!draft||!integration||request.current)return;
    const abort=new AbortController();request.current=abort;setIntegrationBusy(true);setError('');setNotice('');
    try{
      const result=await applyCoursePlanDraft(domainId,course.id,draft,integration.structureRevision,abort.signal);
      if(abort.signal.aborted)return;
      setApplied(true);setIntegration(null);setDirty(false);storeCoursePlanDraft(draft);
      window.dispatchEvent(new CustomEvent('knowledge:course-structure-changed',{detail:{domainId,courseId:course.id}}));
      setNotice(result.replayed?'Cette intégration avait déjà abouti : aucun doublon n’a été créé.':
        'Brouillon intégré : '+result.nodes.filter(node=>node.kind==='module').length+' module(s) et '+
        result.nodes.filter(node=>node.kind==='chapter').length+' chapitre(s) ajoutés. Les éléments existants sont inchangés.');
    }catch(cause){
      if(abort.signal.aborted)return;
      if(cause instanceof DomainApiError&&cause.code==='STALE_STRUCTURE_REVISION'){
        setIntegration(null);setError('La structure a changé depuis la vérification. Rien n’a été ajouté : vérifie de nouveau avant d’intégrer.');
      }else setError(cause instanceof Error?cause.message:'L’intégration n’a pas abouti. Rien n’a été ajouté.');
    }finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setIntegrationBusy(false);}}
  }
  const sources=inventory?.sources??[],ready=sources.filter(source=>source.status==='ready');
  return <section className="course-plan" aria-labelledby={id+'heading'}>
    <h5 id={id+'heading'}>Préparer un plan depuis des sources</h5>
    <p><strong>Plan automatique, sans IA.</strong> Il range les parties des documents et, quand elles existent, les notions déjà détectées. Ce n’est pas un plan pédagogique validé.</p>
    <p>Aucune action ici ne modifie la structure actuelle du cours.</p>
    {loading&&<p role="status">Chargement des sources disponibles…</p>}
    {loadError&&<><p role="alert" className="domains-error">{loadError}</p><button type="button" onClick={()=>setRevision(value=>value+1)}>Recharger les sources</button></>}
    {!loading&&!loadError&&<div className="course-plan-controls">
      {inventory?.unavailableCount?<p className="domains-warning" role="status">{inventory.unavailableCount} source(s) locale(s) sont illisibles et ne peuvent pas être sélectionnées.</p>:null}
      {!sources.length&&<p>Aucune source importée n’est disponible.</p>}
      {!!sources.length&&<fieldset><legend>Sources à utiliser</legend><ul className="course-plan-sources">
        {sources.map(source=><li key={source.id}>
          <label><input type="checkbox" checked={selected.has(source.id)} disabled={busy||s3Busy||applyingS3||source.status!=='ready'} onChange={event=>choose(source.id,event.currentTarget.checked)}/>
            <span><strong>{name(source)}</strong> — {status[source.status]}{source.status!=='ready'?' (indisponible pour ce plan)':''}</span>
          </label>
        </li>)}
      </ul></fieldset>}
      {!!sources.length&&<p>Cette sélection réutilise les sources prêtes de la bibliothèque, indépendamment du contexte proposé lors d’un nouvel import. Elle ne crée aucune association persistante avec ce cours.</p>}
      <label htmlFor={id+'level'}><strong>Niveau cible de la proposition</strong></label>
      <select id={id+'level'} value={level} disabled={busy||s3Busy||applyingS3} onChange={event=>{setConfirmS3(false);setLevel(event.currentTarget.value as TargetLevel|'');}}>
        <option value="">Choisir explicitement un niveau</option>
        {Object.entries(coursePlanLevelLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
      <button type="button" disabled={busy||s3Busy||applyingS3||!ready.length} onClick={()=>void generate()}>{busy?'Préparation de la prévisualisation…':'Créer la prévisualisation du plan'}</button>
      {demo&&<section className="domains-conflict" aria-label="Plan de démonstration">
        <p><strong>Mode démonstration, sans IA.</strong> Le plan est simulé à partir des documents déjà préparés. Rien n’est envoyé à une IA.</p>
        <button type="button" disabled={busy||s3Busy||applyingS3||!ready.length||!s3Capability?.enabled} onClick={()=>void generateS3()}>
          {s3Busy?'Préparation du plan de démonstration…':s3Capability===null?'Vérification du mode démonstration…':s3Capability.enabled?'Créer un plan de démonstration':'Mode démonstration désactivé'}
        </button>
      </section>}
    </div>}
    {active&&<ModelPlanPreview key={JSON.stringify([domainId,course.id])} domainId={domainId} courseId={course.id} targetLevel={level}
      sources={ready.filter(source=>selected.has(source.id)).map(source=>({id:source.id,name:name(source)}))}
      locked={loading||!!loadError||busy||s3Busy||applyingS3||integrationBusy}/>}
    <TopicPlanPreview domainId={domainId} course={course} capability={s3Capability}/>
    {replaceConfirm&&<aside className="domains-conflict" role="alert">
      <p>Ce brouillon contient des modifications non conservées. Confirme son remplacement par une nouvelle prévisualisation.</p>
      <div className="domains-actions"><button type="button" onClick={()=>void generate(true)}>Remplacer le brouillon non conservé</button>
        <button type="button" onClick={()=>setReplaceConfirm(false)}>Garder le brouillon actuel</button></div>
    </aside>}
    {s3ReplaceConfirm&&<aside className="domains-conflict" role="alert">
      <p>Le plan de démonstration contient des modifications. Confirme son remplacement ; le plan automatique restera intact.</p>
      <div className="domains-actions"><button type="button" onClick={()=>void generateS3(true)}>Remplacer le plan de démonstration</button>
        <button type="button" onClick={()=>setS3ReplaceConfirm(false)}>Garder le plan de démonstration</button></div>
    </aside>}
    {unavailable.length>0&&<p className="domains-warning" role="status">Sources devenues indisponibles, désélectionnées et exclues de la proposition : {unavailable.join(', ')}.</p>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
    {s3Draft&&<section className="course-plan-draft" aria-label="Plan de démonstration modifiable">
      <p className="course-plan-preview-label"><strong>{plainDisclosure(s3Draft.disclosure)}</strong> · Distinct du plan automatique · Niveau {coursePlanLevelLabels[s3Draft.targetLevel]}</p>
      <p>Ce plan reste séparé du plan automatique et n’est ajouté au cours qu’après confirmation.</p>
      <label htmlFor={id+'s3-title'}><strong>Titre du plan de démonstration</strong></label>
      <input id={id+'s3-title'} disabled={applyingS3} value={s3Draft.title} maxLength={240} onChange={event=>{setS3Draft({...s3Draft,title:event.currentTarget.value});setS3Dirty(true);setConfirmS3(false);setNotice('Modifications du plan de démonstration non conservées.');}}/>
      {s3Draft.modules.map((module,moduleIndex)=><section key={module.id} className="course-plan-module">
        <label><strong>Module {moduleIndex+1}</strong><input disabled={applyingS3} value={module.title} maxLength={240} onChange={event=>changeS3Module(module.id,event.currentTarget.value)}/></label>
        <ol>{module.items.map((item,itemIndex)=><li key={item.id}>
          <label><strong>Partie {itemIndex+1}</strong><input disabled={applyingS3} value={item.title} maxLength={240} onChange={event=>changeS3Item(module.id,item.id,'title',event.currentTarget.value)}/></label>
          <label>Objectif<textarea disabled={applyingS3} rows={2} value={item.description} maxLength={4000} onChange={event=>changeS3Item(module.id,item.id,'description',event.currentTarget.value)}/></label>
          <p>{item.provenance==='source'?'Contenu simulé, relié aux passages ci-dessous.':'Contenu simulé sans document.'}</p>
          <S3Provenance refs={item.refs} domainId={domainId} courseId={course.id}/>
        </li>)}</ol>
      </section>)}
      {s3Draft.warnings.length>0&&<p className="domains-warning">Le mode démonstration signale {s3Draft.warnings.length} avertissement(s) borné(s). Vérifie les sources avant toute réutilisation.</p>}
      {s3Draft.unusableSources.length>0&&<p className="domains-warning">Documents inutilisables pour ce plan : {s3Draft.unusableSources.map(source=>source.sourceId).join(', ')}.</p>}
      {s3SelectionChanged&&<p role="status">Cette proposition correspond à une sélection précédente. Recrée-la pour intégrer les sources et le niveau actuels.</p>}
      {s3Draft.adoption?.eligible&&<div className="domains-actions">
        <button ref={integrateS3Ref} type="button" disabled={s3SelectionChanged||s3Dirty||busy||s3Busy||integrationBusy||applyingS3||!!appliedS3||staleS3||confirmS3}
          onClick={()=>{setError('');setConfirmS3(true);}}>Intégrer le plan</button>
        {s3Dirty&&<p>Les modifications locales ne sont pas intégrables : recrée le plan ou modifie les éléments après intégration.</p>}
        {staleS3&&<p>Vérifie la structure du cours puis sélectionne « Créer un plan de démonstration » pour obtenir un nouvel aperçu.</p>}
        {appliedS3&&<Link to="/domains/$domainId/courses/$courseId" params={{domainId,courseId:course.id}}
          search={appliedS3.firstSectionId?{sectionId:appliedS3.firstSectionId}:{mode:'tree'}}>
          {appliedS3.firstSectionId?'Ouvrir la première section ajoutée':'Voir le plan du cours'}
        </Link>}
      </div>}
      {s3Draft.adoption&&!s3Draft.adoption.eligible&&<p className="domains-warning">{s3Draft.adoption.reason}</p>}
      {confirmS3&&!s3Dirty&&!s3SelectionChanged&&<aside aria-labelledby={id+'confirm-s3'} className="domains-conflict">
        <h6 id={id+'confirm-s3'}>Confirmer l’intégration du plan de démonstration</h6>
        <p>Les modules, chapitres et seules sections attestées sont ajoutés sans écraser le cours. Son niveau reste inchangé. Aucune notion, aucun tag et aucun lien n’est créé.</p>
        <div className="domains-actions">
          <button ref={confirmS3Ref} type="button" disabled={applyingS3} onClick={()=>void applyConfirmedS3()}>Confirmer l’intégration du plan</button>
          <button type="button" disabled={applyingS3} onClick={()=>{setConfirmS3(false);window.requestAnimationFrame(()=>integrateS3Ref.current?.focus());}}>Annuler</button>
        </div>
      </aside>}
      <button type="button" disabled={applyingS3||s3Busy} onClick={()=>{setS3Draft(null);setS3Selection(null);setS3Dirty(false);setS3ReplaceConfirm(false);setConfirmS3(false);setAppliedS3(null);setStaleS3(false);setNotice('Plan de démonstration supprimé. Le plan automatique et la structure sont inchangés.');}}>Supprimer le plan de démonstration</button>
    </section>}
    {draft&&<div className="course-plan-draft">
      <p className="course-plan-preview-label">Plan automatique modifiable · Niveau {coursePlanLevelLabels[draft.targetLevel]} · sans IA</p>
      <label htmlFor={id+'title'}><strong>Titre du plan</strong></label>
      <input id={id+'title'} value={draft.title} maxLength={160} onChange={event=>{setDraft({...draft,title:event.currentTarget.value});setDirty(true);setIntegration(null);setNotice('Modifications locales non conservées.');}}/>
      {draft.modules.map((module,moduleIndex)=><section key={module.id} className="course-plan-module">
        <label><strong>Module {moduleIndex+1}</strong><input value={module.title} maxLength={160} onChange={event=>changeModule(module.id,'title',event.currentTarget.value)}/></label>
        <label>Description<textarea rows={2} value={module.description} maxLength={4000} onChange={event=>changeModule(module.id,'description',event.currentTarget.value)}/></label>
        <p>{module.basis==='s2-mock'?'Description tirée d’un résumé déjà disponible (mode démonstration).':'Organisation reprise du document, sans résumé.'}</p>
        {module.basis==='s2-mock'&&<Provenance refs={module.refs}/>}
        {!module.items.length&&<p>Aucun passage exploitable n’a été retenu dans ce document.</p>}
        <ol>{module.items.map((item,itemIndex)=><li key={item.id}>
          <label><strong>Partie {itemIndex+1}</strong><input value={item.title} maxLength={160} onChange={event=>changeItem(module.id,item.id,'title',event.currentTarget.value)}/></label>
          <label>Description<textarea disabled={applyingS3} rows={2} value={item.description} maxLength={4000} onChange={event=>changeItem(module.id,item.id,'description',event.currentTarget.value)}/></label>
          <p>{basis[item.basis]}</p>
          <Provenance refs={item.refs}/>
        </li>)}</ol>
      </section>)}
      <div className="domains-actions"><button type="button" onClick={save}>Conserver ce brouillon</button><button type="button" onClick={discard}>Supprimer le brouillon</button></div>
      <section className="domains-conflict" aria-label="Intégrer le brouillon dans la structure">
        <h6>Intégrer explicitement ce brouillon</h6>
        <p>Cette tranche ajoute les modules et leurs parties comme chapitres, avec leur provenance. Elle ne renomme pas le cours, ne crée aucune section, notion, tag ou lien, et ne remplace aucun élément existant.</p>
        {!integration&&<button type="button" disabled={integrationBusy||applied} onClick={()=>void reviewIntegration()}>
          {integrationBusy?'Vérification…':applied?'Brouillon déjà intégré':'Vérifier l’intégration'}
        </button>}
        {integration&&<aside>
          <p><strong>Aperçu avant écriture :</strong> {integration.existingModules} module(s) et {integration.existingNodes} élément(s) existent déjà et seront conservés. Le brouillon ajoutera {draft.modules.length} module(s) et {draft.modules.reduce((count,module)=>count+module.items.length,0)} chapitre(s).</p>
          <p>Révision vérifiée : {integration.structureRevision}. Toute modification concurrente fera refuser l’écriture complète.</p>
          <div className="domains-actions"><button type="button" disabled={integrationBusy} onClick={()=>void applyIntegration()}>{integrationBusy?'Intégration…':'Intégrer ces éléments sans écraser'}</button>
            <button type="button" disabled={integrationBusy} onClick={()=>setIntegration(null)}>Annuler l’intégration</button></div>
        </aside>}
      </section>
    </div>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}
