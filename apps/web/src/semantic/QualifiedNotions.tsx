import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {sourceOriginal} from '../api';
import {listDomains,type Domain} from '../domains/domain-model';
import {listCourses,type Course} from '../domains/course-model';
import {passageLabel} from '../ui/wording';
import {notionCreatedEvent} from '../domains/notion-model';

type Decision={status:'undecided'|'pending'|'ignored';revision:number};
type Destination={sectionId:string;sectionName:string;chapterName:string;moduleName:string};
const sectionPath=(item:Destination)=>item.moduleName+' › '+item.chapterName+' › '+item.sectionName;
type Result = {
  mode:'mock'|'model';modelFallback?:boolean;partial:boolean;structureRevision:number;destinations:Destination[];notions:Array<{
    candidateKey:string;decision:Decision;adopted:Array<{id:string;sectionId:string}>;
    title:string;description:string;rationale?:string;status:'already_present'|'close_to_existing'|'uncertain'|'new_to_course'|'unqualified';
    matches:Array<{id:string;sectionId:string;name:string;matchKind:'exact_folded'|'homonym_uncertain'|'token_overlap'|'semantic_model'}>;
    references:Array<{blockId:string;page?:number}>;
    placements:Array<Destination&{matchedBlockIds:string[]}>;
  }>;
};
const statusLabel:Record<Result['notions'][number]['status'],string>={
  already_present:'Intitulé identique dans le cours', close_to_existing:'Intitulé proche',
  uncertain:'Intitulé identique, contexte à vérifier',
  new_to_course:'Aucun intitulé proche trouvé', unqualified:'Aucune notion existante à comparer',
};
// E2-US05/E2-US13: the model judges the meaning, not the wording.
const semanticStatusLabel:Record<Result['notions'][number]['status'],string>={
  already_present:'Notion déjà présente dans le cours', close_to_existing:'Proche d’une notion existante',
  uncertain:'Peut-être la même notion, à vérifier', new_to_course:'Nouvelle pour ce cours', unqualified:'Aucune notion existante à comparer',
};
type ComparedCourse=Result&{sourceId:string;domainId:string;courseId:string};

