import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {readLearningEvidence} from './learning-evidence-model';
import {hierarchy,identity,listNotionLinks,type NotionIdentity,type NotionLink} from './notion-links-model';
import {RelationCitation} from './RelationCitation';
import {inspectPrerequisiteEvidence,type PrerequisiteSignal} from './prerequisite-evidence';

import {buildPrerequisitePath,pathNodeKey} from './prerequisite-path';

const route='/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId';
type Report=Awaited<ReturnType<typeof inspectPrerequisiteEvidence>>&{
  via:Map<string,string>; partial:boolean; cycle:boolean;
};
const labels:Record<PrerequisiteSignal,string>={
  missed:'Rappel déclaré non retenu',hesitated:'Rappel déclaré avec hésitation',remembered:'Rappel déclaré retenu',
  'no-recall':'Aucun rappel déclaré','unavailable-target':'Notion introuvable à cet emplacement',unknown:'Activité non vérifiable',
};
const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});

export function PrerequisiteEvidencePanel({links,from,name}:{links:NotionLink[];from:NotionIdentity;name:string}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const title=useRef<HTMLHeadingElement>(null),trigger=useRef<HTMLButtonElement>(null);
  const [busy,setBusy]=useState(false),[report,setReport]=useState<Report|null>(null),[error,setError]=useState('');
  const [includeIndirect,setIncludeIndirect]=useState(false),[gapsOnly,setGapsOnly]=useState(false);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{if(report)title.current?.focus();},[report]);

  async function check(){
    if(request.current)return;
    const c=new AbortController();request.current=c;setBusy(true);setError('');setReport(null);
    try{
      const rootKey=pathNodeKey(from);
      const direct=new Set(links.map(link=>pathNodeKey(link.target)));
      const via=new Map<string,string>(), extra:NotionLink[]=[];
      const path=includeIndirect&&links.length?await buildPrerequisitePath({...from,name},(node,signal)=>
        pathNodeKey(node)===rootKey?Promise.resolve(links):listNotionLinks(node,signal),c.signal):null;
      if(path&&!path.cycle){
        const visited=new Set(path.order.map(pathNodeKey));
        for(const reason of path.reasons){
          const key=pathNodeKey(reason.before);
          if(key===rootKey||direct.has(key)||via.has(key)||!visited.has(key))continue;
          via.set(key,reason.after.name);
          extra.push(reason.link);
        }
      }
      const result=await inspectPrerequisiteEvidence([...links,...extra],readLearningEvidence,c.signal);
      if(!c.signal.aborted)setReport({...result,via,partial:Boolean(path&&(path.limited||path.unreadable.length)),cycle:Boolean(path?.cycle)});
    }catch{if(!c.signal.aborted)setError('Les rappels ne peuvent pas être vérifiés. Réessaie.');}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }

  const visible=report?.rows.filter(({signal})=>!gapsOnly||signal==='missed'||signal==='hesitated'||signal==='unavailable-target')??[];

  return <section className="domains-card" aria-labelledby={id+'title'} aria-busy={busy}>
    <h4 id={id+'title'}>Bases à vérifier</h4>
    <p>Les rappels déclarés sur les prérequis peuvent t’aider à savoir quoi revoir. Un rappel retenu ou absent ne prouve ni maîtrise ni lacune.</p>
    <label><input type="checkbox" checked={includeIndirect} disabled={busy} onChange={event=>{
      setIncludeIndirect(event.currentTarget.checked);setReport(null);setError('');
    }}/> Inclure les prérequis indirects déclarés</label>
    <button ref={trigger} type="button" disabled={busy} onClick={()=>void check()}>
      {report?'Relire les rappels des prérequis':'Vérifier les rappels des prérequis'}
    </button>
    {busy&&<div className="domains-actions"><p role="status">Lecture des rappels…</p>
      <button type="button" onClick={()=>{request.current?.abort();request.current=null;setBusy(false);requestAnimationFrame(()=>trigger.current?.focus());}}>Annuler la vérification</button>
    </div>}
    {error&&<p role="alert">{error}</p>}
    {report&&<div>
      <h5 tabIndex={-1} ref={title}>Résultat des rappels sur les prérequis</h5>
      {report.cycle&&<p>Une boucle empêche de vérifier les bases indirectes. Seuls les prérequis directs sont affichés.</p>}
      {report.partial&&<p>Exploration incomplète : certaines relations indirectes n’ont pas pu être vérifiées.</p>}
      {report.total===0?<p>Aucun prérequis direct déclaré. Cela ne veut pas dire que toutes les bases sont acquises.</p>:<>
        {report.total>report.rows.length&&<p>Vérification limitée : {report.rows.length} prérequis consultés sur {report.total}.</p>}
        <label><input type="checkbox" checked={gapsOnly} onChange={event=>setGapsOnly(event.currentTarget.checked)}/> Afficher seulement les bases à revoir ou introuvables</label>
        {!visible.length?<p>Aucun signal à revoir ou prérequis introuvable parmi les résultats consultés.</p>:
        <ul aria-label="Rappels des prérequis" className="domains-list">
          {visible.map(({link,signal,recall})=><li key={pathNodeKey(link.target)} className="domains-card">
            {signal==='unavailable-target'?<strong>{link.target.name}</strong>:
              <Link to={route} params={identity(link.target)}>{link.target.name}</Link>}
            <p><strong>{labels[signal]}</strong>{recall?<> · <time dateTime={recall.occurredAt}>{date.format(new Date(recall.occurredAt))}</time></>:null}</p>
            <p className="notion-link-path">{hierarchy(link.target)}</p>
            {report.via.has(pathNodeKey(link.target))&&<p>Prérequis indirect, déclaré avant {report.via.get(pathNodeKey(link.target))}.</p>}
            {link.note.trim()&&<p>Pourquoi ce lien : {link.note}</p>}
            {link.citation&&<RelationCitation citation={link.citation}/>}
            {(signal==='missed'||signal==='hesitated')&&<Link to="/revision" search={{courseId:link.target.courseId}}>Préparer une révision du cours</Link>}
          </li>)}
        </ul>}
      </>}
    </div>}
  </section>;
}
