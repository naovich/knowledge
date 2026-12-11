import {announceProposalsChanged} from '../proposals/proposals-api';
import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {Link} from '@tanstack/react-router';
import {domainRequest} from './domain-model';
import {appendToNote} from './note-append';
import {ResearchSource} from './CriticalAnnotations';
import {listStructure} from './structure-model';

type Place={domainId:string;courseId:string;sectionId:string;notionId:string};
export type EnrichmentTarget={kind:'notion'}&Place|{kind:'course';domainId:string;courseId:string}|{kind:'domain';domainId:string};
type InfoType='any'|'complement'|'update'|'example';
type Framing={subject:string;scope?:string;level?:string;goal?:string;infoType:InfoType};
type Status='proposed'|'validated'|'integrated'|'hidden'|'modified'|'rejected'|'deleted';
type Decision='add'|'ignore'|'already_known'|'replace'|'annotate'|'deepen';
type Source={url:string;domain:string;title?:string;publishedAt?:string;dateKnown:boolean;sourceType:string;reliabilityHint:number;freshnessHint:number|null};
export type Addition={
  id:string;revision:number;target:EnrichmentTarget;origin:'manual'|'request'|'deepen'|'domain'|'scheduled';framing:Framing;decision:Decision;
  title:string;content:string;reason:string;confidence:number;lowConfidence:boolean;
  relevance:{score:number;link:number;freshness:number|null;reliability:number;pedagogy:number};
  related:Array<Place&{name:string;course:string;state:string|null}>;alreadyStudied:'no'|'present'|'mastered';
  sources:Source[];status:Status;mode:'mock'|'llm';newToReview:boolean;integration?:Place&{at:string};question?:{prompt:string;answer:string};createdAt:string;
  tags?:Array<{tagId:string;label:string;linked:boolean}>;
};
type TagSuggestion={label:string;context:string;comparisonVersion:string;applied:boolean;choice:'reuse'|'create'|null;
  candidates:Array<{id:string;label:string;description:string;scope:string;sameContext:boolean}>};
type Frequency='daily'|'weekly'|'monthly';
type Schedule={id:string;revision:number;target:EnrichmentTarget;framing:Framing;frequency:Frequency;active:boolean;nextRunAt:string;
  lastRun?:{at:string;added:number;error?:string}};
const frequencyLabel:Record<Frequency,string>={daily:'Chaque jour',weekly:'Chaque semaine',monthly:'Chaque mois'};
const scopeLabel:Record<string,string>={global:'toute la bibliothèque',domain:'le domaine',course:'le cours'};

/**
 * E8-US14: tags for an integrated addition. Each proposed tag is compared with the visible tags of the same label: one
 * with the same context is reused, homonyms with another meaning stay distinct, several matches are shown, not merged.
 */