function CourseAlternatives({sourceId,domainId,courseId,courseName,domains}:{
  sourceId:string;domainId:string;courseId:string;courseName:string;domains:Domain[];
}){
  const [open,setOpen]=useState(false),[fallback,setFallback]=useState(false),[otherDomain,setOtherDomain]=useState(''),[otherCourse,setOtherCourse]=useState('');
  const [courses,setCourses]=useState<Course[]>([]),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[rows,setRows]=useState<ComparedCourse[]>([]);
  const listId=useId(),courseSelect=useId();
  const running=useRef<AbortController|null>(null);
  useEffect(()=>{
    if(!otherDomain)return;
    const c=new AbortController();
    setLoading(true);
    listCourses(otherDomain,c.signal)
      .then(items=>{if(!c.signal.aborted)setCourses(items.filter(item=>item.id!==courseId));})
      .catch(cause=>{if(!c.signal.aborted)setError(message(cause));})
      .finally(()=>{if(!c.signal.aborted)setLoading(false);});
    return ()=>c.abort();
  },[otherDomain,courseId]);
  useEffect(()=>()=>{running.current?.abort();},[]);
  const otherName=courses.find(item=>item.id===otherCourse)?.name;
  async function compare(){
    if(!otherDomain||!otherCourse||otherCourse===courseId||running.current)return;
    const c=new AbortController();running.current=c;setBusy(true);setError('');setRows([]);
    const scopes=[{domainId,courseId},{domainId:otherDomain,courseId:otherCourse}];
    try{
      const response=await fetch('/api/sources/'+encodeURIComponent(sourceId)+'/qualified-notions/compare',{method:'POST',
        headers:{'content-type':'application/json'},signal:c.signal,body:JSON.stringify({courses:scopes})});
      const data=await response.json();
      if(!response.ok)throw new Error(data?.error?.message??'La comparaison est indisponible.');
      if((data?.mode!=='mock'&&data?.mode!=='model')||data?.sourceId!==sourceId||!Array.isArray(data.results)||data.results.length!==2||
        !scopes.every((scope,i)=>['mock','model'].includes(data.results[i]?.mode)&&data.results[i]?.sourceId===sourceId&&
          data.results[i]?.domainId===scope.domainId&&data.results[i]?.courseId===scope.courseId&&Array.isArray(data.results[i]?.notions)))
        throw new Error('Résultats de comparaison invalides.');
      if(!c.signal.aborted){setRows(data.results as ComparedCourse[]);setFallback(data.modelFallback===true||data.results.some((row:{modelFallback?:boolean})=>row.modelFallback===true));}
    }catch(cause){if(!c.signal.aborted)setError(message(cause));}
    finally{if(running.current===c)running.current=null;if(!c.signal.aborted)setBusy(false);}
  }
  if(!open)return <button type="button" className="secondary" onClick={()=>setOpen(true)}>Comparer avec un autre cours</button>;
  return <section aria-label="Comparer deux cours" aria-busy={loading||busy} className="semantic-output">
    <h5>Comparer deux cours</h5>
    <p>Premier cours : {courseName}. Compare les résultats avant de choisir où rattacher une notion. Aucun contenu n’est modifié.</p>
    <div className="field">
      <label htmlFor={listId}>Domaine du second cours</label>
      <select id={listId} value={otherDomain} disabled={busy} onChange={event=>{
        setOtherDomain(event.currentTarget.value);setOtherCourse('');setCourses([]);setLoading(false);setRows([]);setError('');
      }}>
        <option value="">Choisir un domaine…</option>
        {domains.map(domain=><option key={domain.id} value={domain.id}>{domain.name}</option>)}
      </select>
    </div>
    {otherDomain&&<div className="field">
      <label htmlFor={courseSelect}>Second cours à comparer</label>
      <select id={courseSelect} value={otherCourse} disabled={busy||loading||!courses.length} onChange={event=>{
        setOtherCourse(event.currentTarget.value);setRows([]);setError('');
      }}>
        <option value="">Choisir un cours…</option>
        {courses.map(course=><option key={course.id} value={course.id}>{course.name}</option>)}
      </select>
      {!loading&&!courses.length&&!error&&<p>Aucun autre cours dans ce domaine.</p>}
    </div>}
    <button type="button" className="secondary" disabled={busy||loading||!otherCourse} onClick={()=>void compare()}>
      {busy?'Comparaison en cours…':'Comparer ces deux cours'}
    </button>
    {error&&<p role="alert">{error}</p>}
    {!!rows.length&&<p role="status">Deux cours comparés. Aucun contenu modifié.</p>}
    {!!rows.length&&fallback&&<p className="notice notice-warning">L’IA n’a pas pu classer les notions pour tous les cours : les deux sont rapprochés par intitulé.</p>}
    {rows.map((row,i)=><div key={row.courseId}>
      <h6>{i===0?courseName:otherName}</h6>
      <p className="assist-note">{row.mode==='model'?'Classement par le sens (IA).':'Rapprochement par intitulé.'}</p>
      {!row.notions.length?<p>Aucune notion candidate.</p>:<ul>
        {row.notions.map(item=><li key={item.candidateKey}>
          <strong>{item.title}</strong>{' : '}{(row.mode==='model'?semanticStatusLabel:statusLabel)[item.status]}
          {!!item.matches.length&&<ul>{item.matches.map(match=><li key={match.id}>
            <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
              params={{domainId:row.domainId,courseId:row.courseId,sectionId:match.sectionId,notionId:match.id}}>{match.name}</Link>
          </li>)}</ul>}
          {!!item.placements.length&&<ul>{item.placements.map(place=><li key={place.sectionId}>
            <Link to="/domains/$domainId/courses/$courseId" params={{domainId:row.domainId,courseId:row.courseId}}
              search={{sectionId:place.sectionId}}>{sectionPath(place)}</Link>{' · '+place.matchedBlockIds.length+' passage'+(place.matchedBlockIds.length>1?'s':'')}
          </li>)}</ul>}
        </li>)}
      </ul>}
    </div>)}
  </section>;
}

