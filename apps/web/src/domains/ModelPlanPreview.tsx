import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {sourceOriginal} from '../api';
import {ModelPlanLinkAdoption} from './ModelPlanLinkAdoption';
import {ModelPlanNotionAdoption,type AdoptedPlanNotion} from './ModelPlanNotionAdoption';
import {ModelPlanTagAdoption} from './ModelPlanTagAdoption';
import {ModelPlanStructureApplication} from './ModelPlanStructureApplication';
import {ModelPreviewReport} from './ModelPreviewReport';
import {coursePlanLevelLabels} from './course-plan-model';
import {describePlanSourceCoverage} from './plan-source-coverage';
import type {TargetLevel} from './course-model';
import {passageLabel} from '../ui/wording';
import {generateS3ModelCoursePlan,readS3ModelPlanEnabled,S3CoursePlanApiError,suggestedAppliedSection,type AppliedModelSection,type S3ModelCoursePlanProposal,type S3SuggestedNotion} from './s3-course-plan-api';

type SourceChoice={id:string;name:string};
type PlanRef=S3ModelCoursePlanProposal['modules'][number]['items'][number]['refs'][number];
const refKey=(ref:PlanRef)=>JSON.stringify([ref.sourceId,ref.blockId]);
const refText=(ref:PlanRef)=>`${ref.sourceName} · ${passageLabel(ref.blockId,undefined,false)}${ref.page?` · page ${ref.page}`:''}`;
type Selection={key:string;sources:SourceChoice[];targetLevel:TargetLevel};
function coverageLabel(source:ReturnType<typeof describePlanSourceCoverage>[number]){
  if(source.status==='cited')return source.citation.count===1?'Citée dans une partie.':`Citée dans ${source.citation.count} parties.`;
  return source.status==='not_cited'?'Aucune partie ne cite cette source.':'Source non exploitable pour cet aperçu.';
}

function linkLabels(plan:S3ModelCoursePlanProposal){
  const notions=new Map(plan.modules.flatMap(module=>module.items.flatMap(item=>(item.suggestedNotions??[])
    .map(notion=>[notion.id,notion] as const))));
  return (plan.suggestedLinks??[]).flatMap(link=>{
    const from=notions.get(link.fromNotionId),to=notions.get(link.toNotionId);
    const adoptable=[from,to].every(notion=>notion&&notion.label.length<=160&&notion.refs.length<=30&&!/[\r\n\t]/u.test(notion.label));
    return from&&to?[{key:JSON.stringify([link.fromNotionId,link.toNotionId]),from:from.label,to:to.label,pair:link,adoptable}]:[];
  });
}
const tagScope={course:'ce cours',domain:'ce domaine',global:'la bibliothèque'} as const;
function tagsWithNotions(plan:S3ModelCoursePlanProposal){
  const labels=new Map(plan.modules.flatMap(module=>module.items.flatMap(item=>(item.suggestedNotions??[])
    .map(notion=>[notion.id,notion.label] as const))));
  return (plan.suggestedTags??[]).flatMap((tag,index)=>{
    const label=labels.get(tag.notionId);
    return label?[{...tag,index,notionLabel:label}]:[];
  });
}
const messages:Record<string,string>={
  S3_MODEL_PREVIEW_DISABLED:'Le pilote en mode modèle est désactivé.',
  S3_SOURCE_TEXT_AUTHORIZATION_REQUIRED:'L’autorisation explicite est requise pour chaque demande.',
  INVALID_S3_SELECTION:'Vérifie les sources et le niveau choisis.',
  S3_SOURCE_CHANGED:'Une source a changé. Vérifie la sélection puis autorise une nouvelle demande.',
  S3_COURSE_CHANGED:'Le cours a changé. Relance la vérification avant une nouvelle demande.',
  S3_STRUCTURE_CHANGED:'Le plan du cours a changé. Vérifie le cours avant une nouvelle demande.',
  S3_INVALID_RESPONSE:'La réponse reçue ne correspond pas à la demande ou à ses sources. Aucun nouvel aperçu n’a été affiché. Tu peux relancer la demande.',
  S3_TIMEOUT:'Le modèle n’a pas répondu à temps. Rien n’a été ajouté au cours. Tu peux relancer la demande ou choisir moins de sources.',
};