function AdditionTags({addition,onChanged}:{addition:Addition;onChanged:(next:Addition)=>void}){
  const [items,setItems]=useState<TagSuggestion[]|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
  useEffect(()=>{
    const c=new AbortController();
    void domainRequest<{suggestions:TagSuggestion[]}>('/api/enrichments/'+addition.id+'/tags',c.signal)
      .then(value=>{if(!c.signal.aborted)setItems(value.suggestions);}).catch(cause=>{if(!c.signal.aborted)setError(message(cause,'Impossible de proposer des tags.'));});
    return ()=>c.abort();
  },[addition.id,reload]);
  async function act(path:string,body:Record<string,unknown>){
    setBusy(true);setError('');
    try{
      const result=await domainRequest<{addition:Addition}>('/api/enrichments/'+addition.id+path,new AbortController().signal,'POST',{expectedRevision:addition.revision,...body});
      onChanged(result.addition);setReload(value=>value+1);
    }catch(cause){setError(message(cause,'La demande n’a pas abouti.'));}
    finally{setBusy(false);}
  }
  return <div aria-label={'Tags : '+addition.title}>
    {(addition.tags??[]).length>0&&<p>Tags ajoutés :{' '}{addition.tags!.map(tag=><span key={tag.tagId} className="badge">{tag.label}{' '}
      <button type="button" className="text-button" disabled={busy} aria-label={'Retirer le tag '+tag.label} onClick={()=>void act('/tags/remove',{tagId:tag.tagId})}>retirer</button></span>)}</p>}
    {error&&<p role="alert">{error}</p>}
    {items?.filter(item=>!item.applied).map(item=><div key={item.label} className="tag-suggestion">
      <p><strong>{item.label}</strong> <span className="assist-note">· {item.context}</span></p>
      {item.candidates.length>0&&<ul className="assist-note">{item.candidates.map(tag=><li key={tag.id}>Tag existant « {tag.label} » ({scopeLabel[tag.scope]??tag.scope}) :{' '}
        {tag.sameContext?'même sens, il sera réutilisé':'autre sens ('+(tag.description||'sans description')+'), il reste distinct'}</li>)}</ul>}
      {item.choice?<button type="button" className="secondary" disabled={busy} onClick={()=>void act('/tags',{label:item.label,choice:item.choice,comparisonVersion:item.comparisonVersion})}>
        {item.choice==='reuse'?'Ajouter le tag existant':'Créer ce tag pour la notion'}</button>
        :<p className="assist-note">Plusieurs tags existants ont ce sens : fusionne-les d’abord depuis la gestion des tags.</p>}
    </div>)}
  </div>;
}

/** E8-US03: searches repeated every day, week or month for this content; their findings arrive as proposals. */
function EnrichmentSchedules({target,framing,reloadKey,onRan}:{target:EnrichmentTarget;framing:Framing;reloadKey:number;onRan:()=>void}){
  const [items,setItems]=useState<Schedule[]>([]),[frequency,setFrequency]=useState<Frequency>('weekly');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[reload,setReload]=useState(0);
  const key=query(target).toString();
  useEffect(()=>{
    const c=new AbortController();
    void domainRequest<{schedules:Schedule[]}>('/api/enrichments/schedules?'+key,c.signal).then(value=>{if(!c.signal.aborted)setItems(value.schedules);}).catch(()=>{});
    return ()=>c.abort();
  },[key,reload,reloadKey]);
  async function act(method:string,path:string,body:unknown,done:string){
    setBusy(true);setError('');setNotice('');
    try{await domainRequest('/api/enrichments/schedules'+path,new AbortController().signal,method,body);setNotice(done);setReload(value=>value+1);if(path.endsWith('/run'))onRan();}
    catch(cause){setError(message(cause,'La demande n’a pas abouti.'));}
    finally{setBusy(false);}
  }
  return <div className="enrichment-schedules">
    <p><label>Programmer cette demande{' '}<select value={frequency} onChange={event=>setFrequency(event.target.value as Frequency)}>
      {Object.entries(frequencyLabel).map(([value,text])=><option key={value} value={value}>{text.toLowerCase()}</option>)}</select></label>{' '}
      <button type="button" className="secondary" disabled={busy||!framing.subject.trim()} onClick={()=>void act('POST','',{target,framing,frequency},'Enrichissement programmé.')}>Programmer</button></p>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {items.length>0&&<ul aria-label="Enrichissements programmés">{items.map(item=><li key={item.id}>
      « {item.framing.subject} » · {frequencyLabel[item.frequency].toLowerCase()} · {item.active?'prochaine recherche le '+new Date(item.nextRunAt).toLocaleDateString('fr-FR'):'en pause'}
      {item.lastRun&&<span className="assist-note"> · dernière le {new Date(item.lastRun.at).toLocaleDateString('fr-FR')} : {item.lastRun.error??item.lastRun.added+' ajout(s) proposé(s)'}</span>}{' '}
      <button type="button" className="text-button" disabled={busy} onClick={()=>void act('PATCH','/'+item.id,{expectedRevision:item.revision,active:!item.active},item.active?'Programme mis en pause.':'Programme repris.')}>{item.active?'Mettre en pause':'Reprendre'}</button>{' '}
      <button type="button" className="text-button" disabled={busy} onClick={()=>void act('POST','/'+item.id+'/run',{expectedRevision:item.revision},'Recherche lancée : les ajouts trouvés sont proposés ci-dessous.')}>Lancer maintenant</button>{' '}
      <button type="button" className="text-button" disabled={busy} onClick={()=>void act('DELETE','/'+item.id+'?expectedRevision='+item.revision,undefined,'Programme supprimé.')}>Supprimer</button>
    </li>)}</ul>}
  </div>;
}
type Capability={enabled:boolean;mode:'mock'|'llm'|null;questions:boolean};
type Section={id:string;name:string};

