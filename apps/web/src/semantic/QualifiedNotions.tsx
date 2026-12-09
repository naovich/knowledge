import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {sourceOriginal} from '../api';
import {listDomains,type Domain} from '../domains/domain-model';
import {listCourses,type Course} from '../domains/course-model';

type Result = {
  mode:'mock';partial:boolean;notions:Array<{
    title:string;description:string;status:'already_present'|'close_to_existing'|'new_to_course'|'unqualified';
    matches:Array<{id:string;sectionId:string;name:string;matchKind:'exact_folded'|'token_overlap'}>;
    references:Array<{blockId:string;page?:number}>;
    placements:Array<{sectionId:string;sectionName:string;chapterName:string;moduleName:string;matchedBlockIds:string[]}>;
  }>;
};
const statusLabel:Record<Result['notions'][number]['status'],string>={
  already_present:'Intitulé identique dans le cours', close_to_existing:'Intitulé proche',
  new_to_course:'Aucun intitulé proche trouvé', unqualified:'Aucune notion existante à comparer',
};
function message(error:unknown){return error instanceof Error?error.message:'Impossible de comparer les notions.';}

export function QualifiedNotions({sourceId}:{sourceId:string}){
  const domainSelect=useId(),courseSelect=useId(),heading=useId();
  const [open,setOpen]=useState(false),[domains,setDomains]=useState<Domain[]>([]),[courses,setCourses]=useState<Course[]>([]);
  const [domainId,setDomainId]=useState(''),[courseId,setCourseId]=useState(''),[error,setError]=useState('');
  const [busy,setBusy]=useState(false),[pendingList,setPendingList]=useState(false),[reload,setReload]=useState(0);
  const [result,setResult]=useState<Result|null>(null);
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
    const c=new AbortController();running.current=c;setBusy(true);setError('');setResult(null);
    try{
      const response=await fetch('/api/sources/'+encodeURIComponent(sourceId)+'/qualified-notions',{method:'POST',
        headers:{'content-type':'application/json'},signal:c.signal,body:JSON.stringify({domainId,courseId})});
      const data=await response.json();
      if(!response.ok)throw new Error(data?.error?.message??'Le rapprochement local est indisponible.');
      if(data?.mode!=='mock'||data?.sourceId!==sourceId||data?.domainId!==domainId||data?.courseId!==courseId||!Array.isArray(data.notions))
        throw new Error('Résultat du rapprochement local invalide.');
      if(!c.signal.aborted)setResult(data as Result);
    }catch(cause){if(!c.signal.aborted)setError(message(cause));}
    finally{if(running.current===c){running.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  return <section aria-labelledby={heading} aria-busy={busy||pendingList}>
    <h4 id={heading}>Rapprocher des notions d’un cours</h4>
    <p className="assist-note">Simulation locale S3 : comparaison d’intitulés, pas de validation sémantique. Aucun modèle externe n’est appelé.</p>
    {!open?<button type="button" className="secondary" onClick={()=>setOpen(true)}>Choisir un cours à comparer</button>:<>
      <div className="field">
        <label htmlFor={domainSelect}>Domaine de comparaison</label>
        <select id={domainSelect} value={domainId} disabled={busy||!domains.length} onChange={event=>{
          setDomainId(event.currentTarget.value);setCourseId('');setCourses([]);setError('');setResult(null);
        }}>
          <option value="">Choisir un domaine…</option>
          {domains.map(domain=><option key={domain.id} value={domain.id}>{domain.name}</option>)}
        </select>
      </div>
      {domainId&&<div className="field"><label htmlFor={courseSelect}>Cours de comparaison</label>
        <select id={courseSelect} value={courseId} disabled={busy||pendingList||!courses.length} onChange={event=>{
          setCourseId(event.currentTarget.value);setError('');setResult(null);
        }}>
          <option value="">Choisir un cours…</option>
          {courses.map(course=><option key={course.id} value={course.id}>{course.name}</option>)}
        </select></div>}
      {pendingList&&<p role="status">Chargement…</p>}
      {!pendingList&&!error&&(!domains.length||(domainId&&!courses.length))&&<p>Crée d’abord un cours à comparer.</p>}
      <button type="button" className="secondary" disabled={!courseId||pendingList||busy} onClick={()=>void compare()}>
        {busy?'Comparaison en cours…':'Comparer les intitulés (simulation S3)'}
      </button>
      {error&&<div role="alert" className="notice notice-error"><p>{error}</p>
        <button type="button" onClick={()=>{setError('');setReload(x=>x+1);}}>Recharger les choix</button></div>}
    </>}
    {result&&<div className="semantic-output">
      <p role="status">Résultat du rapprochement simulé. Rien n’a été ajouté au cours.</p>
      {result.partial&&<p>Le résultat S2 est partiel.</p>}
      {!result.notions.length?<p>Aucune notion candidate à comparer.</p>:<ul className="candidate-list" aria-label="Notions rapprochées">
        {result.notions.map((item,index)=><li key={index}>
          <h5>{item.title}</h5>{item.description!==item.title&&<p>{item.description}</p>}
          <p>{statusLabel[item.status]}</p>
          {!!item.matches.length&&<ul aria-label="Intitulés existants">{item.matches.map(match=><li key={match.id}>
            <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
              params={{domainId,courseId,sectionId:match.sectionId,notionId:match.id}}>{match.name}</Link>
            {' · '}{match.matchKind==='exact_folded'?'Même intitulé':'Termes en commun'}
          </li>)}</ul>}
          {!!item.placements?.length&&<>
            <p className="assist-note">Sections avec un passage commun vérifié. Ce repère ne confirme pas que la notion y a sa place.</p>
            <ul aria-label="Sections avec un passage commun">{item.placements.map(place=><li key={place.sectionId}>
              <Link to="/domains/$domainId/courses/$courseId"
                params={{domainId,courseId}} search={{sectionId:place.sectionId}}>
                {place.moduleName} › {place.chapterName} › {place.sectionName}
              </Link>{' · Bloc(s) '+place.matchedBlockIds.join(', ')}
            </li>)}</ul>
          </>}
          {!!item.references.length&&<ul aria-label="Passages conservés">{item.references.map(ref=><li key={ref.blockId}>
            <a href={sourceOriginal(sourceId,ref.page)} target="_blank" rel="noopener noreferrer">
              {ref.page!==undefined?'Page '+ref.page+' · ':''}Bloc {ref.blockId}
            </a>
          </li>)}</ul>}
        </li>)}
      </ul>}
    </div>}
  </section>;
}
