import {useEffect,useId,useState} from 'react';
import {domainRequest} from '../domains/domain-model';
import {targetLevels,type TargetLevel} from '../domains/course-model';
import type {ReadingTarget} from './model';

type Evidence={
  course:{name:string;level:TargetLevel};
  reading:{state:'not_marked';event:null}|{state:'read';event:{occurredAt:string}};
};
const dateFormat=new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeStyle:'short'});

export function NotionLearningEvidence({target,version}:{target:Extract<ReadingTarget,{kind:'notion'}>;version:number}){
  const heading=useId();
  const scope='/api/domains/'+encodeURIComponent(target.domainId)+'/courses/'+encodeURIComponent(target.courseId)
    +'/sections/'+encodeURIComponent(target.sectionId)+'/notions/'+encodeURIComponent(target.notionId)+'/reading-status';
  const [result,setResult]=useState<{status:Evidence}|{error:true}|null>(null);
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    const request=new AbortController();
    setResult(null);
    void domainRequest<{status:Evidence}>(scope,request.signal).then(data=>{
      if(!request.signal.aborted)setResult(data);
    }).catch(()=>{if(!request.signal.aborted)setResult({error:true});});
    return ()=>request.abort();
  },[scope,version,attempt]);

  const status=result&&'status' in result?result.status:null;
  const time=status?.reading.event?.occurredAt;
  const date=time?new Date(time):null;
  return <section aria-labelledby={heading}>
    <h3 id={heading}>Preuves d’apprentissage</h3>
    {!result&&<p role="status">Chargement des preuves d’apprentissage…</p>}
    {result&&'error' in result&&<>
      <p role="alert">Impossible d’afficher les preuves d’apprentissage.</p>
      <button type="button" className="secondary" onClick={()=>retry(value=>value+1)}>Réessayer</button>
    </>}
    {status&&<>
      <p>Niveau cible actuel du cours « {status.course.name} » : <strong>{targetLevels[status.course.level]}</strong>.</p>
      <dl>
        <dt>Lu</dt>
        <dd>{status.reading.state==='read'?<>Lecture marquée manuellement{date&&time&&Number.isFinite(date.getTime())&&<> le <time dateTime={time}>{dateFormat.format(date)}</time></>}.</>:'Aucune lecture enregistrée pour cette notion.'}</dd>
        <dt>Compris</dt><dd>Non évalué</dd>
        <dt>Appliqué</dt><dd>Non évalué</dd>
        <dt>Maîtrisé</dt><dd>Non évalué</dd>
      </dl>
      <p>Une lecture n’évalue pas la maîtrise. Aucun score n’est calculé.</p>
    </>}
  </section>;
}