const statusLabel:Record<Status,string>={proposed:'Proposé',validated:'Validé',integrated:'Intégré',hidden:'Masqué',modified:'Modifié',rejected:'Rejeté',deleted:'Supprimé'};
const decisionLabel:Record<Decision,string>={add:'À ajouter',deepen:'À approfondir',replace:'À remplacer',annotate:'À annoter',already_known:'Déjà étudié',ignore:'À ignorer'};
const originLabel:Record<Addition['origin'],string>={manual:'Enrichissement manuel',request:'Demande d’ajout',deepen:'Approfondissement du cours',domain:'Recherche par domaine',scheduled:'Enrichissement programmé'};
const infoLabel:Record<InfoType,string>={any:'Tout type',complement:'Compléments',update:'Nouveautés et mises à jour',example:'Exemples et cas concrets'};
const stateLabel:Record<string,string>={'not-started':'non commencée',discovery:'découverte',fragile:'fragile','in-progress':'en cours',mastered:'maîtrisée',advanced:'avancée'};
const percent=(value:number)=>Math.round(value*100)+' %';
const strength=(score:number)=>score>=0.7?'forte':score>=0.45?'moyenne':'faible';
const message=(error:unknown,fallback:string)=>error instanceof Error?error.message:fallback;
const open:Status[]=['proposed','validated','modified','integrated'];
const notionPath=(place:Place)=>'/api/domains/'+encodeURIComponent(place.domainId)+'/courses/'+encodeURIComponent(place.courseId)+'/sections/'+encodeURIComponent(place.sectionId)+'/notions/'+encodeURIComponent(place.notionId);

function query(target:EnrichmentTarget){
  if(target.kind==='notion')return new URLSearchParams({domainId:target.domainId,courseId:target.courseId,sectionId:target.sectionId,notionId:target.notionId});
  if(target.kind==='course')return new URLSearchParams({domainId:target.domainId,courseId:target.courseId});
  return new URLSearchParams({domainId:target.domainId});
}

