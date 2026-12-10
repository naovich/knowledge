import {useEffect,useState} from 'react';
import {targetLevels} from './course-model';
import {masteryStates,readCourseProgress,readDomainProgress,type CourseProgress,type DomainProgress,type ProgressSummary} from './learning-evidence-model';

const levelName=(level:string)=>targetLevels[level as keyof typeof targetLevels]??level;

function Summary({summary}:{summary:ProgressSummary}){
  if(!summary.notions)return <p>Aucune notion pour l’instant.</p>;
  return <p>
    Maîtrise <strong>{summary.score} %</strong> · couverture {summary.coverage} % ·{' '}
    {summary.mastered} maîtrisée{summary.mastered===1?'':'s'} sur {summary.notions}
    {summary.fragile>0&&<> · <strong>{summary.fragile} fragile{summary.fragile===1?'':'s'}</strong></>}
  </p>;
}

/** Loads only when opened, like the other course tools. */
function useLazy<T>(open:boolean,load:(signal:AbortSignal)=>Promise<T>,key:string){
  const [data,setData]=useState<T|null>(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
  useEffect(()=>{
    if(!open)return;
    const c=new AbortController();setData(null);setError('');
    load(c.signal).then(result=>{if(!c.signal.aborted)setData(result);})
      .catch(cause=>{if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'Progression indisponible.');});
    return ()=>c.abort();
  },[open,reload,key]);
  return {data,error,retry:()=>setReload(n=>n+1)};
}

const rule='La maîtrise d’un ensemble est la moyenne de ses notions, une notion sans réponse comptant pour 0. Un chapitre est validé quand 80 % de ses notions sont maîtrisées et que sa moyenne atteint 80 %.';

export function CourseMasteryProgress({domainId,courseId}:{domainId:string;courseId:string}){
  const [open,setOpen]=useState(false);
  const {data,error,retry}=useLazy<CourseProgress>(open,signal=>readCourseProgress(domainId,courseId,signal),domainId+courseId);
  const fragile=data?.notions.filter(row=>row.mastery.state==='fragile')??[];
  return <details className="domains-card mastery-progress" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Progression du cours</summary>
    {open&&!data&&!error&&<p role="status">Calcul de la progression…</p>}
    {error&&<div role="alert"><p>{error}</p><button type="button" onClick={retry}>Réessayer</button></div>}
    {data&&<>
      <button type="button" onClick={retry}>Actualiser la progression</button>
      <p>Niveau cible : <strong>{levelName(data.targetLevel)}</strong>.</p>
      <Summary summary={data.summary}/>
      <p className="hint">{rule}</p>
      {data.chapters.length>0&&<table>
        <caption>Chapitres</caption>
        <thead><tr><th scope="col">Chapitre</th><th scope="col">Maîtrise</th><th scope="col">Notions maîtrisées</th><th scope="col">Statut</th></tr></thead>
        <tbody>{data.chapters.map(chapter=><tr key={chapter.chapterId}>
          <th scope="row">{chapter.name}</th>
          <td>{chapter.summary.score===null?'—':chapter.summary.score+' %'}</td>
          <td>{chapter.summary.mastered} / {chapter.summary.notions}</td>
          <td>{chapter.validated?'Validé':'Non validé'}</td>
        </tr>)}</tbody>
      </table>}
      <h4>Notions fragiles</h4>
      {fragile.length?<ul aria-label="Notions fragiles">{fragile.map(row=><li key={row.notionId}>
        {row.name} · {row.mastery.score} / 100
      </li>)}</ul>:<p>Aucune notion fragile.</p>}
      {data.notions.length>0&&<details>
        <summary>État de chaque notion ({data.notions.length})</summary>
        <ul>{data.notions.map(row=><li key={row.notionId}>
          {row.name} · {masteryStates[row.mastery.state]}{row.mastery.score===null?'':' · '+row.mastery.score+' / 100'}
        </li>)}</ul>
      </details>}
    </>}
  </details>;
}

export function DomainMasteryProgress({domainId}:{domainId:string}){
  const [open,setOpen]=useState(false);
  const {data,error,retry}=useLazy<DomainProgress>(open,signal=>readDomainProgress(domainId,signal),domainId);
  return <details className="domains-card mastery-progress" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Progression du domaine</summary>
    {open&&!data&&!error&&<p role="status">Calcul de la progression…</p>}
    {error&&<div role="alert"><p>{error}</p><button type="button" onClick={retry}>Réessayer</button></div>}
    {data&&<>
      <button type="button" onClick={retry}>Actualiser la progression</button>
      <Summary summary={data.summary}/>
      <p className="hint">{rule}</p>
      {data.courses.length>0&&<ul aria-label="Progression par cours">{data.courses.map(course=><li key={course.courseId}>
        <strong>{course.name}</strong> (niveau cible : {levelName(course.targetLevel)}) <Summary summary={course.summary}/>
      </li>)}</ul>}
    </>}
  </details>;
}
