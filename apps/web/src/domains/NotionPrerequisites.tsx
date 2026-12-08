import {useId,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {LearningEvidence} from './LearningEvidence';
import {PrerequisiteEvidencePanel} from './PrerequisiteEvidencePanel';
import {PrerequisitePath} from './PrerequisitePath';
import {hierarchy,identity,type NotionIdentity,type NotionLink} from './notion-links-model';

const route='/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId';
export function NotionPrerequisites({from,name,links}:{from:NotionIdentity;name:string;links:NotionLink[]}){
  const [open,setOpen]=useState(false),title=useId();
  // Only a manually typed prerequisite in this direction belongs here.
  // A related notion, inverse link or dependency is not inferred as a prerequisite.
  const prerequisites=links.filter(link=>link.relation==='prerequisite');
  return <details className="domains-card notion-prerequisites" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Prérequis de la notion{prerequisites.length>0?' · '+prerequisites.length:''}</summary>
    {open&&<section aria-labelledby={title}>
      <h4 id={title}>À apprendre avant cette notion</h4>
      <p>Cette liste reprend les prérequis déclarés dans les relations directes. Elle ne bloque pas la lecture et ne vérifie pas automatiquement ta maîtrise.</p>
      {!prerequisites.length?<p>Aucun prérequis déclaré pour cette notion.</p>:<ul className="domains-list">
        {prerequisites.map(link=><li key={link.id} className="domains-card notion-prerequisite">
          <Link to={route} params={identity(link.target)}>Ouvrir le prérequis : {link.target.name}</Link>
          <p className="notion-link-path">{hierarchy(link.target)}</p>
          {link.note.trim()&&<p className="reader-prose"><strong>Pourquoi :</strong> {link.note}</p>}
          <LearningEvidence identity={identity(link.target)}/>
        </li>)}
      </ul>}
      <PrerequisiteEvidencePanel key={JSON.stringify(prerequisites.map(link=>[link.id,link.revision,identity(link.target),link.target.name]))}
        links={prerequisites} from={from} name={name}/>
      <PrerequisitePath from={from} name={name}/>
    </section>}
  </details>;
}