/** E8-US07 and E8-US12: why an addition matters, what the learner already knows, and where it comes from. */
export function AdditionBody({addition}:{addition:Addition}){
  const r=addition.relevance;
  return <>
    <p><span className="badge critical-badge">{decisionLabel[addition.decision]}</span>{' '}
      <span className="badge">{statusLabel[addition.status]}</span>{' '}
      {addition.newToReview&&<span className="badge">Nouveau à réviser</span>}{' '}
      <span className="assist-note">{originLabel[addition.origin]}{addition.mode==='mock'?' · résultat simulé':''}</span></p>
    <h3>{addition.title}</h3>
    {addition.lowConfidence&&<p className="assist-note" role="note">Confiance faible : vérifie les sources avant de l’intégrer.</p>}
    {addition.alreadyStudied!=='no'&&<p className="assist-note" role="note">
      {addition.alreadyStudied==='mastered'?'Déjà étudié et maîtrisé dans tes notions.':'Déjà présent dans tes notions.'}</p>}
    <p>{addition.content}</p>
    <p><strong>Pourquoi :</strong> {addition.reason}</p>
    <p className="assist-note">Pertinence {strength(r.score)} ({percent(r.score)}) : lien au contenu {percent(r.link)}, fraîcheur {r.freshness===null?'inconnue':percent(r.freshness)},
      {' '}fiabilité indicative {percent(r.reliability)}, valeur pédagogique {percent(r.pedagogy)}.</p>
    {addition.related.length>0&&<p>Notions concernées :{' '}{addition.related.map((item,index)=><span key={item.notionId}>{index?', ':''}
      <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId" params={item}>{item.name}</Link>
      {item.state?' ('+(stateLabel[item.state]??item.state)+')':''}</span>)}</p>}
    <details><summary>Sources ({addition.sources.length}) et demande</summary>
      <ul>{addition.sources.map(source=><ResearchSource key={source.url} source={source}/>)}</ul>
      <p className="assist-note">Demande : « {addition.framing.subject} »{addition.framing.scope?' · périmètre : '+addition.framing.scope:''}
        {addition.framing.level?' · niveau : '+addition.framing.level:''}{addition.framing.goal?' · objectif : '+addition.framing.goal:''} · {infoLabel[addition.framing.infoType]}.
        {' '}Proposé le {new Date(addition.createdAt).toLocaleDateString('fr-FR')} par recherche web.</p>
    </details>
    {addition.integration&&addition.status==='integrated'&&<p>Intégré dans{' '}
      <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId" params={addition.integration}>la notion</Link>
      {' '}le {new Date(addition.integration.at).toLocaleDateString('fr-FR')}, avec la mention « Ajout IA » dans ses sources.</p>}
    {addition.question&&<div className="tutor-reply"><p><strong>Question :</strong> {addition.question.prompt}</p>
      <details><summary>Voir la réponse attendue</summary><p>{addition.question.answer}</p></details></div>}
  </>;
}

/**
 * E8: frames a request, asks S4 for additions about a notion, a course or a domain, and lets the learner validate,
 * modify, integrate, hide, reject or delete each one. Nothing changes in a course until an addition is integrated.
 */