function message(error:unknown){return error instanceof Error?error.message:'Impossible de comparer les notions.';}

/** `partId` (E11-US07): compare and add the notions of one book chapter instead of the whole source. */
export function QualifiedNotions({sourceId,partId:rawPart,partTitle}:{sourceId:string;partId?:string;partTitle?:string}){
  const partId=rawPart||undefined,part=partId?{partId}:{};
  const domainSelect=useId(),courseSelect=useId(),heading=useId();
  const [open,setOpen]=useState(false),[domains,setDomains]=useState<Domain[]>([]),[courses,setCourses]=useState<Course[]>([]);
  const [domainId,setDomainId]=useState(''),[courseId,setCourseId]=useState(''),[error,setError]=useState('');
  const [busy,setBusy]=useState(false),[pendingList,setPendingList]=useState(false),[reload,setReload]=useState(0);
  const [result,setResult]=useState<Result|null>(null);
  const [confirm,setConfirm]=useState<{key:string;sectionId:string;label:string;placement:'suggested'|'manual'}|null>(null);
  const [manual,setManual]=useState<{key:string;sectionId:string}|null>(null);
  const [adopting,setAdopting]=useState(false),[notice,setNotice]=useState('');
  const confirmButton=useRef<HTMLButtonElement>(null);
  useEffect(()=>{if(confirm)confirmButton.current?.focus();},[confirm]);
  const running=useRef<AbortController|null>(null);
  useEffect(()=>{
    if(!open)return;
    const c=new AbortController();
    setPendingList(true);
    listDomains(c.signal).then(items=>{if(!c.signal.aborted)setDomains(items);})
      .catch(cause=>{if(!c.signal.aborted)setError(message(cause));})
      .finally(()=>{if(!c.signal.aborted)setPendingList(false);});
    return ()=>c.abort();
  },[open,reload]);
  useEffect(()=>{
    if(!domainId)return;
    const c=new AbortController();
    setPendingList(true);
    listCourses(domainId,c.signal).then(items=>{if(!c.signal.aborted)setCourses(items);})
      .catch(cause=>{if(!c.signal.aborted)setError(message(cause));})
      .finally(()=>{if(!c.signal.aborted)setPendingList(false);});
    return ()=>c.abort();
  },[domainId,reload]);
  useEffect(()=>()=>{running.current?.abort();},[]);
  async function compare(){
    if(!domainId||!courseId||running.current)return;
    const c=new AbortController();running.current=c;setBusy(true);setError('');setResult(null);setConfirm(null);setManual(null);setNotice('');
    try{
      const response=await fetch('/api/sources/'+encodeURIComponent(sourceId)+'/qualified-notions',{method:'POST',
        headers:{'content-type':'application/json'},signal:c.signal,body:JSON.stringify({domainId,courseId,...part})});
      const data=await response.json();
      if(!response.ok)throw new Error(data?.error?.message??'Le rapprochement local est indisponible.');
      if((data?.mode!=='mock'&&data?.mode!=='model')||data?.sourceId!==sourceId||data?.domainId!==domainId||data?.courseId!==courseId||data?.partId!==partId||!Array.isArray(data.notions)||
        !Number.isSafeInteger(data.structureRevision)||!Array.isArray(data.destinations))
        throw new Error('Résultat du rapprochement local invalide.');
      if(!c.signal.aborted)setResult(data as Result);
    }catch(cause){if(!c.signal.aborted)setError(message(cause));}
    finally{if(running.current===c){running.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  async function adopt(){
    if(!confirm||!result||!domainId||!courseId||running.current)return;
    const {key,sectionId,placement}=confirm;
    const expectedDecisionRevision=result.notions.find(n=>n.candidateKey===key)?.decision?.revision;
    if(expectedDecisionRevision===undefined)return;
    const c=new AbortController();running.current=c;setAdopting(true);setError('');setNotice('');
    try{
      const response=await fetch('/api/sources/'+encodeURIComponent(sourceId)+'/qualified-notions/adopt',{method:'POST',
        headers:{'content-type':'application/json'},signal:c.signal,body:JSON.stringify({domainId,courseId,sectionId,candidateKey:key,confirm:true,expectedDecisionRevision,placement,expectedStructureRevision:result.structureRevision,...part})});
      const data=await response.json();
      if(!response.ok)throw new Error(data?.error?.message??'Impossible de créer la notion.');
      if(data?.notion?.sectionId!==sectionId||typeof data.notion.id!=='string')throw new Error('Résultat d’intégration invalide.');
      if(!c.signal.aborted){
        const id:string=data.notion.id;
        setResult(current=>current?{...current,notions:current.notions.map(item=>item.candidateKey===key?
          {...item,adopted:[{id,sectionId}]}:item)}:null);
        window.dispatchEvent(new CustomEvent(notionCreatedEvent,{detail:{domainId,courseId,sectionId}}));
        setConfirm(null);setManual(null);setNotice(data.replayed?'Cette notion était déjà ajoutée.':'Notion ajoutée avec ses passages d’origine.');
      }
    }catch(cause){if(!c.signal.aborted){setConfirm(null);setError(message(cause));}}
    finally{if(running.current===c){running.current=null;if(!c.signal.aborted)setAdopting(false);}}
  }
  async function decide(item:Result['notions'][number],status:Decision['status']){
    if(!item.decision||!domainId||!courseId||running.current)return;
    const c=new AbortController();running.current=c;setAdopting(true);setError('');setNotice('');setConfirm(null);setManual(null);
    const {candidateKey,decision}=item;
    try{
      const response=await fetch('/api/sources/'+encodeURIComponent(sourceId)+'/qualified-notions/decision',{method:'POST',
        headers:{'content-type':'application/json'},signal:c.signal,body:JSON.stringify({domainId,courseId,candidateKey,status,expectedRevision:decision.revision,...part})});
      const data=await response.json();
      if(!response.ok)throw new Error(data?.error?.message??'Impossible d’enregistrer la décision.');
      if(data?.decision?.status!==status||!Number.isSafeInteger(data.decision.revision))throw new Error('Résultat de décision invalide.');
      if(!c.signal.aborted){
        setResult(current=>current?{...current,notions:current.notions.map(row=>row.candidateKey===candidateKey?
          {...row,decision:data.decision}:row)}:null);
        setNotice(status==='pending'?'Suggestion mise en attente.':status==='ignored'?'Suggestion ignorée.':'Suggestion remise à traiter.');
      }
    }catch(cause){if(!c.signal.aborted)setError(message(cause));}
    finally{if(running.current===c){running.current=null;if(!c.signal.aborted)setAdopting(false);}}
  }
  return <section aria-labelledby={heading} aria-busy={busy||pendingList||adopting}>
    <h4 id={heading}>{partId?'Rapprocher les notions du chapitre'+(partTitle?' « '+partTitle+' »':'')+' d’un cours':'Rapprocher des notions d’un cours'}</h4>
    <p className="assist-note">Knowledge compare les notions détectées à celles du cours : par intitulé en simulation locale, ou par le sens avec l’IA quand elle est activée (les titres et définitions sont alors envoyés au fournisseur). Le résultat indique la méthode utilisée.</p>
    {!open?<button type="button" className="secondary" onClick={()=>setOpen(true)}>{partId?'Choisir un cours pour les notions du chapitre':'Choisir un cours à comparer'}</button>:<>
      <div className="field">
        <label htmlFor={domainSelect}>Domaine de comparaison</label>
        <select id={domainSelect} value={domainId} disabled={busy||adopting||!domains.length} onChange={event=>{
          setDomainId(event.currentTarget.value);setCourseId('');setCourses([]);setError('');setResult(null);setConfirm(null);setManual(null);setNotice('');
        }}>
          <option value="">Choisir un domaine…</option>
          {domains.map(domain=><option key={domain.id} value={domain.id}>{domain.name}</option>)}
        </select>
      </div>
      {domainId&&<div className="field"><label htmlFor={courseSelect}>Cours de comparaison</label>
        <select id={courseSelect} value={courseId} disabled={busy||adopting||pendingList||!courses.length} onChange={event=>{
          setCourseId(event.currentTarget.value);setError('');setResult(null);setConfirm(null);setManual(null);setNotice('');
        }}>
          <option value="">Choisir un cours…</option>
          {courses.map(course=><option key={course.id} value={course.id}>{course.name}</option>)}
        </select></div>}
      {pendingList&&<p role="status">Chargement…</p>}
      {!pendingList&&!error&&(!domains.length||(domainId&&!courses.length))&&<p>Crée d’abord un cours à comparer.</p>}
      <button type="button" className="secondary" disabled={!courseId||pendingList||busy||adopting} onClick={()=>void compare()}>
        {busy?'Rapprochement en cours…':'Rapprocher avec ce cours'}
      </button>
      {courseId&&!partId&&<CourseAlternatives key={sourceId+':'+domainId+':'+courseId} sourceId={sourceId} domainId={domainId}
        courseId={courseId} courseName={courses.find(course=>course.id===courseId)?.name??'Cours sélectionné'} domains={domains}/>}

      {error&&<div role="alert" className="notice notice-error"><p>{error}</p>
        <button type="button" onClick={()=>{setError('');setReload(x=>x+1);}}>Recharger les choix</button></div>}
    </>}
    {result&&<div className="semantic-output">
      <p>{result.mode==='model'?'Classement par le sens proposé par l’IA. Aucun ajout automatique.':'Rapprochement par intitulé (mode démonstration, sans IA). Aucun ajout automatique.'}</p>
      {result.modelFallback&&<p role="status" className="notice notice-warning">L’IA n’a pas pu classer les notions : rapprochement par intitulé à la place.</p>}
      {notice&&<p role="status">{notice}</p>}
      {result.partial&&<p>Le résultat de l’analyse est partiel.</p>}
      {!result.notions.length?<p>Aucune notion candidate à comparer.</p>:<ul className="candidate-list" aria-label="Notions rapprochées">
        {result.notions.map((item,index)=><li key={item.candidateKey||index}>
          <h5>{item.title}</h5>
          {item.decision?.status&&item.decision.status!=='undecided'?<>
            <p>{item.decision.status==='pending'?'En attente':'Ignorée'}</p>
            <button type="button" className="secondary" disabled={adopting}
              onClick={()=>void decide(item,'undecided')}>Remettre à traiter</button>
          </>:<>
          {item.description!==item.title&&<p>{item.description}</p>}
          <p>{(result.mode==='model'?semanticStatusLabel:statusLabel)[item.status]}</p>
          {item.rationale&&<p className="assist-note">{item.rationale}</p>}
          {item.status==='uncertain'&&<p>Compare les notions existantes avant de choisir une section ou de décider de ne pas ajouter de doublon.</p>}
          {!!item.matches.length&&<ul aria-label="Intitulés existants">{item.matches.map(match=><li key={match.id}>
            <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
              params={{domainId,courseId,sectionId:match.sectionId,notionId:match.id}}>{match.name}</Link>
            {' · '}{match.matchKind==='semantic_model'?'Rapprochée par le sens':match.matchKind==='exact_folded'?'Même intitulé':match.matchKind==='homonym_uncertain'?'Homonyme possible':'Termes en commun'}
          </li>)}</ul>}
          {!!item.adopted?.length&&<ul aria-label="Notion ajoutée">{item.adopted.map(n=><li key={n.id}>
            <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
              params={{domainId,courseId,sectionId:n.sectionId,notionId:n.id}}>Ouvrir la notion ajoutée</Link>
          </li>)}</ul>}
          {!item.adopted?.length&&!!item.placements?.length&&<>
            <p className="assist-note">Sections avec un passage commun vérifié. Ce repère ne confirme pas que la notion y a sa place.</p>
            <ul aria-label="Sections avec un passage commun">{item.placements.map(place=><li key={place.sectionId}>
              <Link to="/domains/$domainId/courses/$courseId"
                params={{domainId,courseId}} search={{sectionId:place.sectionId}}>
                {sectionPath(place)}
              </Link>{' · '+place.matchedBlockIds.length+' passage'+(place.matchedBlockIds.length>1?'s':'')}{' '}
              <button type="button" className="secondary" disabled={adopting||!item.candidateKey}
                onClick={()=>{setManual(null);setConfirm({key:item.candidateKey,sectionId:place.sectionId,label:sectionPath(place),placement:'suggested'});}}>
                Préparer l’ajout dans cette section
              </button>
            </li>)}</ul>
          </>}
          {result.mode==='model'&&item.status==='already_present'&&!item.adopted?.length&&<p>L’IA pense que cette notion existe déjà : ajoute-la seulement s’il s’agit d’une autre notion.</p>}
          {!item.adopted?.length&&(result.mode==='model'||item.status!=='already_present')&&!!item.references.length&&
            result.destinations.some(d=>!item.placements.some(p=>p.sectionId===d.sectionId))&&
            (manual?.key===item.candidateKey?<div className="domains-form" role="group" aria-label="Choisir la section de destination">
              <label>Autre section du cours
                <select value={manual.sectionId} disabled={adopting} onChange={event=>{
                  setManual({key:item.candidateKey,sectionId:event.currentTarget.value});setConfirm(null);
                }}>
                  <option value="">Choisir une section…</option>
                  {result.destinations.filter(d=>!item.placements.some(p=>p.sectionId===d.sectionId)).map(d=>
                    <option key={d.sectionId} value={d.sectionId}>{sectionPath(d)}</option>)}
                </select>
              </label>
              <p>Choix manuel : les passages resteront attachés à la notion, sans être attribués à la section.</p>
              <button type="button" className="secondary" disabled={adopting||!manual.sectionId} onClick={()=>{
                const choice=result.destinations.find(d=>d.sectionId===manual.sectionId);
                if(choice)setConfirm({key:item.candidateKey,sectionId:choice.sectionId,label:sectionPath(choice),placement:'manual'});
              }}>Vérifier ce choix</button>{' '}
              <button type="button" disabled={adopting} onClick={()=>{setManual(null);setConfirm(null);}}>Annuler le choix</button>
            </div>:<button type="button" className="secondary" disabled={adopting}
              onClick={()=>{setConfirm(null);setManual({key:item.candidateKey,sectionId:''});}}>Choisir une autre section</button>)}
          {confirm?.key===item.candidateKey&&<div className="notice" role="group" aria-label="Vérifier l’ajout de la notion">
            <p>Ajouter « {item.title} » à « {confirm.label} » en gardant le lien vers le document ?</p>
            <button type="button" ref={confirmButton} disabled={adopting} onClick={()=>void adopt()}>Confirmer l’ajout</button>{' '}
            <button type="button" disabled={adopting} onClick={()=>setConfirm(null)}>Annuler l’ajout</button>
          </div>}
          {!!item.references.length&&<ul aria-label="Passages conservés">{item.references.map(ref=><li key={ref.blockId}>
            <a href={sourceOriginal(sourceId,ref.page)} target="_blank" rel="noopener noreferrer">
              {(ref.page!==undefined?'Page '+ref.page+' · ':'')+passageLabel(ref.blockId,undefined,ref.page===undefined)}
            </a>
          </li>)}</ul>}
          {!item.adopted?.length&&item.decision&&<div className="domains-actions">
            <button type="button" className="secondary" disabled={adopting} onClick={()=>void decide(item,'pending')}>Garder en attente</button>
            <button type="button" className="secondary" disabled={adopting} onClick={()=>void decide(item,'ignored')}>Ignorer</button>
          </div>}
          </>}
        </li>)}
      </ul>}
    </div>}
  </section>;
}
