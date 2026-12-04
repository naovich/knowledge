import {useEffect,useId,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {domainRequest} from '../domains/domain-model';
import {identity,type NotionIdentity} from '../domains/notion-links-model';
import './prerequisite-path.css';

type Step=NotionIdentity&{name:string;domainName?:string;courseName?:string;sectionName?:string};
type Result={state:'ready'|'empty'|'cycle'|'limited';steps:Step[];mastery:'unknown'};
type Load={phase:'loading'}|{phase:'ready';result:Result}|{phase:'error'};
const identityKey=(target:NotionIdentity)=>Object.values(identity(target)).join('/');
const context=(step:Step)=>[step.domainName,step.courseName,step.sectionName].filter(Boolean).join(' › ');

export function PrerequisitePathPanel({scope}:{scope:NotionIdentity}){
  const prefix=useId();
  const [shown,setShown]=useState(false),[attempt,refresh]=useState(0),[load,setLoad]=useState<Load>({phase:'loading'});
  const scopeQuery=new URLSearchParams(identity(scope)).toString();
  const expected=identityKey(scope);
  useEffect(()=>{
    if(!shown)return;
    const controller=new AbortController();
    void domainRequest<Result>('/api/prerequisite-path?'+scopeQuery,controller.signal).then(result=>{
      if(controller.signal.aborted)return;
      if(result.state==='ready'&&(result.steps.length<2||identityKey(result.steps.at(-1)!)!==expected)){
        setLoad({phase:'error'});return;
      }
      setLoad({phase:'ready',result});
    }).catch(()=>{if(!controller.signal.aborted)setLoad({phase:'error'});});
    return ()=>controller.abort();
  },[shown,scopeQuery,expected,attempt]);
  return <section className="reader-prerequisite-path" aria-labelledby={prefix+'heading'}>
    <h2 id={prefix+'heading'}>Parcours selon les prérequis</h2>
    <p>Cette vue suit uniquement les liens déclarés comme prérequis de cette notion. Elle ne calcule pas ta maîtrise et ne détecte pas les lacunes.</p>
    <button className="secondary" type="button" aria-expanded={shown} aria-controls={prefix+'body'} onClick={()=>{
      if(!shown)setLoad({phase:'loading'});
      setShown(value=>!value);
    }}>{shown?'Masquer le parcours':'Afficher l’ordre des prérequis'}</button>
    <div id={prefix+'body'} hidden={!shown}>
      {shown&&<>
        {load.phase==='loading'&&<p role="status">Recherche du parcours déclaré…</p>}
        {load.phase==='error'&&<div role="alert" className="notice notice-error">
          <p>Le parcours n’est pas disponible pour l’instant.</p>
          <button type="button" className="secondary" onClick={()=>{setLoad({phase:'loading'});refresh(value=>value+1);}}>Recharger le parcours</button>
        </div>}
        {load.phase==='ready'&&<PathResult result={load.result}/>}
      </>}
    </div>
  </section>;
}
function PathResult({result}:{result:Result}){
  if(result.state==='empty')return <p className="notice">Aucun prérequis exploitable n’est déclaré pour cette notion. Aucun ordre n’est proposé.</p>;
  if(result.state==='cycle')return <p className="notice">Les dépendances déclarées forment une boucle. Aucun ordre fiable ne peut être proposé.</p>;
  if(result.state==='limited')return <p className="notice">Le périmètre des dépendances est trop large pour établir un parcours complet. Aucun ordre partiel n’est proposé.</p>;
  return <ol aria-label="Ordre des notions selon les dépendances déclarées">
    {result.steps.map((step,index)=>{
      const target=index===result.steps.length-1,trail=context(step),duplicate=result.steps.some(other=>other!==step&&other.name===step.name&&context(other)===trail);
      return <li key={identityKey(step)}>
        {target?<strong>{step.name} · Notion actuelle</strong>
          :<Link to="/domains/$domainId/courses/$courseId/read" params={{domainId:step.domainId,courseId:step.courseId}}
            search={{section:step.sectionId,notion:step.notionId,focus:true}}>{step.name}</Link>}
        {(trail||duplicate)&&<small>{trail}{duplicate&&(trail?' · ':'')+'Identifiant : '+step.notionId.slice(0,8)}</small>}
      </li>;
    })}
  </ol>;
}
