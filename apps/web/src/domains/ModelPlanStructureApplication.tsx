import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {applyS3ModelStructure,S3CoursePlanApiError,type AppliedModelSection,type S3ModelCoursePlanProposal,type S3ModelStructureApplication} from './s3-course-plan-api';

export function ModelPlanStructureApplication({domainId,courseId,application,locked,onApplied}:{
  domainId:string;courseId:string;application:S3ModelStructureApplication;locked:boolean;onApplied:(receipt:S3ModelCoursePlanProposal['notionReceipt'],sections:AppliedModelSection[])=>void;
}){
  const id=useId(),review=useRef<HTMLHeadingElement>(null),prepare=useRef<HTMLButtonElement>(null);
  const write=useRef<AbortController|null>(null);
  const [confirming,setConfirming]=useState(false),[busy,setBusy]=useState(false);
  const [omitUnsourced,setOmitUnsourced]=useState(false);
  const [added,setAdded]=useState<{count:number;firstSectionId?:string}|null>(null),[error,setError]=useState(''),[stale,setStale]=useState(false);
  useEffect(()=>()=>{write.current?.abort();},[]);
  useEffect(()=>{if(confirming)review.current?.focus();},[confirming]);

  async function apply(){
    if(!application.eligible||!confirming||locked||write.current||stale||added!==null)return;
    const abort=new AbortController();write.current=abort;
    setBusy(true);setError('');
    try{
      const result=await applyS3ModelStructure(domainId,courseId,application.proposalId,abort.signal,omitUnsourced);
      if(!abort.signal.aborted){
        setAdded({count:result.createdCount,firstSectionId:result.firstSectionId});setConfirming(false);onApplied(result.notionReceipt,result.sections);
        window.dispatchEvent(new CustomEvent('knowledge:course-structure-changed',{detail:{domainId,courseId}}));
      }
    }catch(cause){
      if(!abort.signal.aborted){
        const outdated=cause instanceof S3CoursePlanApiError&&cause.status===409;
        setStale(outdated);setConfirming(false);
        setError(outdated?'L’aperçu n’est plus applicable. Vérifie le plan du cours, puis crée un nouvel aperçu.':
          'L’ajout n’a pas pu être confirmé. Vérifie la structure du cours avant de réessayer.');
      }
    }finally{
      if(write.current===abort){write.current=null;if(!abort.signal.aborted)setBusy(false);}
    }
  }

  if(!application.eligible)return <p>{application.reason}</p>;
  const canOmit=Boolean(application.outline?.some(module=>module.chapters.some(chapter=>chapter.origin==='generated')));
  const outline=omitUnsourced?application.outline?.flatMap(module=>{
    const chapters=module.chapters.filter(chapter=>chapter.origin==='source');
    return chapters.length?[{...module,chapters}]:[];
  }):application.outline;
  const {modules,chapters,sections}=outline?{
    modules:outline.length,chapters:outline.reduce((sum,module)=>sum+module.chapters.length,0),
    sections:outline.reduce((sum,module)=>sum+module.chapters.reduce((n,chapter)=>n+chapter.sections.length,0),0),
  }:application.counts;
  return <section className="domains-conflict" aria-label="Ajout de la structure au cours" aria-busy={busy}>
    {added!==null?<div>
      <p role="status">Structure ajoutée au cours : {added.count} élément(s). Aucune notion ajoutée.</p>
      <Link to="/domains/$domainId/courses/$courseId" params={{domainId,courseId}}
        search={added.firstSectionId?{sectionId:added.firstSectionId}:{mode:'tree'}}
        target="_blank" rel="noopener noreferrer">
        {added.firstSectionId?'Ouvrir la première section ajoutée (nouvel onglet)':'Voir le plan du cours (nouvel onglet)'}
      </Link>
      <p>L’aperçu reste ouvert ici pour ajouter des notions, des tags ou des liens.</p>
    </div>:
      !confirming&&!stale&&<button ref={prepare} type="button" disabled={locked||busy} onClick={()=>{setError('');setConfirming(true);}}>
        Préparer l’ajout de la structure
      </button>}
    {confirming&&<aside aria-labelledby={id}>
      <h6 id={id} ref={review} tabIndex={-1}>Vérifier la structure à ajouter</h6>
      {canOmit&&<label><input type="checkbox" checked={omitUnsourced} disabled={busy||locked}
        onChange={event=>setOmitUnsourced(event.currentTarget.checked)}/> Exclure les chapitres sans référence source</label>}
      <p>{modules} module(s), {chapters} chapitre(s), {sections} section(s) repérée(s) dans les sources.</p>
      {omitUnsourced&&chapters===0&&<p role="status">Il ne reste aucun chapitre à ajouter.</p>}
      {!!outline?.length&&<ol aria-label="Plan exact à ajouter">{outline.map((module,m)=><li key={m}>
        <strong>Module : {module.name}</strong>
        {!!module.chapters.length&&<ol>{module.chapters.map((chapter,c)=><li key={c}>
          <span>Chapitre : {chapter.name}</span>
          {chapter.origin==='generated'&&<small> · Sans référence source</small>}
          {!!chapter.sections.length&&<ol>{chapter.sections.map((section,s)=><li key={s}>Section : {section}</li>)}</ol>}
        </li>)}</ol>}
      </li>)}</ol>}
      <p>La structure existante et le niveau du cours restent inchangés. Les notions, tags et liens ne sont pas ajoutés.</p>
      <div className="domains-actions">
        <button type="button" className="primary" disabled={locked||busy||(omitUnsourced&&chapters===0)} onClick={()=>void apply()}>{busy?'Ajout en cours…':'Confirmer l’ajout de la structure'}</button>
        <button type="button" disabled={busy} onClick={()=>{setConfirming(false);setOmitUnsourced(false);requestAnimationFrame(()=>prepare.current?.focus());}}>Annuler l’ajout de la structure</button>
      </div>
    </aside>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
  </section>;
}
