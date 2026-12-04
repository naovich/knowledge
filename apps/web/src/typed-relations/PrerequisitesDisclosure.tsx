import {useEffect,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {identity,type NotionIdentity} from '../domains/notion-links-model';
import {readTypedRelations,relationSentence,type TypedRelation} from './typed-relation-model';

type Props={scope:NotionIdentity;notionName:string;active:boolean;version:number};

export function PrerequisitesDisclosure({scope,notionName,active,version}:Props){
  const [open,setOpen]=useState(false);
  return <details className="domains-card" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Afficher les prérequis d’une notion</summary>
    {open&&active&&<Prerequisites key={version} scope={scope} notionName={notionName}/>}
  </details>;
}

function Prerequisites({scope,notionName}:{scope:NotionIdentity;notionName:string}){
  const [result,setResult]=useState<{relations:TypedRelation[];truncated:boolean}|null>(null);
  const [error,setError]=useState(false),[attempt,retry]=useState(0);
  useEffect(()=>{
    const request=new AbortController();
    void readTypedRelations(scope,'prerequisite',request.signal).then(data=>{
      if(!request.signal.aborted)setResult({truncated:data.truncated,
        relations:data.relations.filter(row=>row.type==='prerequisite'&&row.direction==='incoming')});
    }).catch(()=>{if(!request.signal.aborted)setError(true);});
    return ()=>request.abort();
  },[scope,attempt]);
  return <div>
    <p>Notions à apprendre avant « {notionName} », selon les relations enregistrées. La lecture ne constitue pas une évaluation de maîtrise.</p>
    {!result&&!error&&<p role="status">Chargement des prérequis…</p>}
    {error&&<>
      <p role="alert" className="domains-error">Impossible de charger les prérequis.</p>
      <button type="button" onClick={()=>{setError(false);retry(value=>value+1);}}>Recharger les prérequis</button>
    </>}
    {result&&<>
      {result.truncated&&<p role="status">La liste de relations est limitée : des prérequis peuvent ne pas être affichés.</p>}
      {result.relations.length===0
        ?<p>{result.truncated?'Aucun prérequis trouvé parmi les relations reçues.':'Aucun prérequis direct renseigné pour cette notion.'}</p>
        :<ul className="domains-list" aria-label="Prérequis de la notion">
          {result.relations.map(relation=><li key={relation.id} className="domains-card typed-relation">
            <p><strong className="typed-relation-label">Prérequis</strong> {relationSentence('prerequisite','incoming',notionName,relation.target.name)}</p>
            <p>Maîtrise non évaluée</p>
            <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId" params={identity(relation.target)}>Ouvrir {relation.target.name}</Link>
            <p className="notion-link-path">{[relation.target.domainName,relation.target.courseName,relation.target.moduleName,relation.target.chapterName,relation.target.sectionName].filter(Boolean).join(' → ')}</p>
            {relation.rationale&&<p className="typed-rationale"><strong>Justification :</strong> {relation.rationale}</p>}
          </li>)}
        </ul>}
    </>}
  </div>;
}
