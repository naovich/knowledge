import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {sourceOriginal} from '../api';
import {listDomains,type Domain} from '../domains/domain-model';
import {listCourses,type Course} from '../domains/course-model';
import {notionCreatedEvent} from '../domains/notion-model';

type Decision={status:'undecided'|'pending'|'ignored';revision:number};
type Destination={sectionId:string;sectionName:string;chapterName:string;moduleName:string};
const sectionPath=(item:Destination)=>item.moduleName+' › '+item.chapterName+' › '+item.sectionName;
type Result = {
  mode:'mock';partial:boolean;structureRevision:number;destinations:Destination[];notions:Array<{
    candidateKey:string;decision:Decision;adopted:Array<{id:string;sectionId:string}>;
    title:string;description:string;status:'already_present'|'close_to_existing'|'uncertain'|'new_to_course'|'unqualified';
    matches:Array<{id:string;sectionId:string;name:string;matchKind:'exact_folded'|'homonym_uncertain'|'token_overlap'}>;
    references:Array<{blockId:string;page?:number}>;
    placements:Array<Destination&{matchedBlockIds:string[]}>;
  }>;
};
const statusLabel:Record<Result['notions'][number]['status'],string>={
  already_present:'Intitulé identique dans le cours', close_to_existing:'Intitulé proche',
  uncertain:'Intitulé identique, contexte à vérifier',
  new_to_course:'Aucun intitulé proche trouvé', unqualified:'Aucune notion existante à comparer',
};
function message(error:unknown){return error instanceof Error?error.message:'Impossible de comparer les notions.';}

export function QualifiedNotions({sourceId}:{sourceId:string}){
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
        headers:{'content-type':'application/json'},signal:c.signal,body:JSON.stringify({domainId,courseId})});
      const data=await response.json();
      if(!response.ok)throw new Error(data?.error?.message??'Le rapprochement local est indisponible.');
      if(data?.mode!=='mock'||data?.sourceId!==sourceId||data?.domainId!==domainId||data?.courseId!==courseId||!Array.isArray(data.notions)||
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
        headers:{'content-type':'application/json'},signal:c.signal,body:JSON.stringify({domainId,courseId,sectionId,candidateKey:key,confirm:true,expectedDecisionRevision,placement,expectedStructureRevision:result.structureRevision})});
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
        headers:{'content-type':'application/json'},signal:c.signal,body:JSON.stringify({domainId,courseId,candidateKey,status,expectedRevision:decision.revision})});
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
    <h4 id={heading}>Rapprocher des notions d’un cours</h4>
    <p className="assist-note">Simulation locale S3 : comparaison d’intitulés, pas de validation sémantique. Aucun modèle externe n’est appelé.</p>
    {!open?<button type="button" className="secondary" onClick={()=>setOpen(true)}>Choisir un cours à comparer</button>:<>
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
        {busy?'Comparaison en cours…':'Comparer les intitulés (simulation S3)'}
      </button>
      {error&&<div role="alert" className="notice notice-error"><p>{error}</p>
        <button type="button" onClick={()=>{setError('');setReload(x=>x+1);}}>Recharger les choix</button></div>}
    </>}
    {result&&<div className="semantic-output">
      <p>Résultat du rapprochement simulé. Aucun ajout automatique.</p>
      {notice&&<p role="status">{notice}</p>}
      {result.partial&&<p>Le résultat S2 est partiel.</p>}
      {!result.notions.length?<p>Aucune notion candidate à comparer.</p>:<ul className="candidate-list" aria-label="Notions rapprochées">
        {result.notions.map((item,index)=><li key={item.candidateKey||index}>
          <h5>{item.title}</h5>
          {item.decision?.status&&item.decision.status!=='undecided'?<>
            <p>{item.decision.status==='pending'?'En attente':'Ignorée'}</p>
            <button type="button" className="secondary" disabled={adopting}
              onClick={()=>void decide(item,'undecided')}>Remettre à traiter</button>
          </>:<>
          {item.description!==item.title&&<p>{item.description}</p>}
          <p>{statusLabel[item.status]}</p>
          {item.status==='uncertain'&&<p>Compare les notions existantes avant de choisir une section ou de décider de ne pas ajouter de doublon.</p>}
          {!!item.matches.length&&<ul aria-label="Intitulés existants">{item.matches.map(match=><li key={match.id}>
            <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
              params={{domainId,courseId,sectionId:match.sectionId,notionId:match.id}}>{match.name}</Link>
            {' · '}{match.matchKind==='exact_folded'?'Même intitulé':match.matchKind==='homonym_uncertain'?'Homonyme possible':'Termes en commun'}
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
              </Link>{' · Bloc(s) '+place.matchedBlockIds.join(', ')}{' '}
              <button type="button" className="secondary" disabled={adopting||!item.candidateKey}
                onClick={()=>{setManual(null);setConfirm({key:item.candidateKey,sectionId:place.sectionId,label:sectionPath(place),placement:'suggested'});}}>
                Préparer l’ajout dans cette section
              </button>
            </li>)}</ul>
          </>}
          {!item.adopted?.length&&item.status!=='already_present'&&!!item.references.length&&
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
            <p>Ajouter « {item.title} » à « {confirm.label} » en conservant l’origine S2 ?</p>
            <button type="button" ref={confirmButton} disabled={adopting} onClick={()=>void adopt()}>Confirmer l’ajout</button>{' '}
            <button type="button" disabled={adopting} onClick={()=>setConfirm(null)}>Annuler l’ajout</button>
          </div>}
          {!!item.references.length&&<ul aria-label="Passages conservés">{item.references.map(ref=><li key={ref.blockId}>
            <a href={sourceOriginal(sourceId,ref.page)} target="_blank" rel="noopener noreferrer">
              {ref.page!==undefined?'Page '+ref.page+' · ':''}Bloc {ref.blockId}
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