export function ModelPlanPreview({domainId,courseId,sources,targetLevel,locked}:{
  domainId:string;courseId:string;sources:SourceChoice[];targetLevel:TargetLevel|'';locked:boolean;
}){
  const id=useId(),review=useRef<HTMLHeadingElement>(null),resultHeading=useRef<HTMLHeadingElement>(null);
  const request=useRef<AbortController|null>(null),prepareButton=useRef<HTMLButtonElement>(null);
  const [enabled,setEnabled]=useState(false),[confirmed,setConfirmed]=useState<Selection|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [result,setResult]=useState<{plan:S3ModelCoursePlanProposal;selection:Selection;appliedSections?:AppliedModelSection[];adopted?:Map<string,AdoptedPlanNotion>}|null>(null);
  const [adopting,setAdopting]=useState<S3SuggestedNotion|null>(null);
  const selectionKey=JSON.stringify([targetLevel,sources.map(source=>[source.id,source.name])]);
  const active=confirmed?.key===selectionKey?confirmed:null;
  useEffect(()=>{
    const abort=new AbortController();
    void readS3ModelPlanEnabled(domainId,courseId,abort.signal)
      .then(value=>{if(!abort.signal.aborted)setEnabled(value);})
      .catch(()=>{if(!abort.signal.aborted)setEnabled(false);});
    return ()=>{abort.abort();request.current?.abort();request.current=null;};
  },[domainId,courseId]);
  useEffect(()=>{setConfirmed(null);setAdopting(null);},[selectionKey]);
  useEffect(()=>{if(active)review.current?.focus();},[active]);
  const displayedSelection=result?.selection;
  useEffect(()=>{if(displayedSelection)resultHeading.current?.focus();},[displayedSelection]);

  function prepare(){
    if(!enabled||locked||busy||!targetLevel||!sources.length)return;
    setError('');setNotice('');
    setConfirmed({key:selectionKey,sources,targetLevel});
  }
  async function send(){
    if(!enabled||locked||!active||request.current)return;
    const selection=active;
    setConfirmed(null);setAdopting(null);setBusy(true);setError('');setNotice('');
    const abort=new AbortController();request.current=abort;
    try{
      const plan=await generateS3ModelCoursePlan(domainId,courseId,{
        sourceIds:selection.sources.map(source=>source.id),targetLevel:selection.targetLevel,authorizeSourceText:true,
      },abort.signal);
      if(!abort.signal.aborted)setResult({plan,selection});
    }catch(cause){
      if(!abort.signal.aborted)setError(cause instanceof S3CoursePlanApiError?
        messages[cause.code]??'Le service en mode modèle est indisponible. Aucun nouvel aperçu n’a été affiché.':
        'La demande n’a pas abouti. Aucun nouvel aperçu n’a été affiché.');
    }finally{
      if(request.current===abort){request.current=null;setBusy(false);}
    }
  }
  function cancel(sent:boolean){
    request.current?.abort();request.current=null;setBusy(false);setConfirmed(null);
    setNotice(sent?'Attente interrompue. Si le texte a déjà été envoyé, l’annulation ne le retire pas du service.':'Annulé avant tout envoi.');
    requestAnimationFrame(()=>prepareButton.current?.focus());
  }
  function downloadPreview(){
    if(!result||result.selection.key!==selectionKey)return;
    const {plan,selection}=result;
    // Keep references as text, not executable markup or remote links.
    const lines=[plan.title,'',`Aperçu de plan · Niveau ${coursePlanLevelLabels[plan.targetLevel]}`,
      'Sources sélectionnées : '+selection.sources.map(source=>source.name).join(', '),'',
      'Export de l’aperçu initial : aucun ajout au cours par ce téléchargement.',''];
    lines.push('Couverture des sources :',...describePlanSourceCoverage(selection.sources,plan)
      .map(source=>`  - ${source.name} : ${coverageLabel(source)}`),'');
    for(const [index,module] of plan.modules.entries()){
      lines.push(`${index+1}. ${module.title}`);
      for(const [itemIndex,item] of module.items.entries()){
        lines.push(`  ${index+1}.${itemIndex+1} ${item.title}`,`  ${item.description}`);
        if(item.provenance==='generated')lines.push('  Contenu proposé sans référence source.');
        else for(const ref of item.refs)lines.push(`  Source : ${refText(ref)}`);
        if(item.suggestedNotions?.length){
          lines.push('  Notions suggérées dans l’aperçu initial :');
          for(const notion of item.suggestedNotions){
            lines.push(`  - ${notion.label}${notion.definition?` : ${notion.definition}`:''}`);
            for(const ref of notion.refs)lines.push(`    Passage cité : ${refText(ref)}`);
          }
        }
      }
      lines.push('');
    }
    const links=linkLabels(plan);
    if(links.length){
      lines.push('Liens simples suggérés (non ajoutés au cours) :');
      for(const {from,to} of links)lines.push(`  - ${from} ↔ ${to}`);
      lines.push('');
    }
    const tags=tagsWithNotions(plan);
    if(tags.length){
      lines.push('Tags suggérés (non ajoutés au cours) :');
      for(const tag of tags)lines.push(`  - ${tag.label} · ${tag.notionLabel} : ${tag.context}`);
      lines.push('');
    }
    if(plan.warnings.length)lines.push(`${plan.warnings.length} avertissement(s) de préparation : vérifie les sources avant utilisation.`);
    if(plan.unusableSources.length)lines.push('Sources non utilisables : '+plan.unusableSources.map(item=>
      selection.sources.find(source=>source.id===item.sourceId)?.name??item.sourceId).join(', ')+'.');
    const url=URL.createObjectURL(new Blob([lines.join('\n')+'\n'],{type:'text/plain;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;link.download='knowledge-apercu-plan.txt';link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
  }

  const refLink=(ref:PlanRef)=><>
    <Link to="/sources/$sourceId" params={{sourceId:ref.sourceId}} search={{domainId,courseId,block:ref.blockId,version:ref.preparedVersion}}
      target="_blank" rel="noopener noreferrer">
      {ref.sourceName} · {passageLabel(ref.blockId,undefined,false)} (nouvel onglet)
    </Link>
    {ref.page?<> · <a href={sourceOriginal(ref.sourceId,ref.page)} target="_blank" rel="noopener noreferrer">{ref.sourceName} · page {ref.page}</a></>:null}
  </>;

  if(!enabled)return null;
  const coverage=result?describePlanSourceCoverage(result.selection.sources,result.plan):[];
  const links=result?linkLabels(result.plan):[];
  const tags=result?tagsWithNotions(result.plan):[];
  return <section className="domains-conflict" aria-labelledby={id+'pilot'} aria-busy={busy}>
    <h6 id={id+'pilot'}>Plan proposé par l’IA</h6>
    <p>La demande peut transmettre au modèle le texte préparé des seules sources sélectionnées. L’aperçu seul n’ajoute rien au cours.</p>
    <button ref={prepareButton} type="button" disabled={locked||busy||!targetLevel||!sources.length||!!active} onClick={prepare}>Vérifier l’envoi des sources</button>
    {active&&<aside aria-labelledby={id+'review'}>
      <h6 id={id+'review'} tabIndex={-1} ref={review}>Vérifier les sources avant envoi</h6>
      <p>Niveau : {coursePlanLevelLabels[active.targetLevel]}. Le texte préparé de ces sources peut être transmis au modèle :</p>
      <ul>{active.sources.map(source=><li key={source.id}>{source.name}</li>)}</ul>
      <div className="domains-actions">
        <button type="button" className="primary" disabled={locked} onClick={()=>void send()}>Autoriser l’envoi et créer l’aperçu</button>
        <button type="button" onClick={()=>cancel(false)}>Annuler avant envoi</button>
      </div>
    </aside>}
    {busy&&<div className="domains-actions">
      <p role="status">Aperçu en cours… La génération par le modèle peut prendre jusqu’à trois minutes.</p>
      <button type="button" onClick={()=>cancel(true)}>Arrêter d’attendre</button>
    </div>}
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
    {result&&<section aria-labelledby={id+'result'} className="course-plan-draft">
      <h6 id={id+'result'} tabIndex={-1} ref={resultHeading}>{result.plan.title}</h6>
      <p>Résultat en lecture seule · Niveau {coursePlanLevelLabels[result.plan.targetLevel]}.</p>
      {result.selection.key!==selectionKey&&<p role="status">Cet aperçu correspond à une sélection précédente. Vérifie la sélection actuelle et autorise un nouvel aperçu pour l’actualiser.</p>}
      <section aria-labelledby={id+'source-coverage'}>
        <h6 id={id+'source-coverage'}>Couverture des sources</h6>
        <p>Chaque ligne indique si cet aperçu cite la source dans une partie du plan. Une source non citée a pu contribuer à l’aperçu.</p>
        <ul>{coverage.map(source=><li key={source.id}>
          <strong>{source.name}</strong> · {coverageLabel(source)}{source.status==='cited'?<>
            {' '}<button type="button" aria-label={'Voir la première citation de '+source.name}
              onClick={()=>document.getElementById(id+'part-'+source.citation.first)?.focus()}>
              Voir la première citation
            </button>
          </>:null}
        </li>)}</ul>
      </section>
      {result.plan.modules.map((module,moduleIndex)=><section key={module.id} className="course-plan-module">
        <p><strong>{module.title}</strong></p>
        <ol>{module.items.map((item,itemIndex)=><li key={item.id} id={id+'part-'+moduleIndex+'-'+itemIndex} tabIndex={-1}>
          <p><strong>{item.title}</strong> : {item.description}</p>
          {item.provenance==='generated'?<p>Contenu proposé sans référence source.</p>:
            <ul aria-label="Passages cités">{item.refs.map(ref=><li key={refKey(ref)}>{refLink(ref)}</li>)}</ul>}
          {!!item.suggestedNotions?.length&&<section className="course-plan-suggested-notions" aria-labelledby={id+'notions-'+module.id+'-'+item.id}>
            <p id={id+'notions-'+module.id+'-'+item.id}><strong>Notions suggérées</strong></p>
            <p>Suggestions du modèle, liées aux passages cités. Elles ne sont pas ajoutées automatiquement. Confirme celles que tu veux garder dans ce cours.</p>
            <ul>{item.suggestedNotions.map(notion=>{
              const adopted=result.adopted?.get(notion.id);
              const showingResult=adopting?.id===notion.id;
              return <li key={notion.id}>
              <p><strong>{notion.label}</strong>{notion.definition?<> : {notion.definition}</>:null}</p>
              <ul aria-label={'Passages cités pour la notion '+notion.label}>{notion.refs.map(ref=><li key={refKey(ref)}>{refLink(ref)}</li>)}</ul>
              {adopted&&!showingResult?<p>Ajout confirm&eacute; dans cet aperçu. <Link
                to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
                params={{domainId,courseId,...adopted}}>Ouvrir « {notion.label} »</Link></p>:null}
              {!adopted&&result.plan.notionReceipt&&result.selection.key===selectionKey&&notion.label.length<=160&&notion.refs.length<=30&&
                !/[\r\n\t]/u.test(notion.label)&&<button type="button" disabled={locked||busy||adopting!==null}
                  onClick={()=>setAdopting(notion)}>Préparer l’ajout de « {notion.label} »</button>}
              {showingResult&&result.plan.notionReceipt&&result.selection.key===selectionKey&&
                <ModelPlanNotionAdoption key={result.plan.notionReceipt.id+':'+notion.id} domainId={domainId} courseId={courseId}
                  notion={notion} receipt={result.plan.notionReceipt.id}
                  suggestedSectionId={suggestedAppliedSection(result.appliedSections,module.id,item.id)} locked={locked||busy}
                  onAdded={saved=>setResult(current=>{
                    if(!current||current.selection!==result.selection||
                      current.plan.notionReceipt?.id!==result.plan.notionReceipt?.id)return current;
                    return {...current,adopted:new Map(current.adopted).set(notion.id,
                      {sectionId:saved.sectionId,notionId:saved.notionId})};
                  })}
                  onCancel={()=>setAdopting(null)}/>}

            </li>;})}</ul>
          </section>}
        </li>)}</ol>
      </section>)}
      {result.plan.structureApplication&&result.selection.key===selectionKey&&!busy&&!active&&
        <ModelPlanStructureApplication
          key={result.plan.structureApplication.eligible?result.plan.structureApplication.proposalId:'unusable'}
          domainId={domainId} courseId={courseId} application={result.plan.structureApplication} locked={locked||adopting!==null}
          onApplied={(receipt,appliedSections)=>setResult(current=>current&&current.plan.structureApplication===result.plan.structureApplication?
            {...current,appliedSections,plan:{...current.plan,notionReceipt:receipt}}:current)}/>}
      {links.length>0&&<section aria-labelledby={id+'links'}>
        <h6 id={id+'links'}>Liens simples suggérés</h6>
        <p>Tu peux confirmer un lien simple après avoir ajouté les deux notions. Aucun prérequis n’est créé.</p>
        <ul>{links.map(({key,from,to,pair,adoptable})=><li key={key}>
          <span>{from} ↔ {to}</span>
          {adoptable&&result.plan.notionReceipt&&result.selection.key===selectionKey&&!busy&&!active&&
            <ModelPlanLinkAdoption key={result.plan.notionReceipt.id+key} domainId={domainId} courseId={courseId}
              receipt={result.plan.notionReceipt.id} pair={pair} from={from} to={to} locked={locked||adopting!==null}/>}
        </li>)}</ul>
      </section>}
      {tags.length>0&&<section aria-labelledby={id+'tags'}>
        <h6 id={id+'tags'}>Tags suggérés pour ce cours</h6>
        <p>Les rapprochements se basent sur le libellé et le contexte écrits. Il faut confirmer avant d’associer un tag ; aucune fusion n’est automatique.</p>
        <ul>{tags.map(tag=><li key={JSON.stringify([tag.notionId,tag.label,tag.context])}>
          <p><strong>{tag.label}</strong> · {tag.notionLabel} : {tag.context}</p>
          {tag.match==='none'?<p>Aucun tag visible avec ce libellé.</p>:
            <>
              <p>{tag.match==='exact-context'?'Un tag a le même libellé et le même contexte écrits.':'Vérifie le sens avant de réutiliser un tag.'}</p>
              <ul>{tag.candidates.map((candidate,index)=><li key={index}>
                {candidate.label} · {tagScope[candidate.scope]} : {candidate.description||'aucun contexte renseigné'}
              </li>)}</ul>
              {tag.count>tag.candidates.length&&<p>{tag.count-tag.candidates.length} autre(s) tag(s) homonyme(s) non affiché(s).</p>}
            </>}
          {result.plan.notionReceipt&&result.selection.key===selectionKey&&!busy&&!active&&
            <ModelPlanTagAdoption key={result.plan.notionReceipt.id+':'+tag.index} domainId={domainId} courseId={courseId}
              receipt={result.plan.notionReceipt.id} tag={tag} index={tag.index} notionLabel={tag.notionLabel} locked={locked||adopting!==null}/>}
        </li>)}</ul>
      </section>}
      {!!result.plan.warnings.length&&<p role="status">{result.plan.warnings.length} avertissement(s) de préparation : vérifie les sources avant utilisation.</p>}
      <div className="domains-actions">
        <button type="button" disabled={result.selection.key!==selectionKey} onClick={downloadPreview}>Télécharger l’aperçu en texte</button>
        <button type="button" onClick={()=>{setAdopting(null);setResult(null);}}>Fermer l’aperçu en mode modèle</button>
      </div>
      {result.plan.reportReceipt&&<ModelPreviewReport key={result.plan.reportReceipt} domainId={domainId} courseId={courseId} receipt={result.plan.reportReceipt}/>}
    </section>}
  </section>;
}