export function Enrichments({target,label,onNotionChanged}:{target:EnrichmentTarget;label:string;onNotionChanged?:()=>void}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const [capability,setCapability]=useState<Capability|null>(null),[items,setItems]=useState<Addition[]|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[limits,setLimits]=useState<string[]>([]);
  const [reload,setReload]=useState(0),[framing,setFraming]=useState<Framing>({subject:'',infoType:'any'});
  const [editing,setEditing]=useState<{id:string;title:string;content:string}|null>(null),[confirm,setConfirm]=useState('');
  const [sections,setSections]=useState<Section[]>([]),[destination,setDestination]=useState<Record<string,string>>({});
  const key=query(target).toString();
  useEffect(()=>{
    const c=new AbortController();
    void domainRequest<Capability>('/api/enrichments/capability',c.signal).then(value=>{if(!c.signal.aborted)setCapability(value);}).catch(()=>{});
    return ()=>{c.abort();request.current?.abort();};
  },[]);
  useEffect(()=>{
    if(!capability?.enabled)return;
    const c=new AbortController();
    void domainRequest<{additions:Addition[]}>('/api/enrichments?'+key,c.signal)
      .then(value=>{if(!c.signal.aborted)setItems(value.additions);})
      .catch(cause=>{if(!c.signal.aborted)setError(message(cause,'Impossible de charger les ajouts.'));});
    return ()=>c.abort();
  },[capability,key,reload]);
  useEffect(()=>{
    if(!capability?.enabled||target.kind!=='course')return;
    const c=new AbortController();
    void listStructure(target.domainId,target.courseId,c.signal)
      .then(nodes=>{if(!c.signal.aborted)setSections(nodes.filter(node=>node.kind==='section').map(node=>({id:node.id,name:node.name})));}).catch(()=>{});
    return ()=>c.abort();
  },[capability,target.kind,target.domainId,target.kind==='course'?target.courseId:'']);
  async function run(task:(signal:AbortSignal)=>Promise<void>){
    if(request.current)return;
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');setNotice('');setConfirm('');
    try{await task(c.signal);}
    catch(cause){if(!c.signal.aborted)setError(message(cause,'La demande n’a pas abouti.'));}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  const replace=(addition:Addition)=>setItems(current=>current?.map(item=>item.id===addition.id?addition:item)??null);
  const search=(origin:'manual'|'request'|'deepen'|'domain',framed:Framing)=>run(async signal=>{
    const result=await domainRequest<{added:Addition[];skipped:number;limits:string[];consulted:number}>('/api/enrichments/search',signal,'POST',{target,framing:framed,origin});
    announceProposalsChanged();
    if(signal.aborted)return;
    setLimits(result.limits);
    setNotice(result.added.length?result.added.length+(result.added.length>1?' ajouts proposés':' ajout proposé')+' à partir de '+result.consulted+' source(s) externe(s).'
      :result.skipped?'Rien de nouveau : ces ajouts ont déjà été proposés.':'Aucun ajout proposé pour cette recherche.');
    setReload(value=>value+1);
  });
  const quickOrigin=target.kind==='notion'?'manual':target.kind==='course'?'deepen':'domain';
  const submit=(event:FormEvent)=>{event.preventDefault();void search('request',framing);};
  const patch=(addition:Addition,change:Record<string,unknown>,done:string)=>run(async signal=>{
    const result=await domainRequest<{addition:Addition;notionChanged?:boolean}>('/api/enrichments/'+addition.id,signal,'PATCH',{expectedRevision:addition.revision,...change});
    announceProposalsChanged();
    if(signal.aborted)return;
    replace(result.addition);setEditing(null);
    setNotice(result.notionChanged===false?done+' La notion avait changé : ses blocs n’ont pas été retirés, modifie-la directement.':done);
    if(result.notionChanged)onNotionChanged?.();
  });
  const integrate=(addition:Addition)=>run(async signal=>{
    const choice=destination[addition.id]??defaultDestination(addition);
    if(!choice)throw new Error('Choisis la notion où intégrer cet ajout.');
    const [kind,value]=choice.split(':') as ['notion'|'section',string];
    const body=kind==='section'&&target.kind==='course'?{section:{domainId:target.domainId,courseId:target.courseId,sectionId:value}}
      :{notion:places(addition).find(place=>place.notionId===value)};
    const result=await domainRequest<{addition:Addition}>('/api/enrichments/'+addition.id+'/integrate',signal,'POST',{expectedRevision:addition.revision,...body});
    announceProposalsChanged();
    if(signal.aborted)return;
    replace(result.addition);setNotice('Ajout intégré dans la notion, avec ses sources.');
    onNotionChanged?.();
  });
  const toQuestion=(addition:Addition)=>run(async signal=>{
    const result=await domainRequest<{addition:Addition}>('/api/enrichments/'+addition.id+'/question',signal,'POST',{expectedRevision:addition.revision});
    if(!signal.aborted){replace(result.addition);setNotice('Question de révision créée.');}
  });
  const addToNote=(addition:Addition)=>run(async signal=>{
    const place=addition.integration;
    if(!place||!addition.question)return;
    const written=await appendToNote(notionPath(place)+'/learning-note','Question sur l’ajout « '+addition.title+' » :',addition.question.prompt+'\nRéponse : '+addition.question.answer,signal);
    if(!signal.aborted)setNotice(written?'Question ajoutée à la note personnelle de la notion.':'Cette question est déjà à la fin de la note.');
  });
  function places(addition:Addition):Array<Place&{name:string}>{
    const own=target.kind==='notion'?[{...target,name:label}]:[];
    return [...own,...addition.related.filter(item=>target.kind!=='notion'||item.notionId!==target.notionId)];
  }
  function defaultDestination(addition:Addition){
    const first=places(addition)[0];
    return first?'notion:'+first.notionId:sections[0]?'section:'+sections[0].id:'';
  }
  if(!capability?.enabled)return null;
  const visible=(items??[]).filter(item=>open.includes(item.status)).sort((a,b)=>b.relevance.score-a.relevance.score);
  const closed=(items??[]).filter(item=>!open.includes(item.status));
  // E8-US04: a domain search is grouped by the course its additions concern.
  const groups:Array<readonly [string,Addition[]]>=target.kind==='domain'?[...visible.reduce((map,item)=>{
    const course=item.related[0]?.course??'Sans cours identifié';map.set(course,[...(map.get(course)??[]),item]);return map;},new Map<string,Addition[]>())]:[['',visible]];
  const card=(addition:Addition)=>{
    const choices=places(addition),locked=addition.status==='integrated';
    return <article key={addition.id} className="critical-annotation" aria-label={'Ajout : '+addition.title}>
      {editing?.id===addition.id?<form onSubmit={event=>{event.preventDefault();void patch(addition,{title:editing.title,content:editing.content},'Ajout modifié.');}}>
        <label>Titre<input value={editing.title} maxLength={200} onChange={event=>setEditing({...editing,title:event.target.value})}/></label>
        <label>Contenu<textarea value={editing.content} maxLength={3000} rows={5} onChange={event=>setEditing({...editing,content:event.target.value})}/></label>
        <div className="notion-tutor-actions"><button type="submit" className="primary" disabled={busy}>Enregistrer</button>
          <button type="button" className="secondary" onClick={()=>setEditing(null)}>Annuler</button></div>
      </form>:<AdditionBody addition={addition}/>}
      <div className="notion-tutor-actions" role="group" aria-label={'Décision : '+addition.title}>
        {!locked&&<>
          {(choices.length>0||sections.length>0)&&<label>Intégrer dans{' '}
            <select value={destination[addition.id]??defaultDestination(addition)} onChange={event=>setDestination(current=>({...current,[addition.id]:event.target.value}))}>
              {choices.map(place=><option key={place.notionId} value={'notion:'+place.notionId}>la notion « {place.name} »</option>)}
              {sections.map(section=><option key={section.id} value={'section:'+section.id}>une nouvelle notion dans « {section.name} »</option>)}
            </select></label>}
          {(choices.length>0||sections.length>0)&&<button type="button" className="primary" disabled={busy} onClick={()=>void integrate(addition)}>Intégrer</button>}
          {choices.length===0&&sections.length===0&&<span className="assist-note">Ouvre le cours concerné pour intégrer cet ajout.</span>}
          {addition.status!=='validated'&&<button type="button" className="secondary" disabled={busy} onClick={()=>void patch(addition,{status:'validated'},'Ajout validé.')}>Valider</button>}
          <button type="button" className="secondary" disabled={busy} onClick={()=>setEditing({id:addition.id,title:addition.title,content:addition.content})}>Modifier</button>
          <button type="button" className="secondary" disabled={busy} onClick={()=>void patch(addition,{status:'rejected'},'Ajout rejeté.')}>Rejeter</button>
        </>}
        {locked&&<>
          <button type="button" className="secondary" disabled={busy} onClick={()=>void patch(addition,{newToReview:!addition.newToReview},addition.newToReview?'Ajout retiré des nouveautés à réviser.':'Ajout marqué comme nouveau à réviser.')}>
            {addition.newToReview?'Ne plus marquer à réviser':'Marquer comme nouveau à réviser'}</button>
          {addition.newToReview&&addition.integration&&<Link className="secondary" to="/revision" search={{courseId:addition.integration.courseId,notionId:addition.integration.notionId}}>Réviser cet ajout</Link>}
          {capability.questions&&!addition.question&&<button type="button" className="secondary" disabled={busy} onClick={()=>void toQuestion(addition)}>Générer une question</button>}
          {addition.question&&<button type="button" className="secondary" disabled={busy} onClick={()=>void addToNote(addition)}>Ajouter la question à ma note</button>}
        </>}
        <button type="button" className="secondary" disabled={busy} onClick={()=>void patch(addition,{status:'hidden'},locked?'Ajout masqué et retiré de la notion.':'Ajout masqué.')}>Masquer</button>
        {confirm===addition.id
          ?<button type="button" className="secondary" disabled={busy} onClick={()=>void patch(addition,{status:'deleted'},'Ajout supprimé.')}>Confirmer la suppression</button>
          :<button type="button" className="danger-ghost" disabled={busy} onClick={()=>setConfirm(addition.id)}>Supprimer</button>}
      </div>
      {locked&&<details><summary>Classer par tags</summary><AdditionTags addition={addition} onChanged={replace}/></details>}
    </article>;
  };
  const subject=target.kind==='notion'?'cette notion':target.kind==='course'?'ce cours':'ce domaine';
  return <section className="critical-annotations notion-tutor enrichments" aria-labelledby={id} aria-busy={busy}>
    <h2 id={id}>Enrichissement par l’IA</h2>
    <p>Des recherches web récentes proposent des ajouts pour {subject} « {label} »{capability.mode==='mock'?' (mode simulé)':''}, comparés à tes notions.
      Rien n’est ajouté sans ton accord : chaque proposition indique ses sources, sa justification et son statut.</p>
    <div className="notion-tutor-actions">
      <button type="button" className="secondary" disabled={busy} onClick={()=>void search(quickOrigin,{subject:label,infoType:target.kind==='course'?'complement':'any'})}>
        {target.kind==='notion'?'Lancer un enrichissement':target.kind==='course'?'Approfondir ce cours':'Rechercher des informations pour ce domaine'}</button>
      <button type="button" className="secondary" disabled={busy} onClick={()=>void search(quickOrigin,{subject:label,infoType:'update'})}>Chercher les nouveautés</button>
    </div>
    <details><summary>Demander un ajout précis</summary>
      <form className="enrichment-framing" onSubmit={submit} aria-label="Cadrer la demande d’ajout">
        <label>Sujet (quelques mots)<input required value={framing.subject} maxLength={300} placeholder="Ex. : les nouveautés de CSS Grid"
          onChange={event=>setFraming({...framing,subject:event.target.value})}/></label>
        <label>Périmètre (facultatif)<input value={framing.scope??''} maxLength={300} onChange={event=>setFraming({...framing,scope:event.target.value||undefined})}/></label>
        <label>Niveau (facultatif)<input value={framing.level??''} maxLength={100} placeholder="débutant, intermédiaire…" onChange={event=>setFraming({...framing,level:event.target.value||undefined})}/></label>
        <label>Objectif (facultatif)<input value={framing.goal??''} maxLength={300} onChange={event=>setFraming({...framing,goal:event.target.value||undefined})}/></label>
        <label>Type d’information<select value={framing.infoType} onChange={event=>setFraming({...framing,infoType:event.target.value as InfoType})}>
          {Object.entries(infoLabel).map(([value,text])=><option key={value} value={value}>{text}</option>)}</select></label>
        <button type="submit" className="primary" disabled={busy}>Demander un ajout à l’IA</button>
      </form>
      <EnrichmentSchedules target={target} framing={framing} reloadKey={reload} onRan={()=>setReload(value=>value+1)}/>
    </details>
    {busy&&<p role="status">Recherche en cours…</p>}
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {limits.length>0&&<ul className="assist-note" aria-label="Limites de la recherche">{limits.map(item=><li key={item}>{item}</li>)}</ul>}
    {items&&!items.length&&<p className="assist-note">Aucun ajout pour l’instant.</p>}
    {groups.map(([course,list])=><div key={course}>{course&&<h3>{course}</h3>}{list.map(card)}</div>)}
    {closed.length>0&&<details><summary>Ajouts masqués, rejetés ou supprimés ({closed.length})</summary>
      {closed.map(addition=><article key={addition.id} className="critical-annotation" aria-label={'Ajout : '+addition.title}>
        <AdditionBody addition={addition}/>
        {addition.status!=='deleted'&&<button type="button" className="secondary" disabled={busy} onClick={()=>void patch(addition,{status:'proposed'},'Ajout remis en proposition.')}>Remettre en proposition</button>}
      </article>)}
    </details>}
  </section>;
}
