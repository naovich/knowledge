import {DomainApiError} from './domain-model.ts';
import {type LearningEvidence} from './learning-evidence-model.ts';
import type {NotionIdentity,NotionLink} from './notion-links-model.ts';

export const prerequisiteEvidenceLimit=12;
const unavailableTarget=new Set(['NOTION_NOT_FOUND','SECTION_NOT_FOUND','COURSE_NOT_FOUND','DOMAIN_NOT_FOUND']);
export type PrerequisiteSignal='missed'|'hesitated'|'remembered'|'no-recall'|'unavailable-target'|'unknown';
type Recall=LearningEvidence['recall']['recent'][number];
export type PrerequisiteEvidenceRow={link:NotionLink;signal:PrerequisiteSignal;recall?:Recall};
const preferredOrder:Record<PrerequisiteSignal,number>={
  'unavailable-target':0,missed:1,hesitated:2,unknown:3,'no-recall':4,remembered:5,
};
const identity=({domainId,courseId,sectionId,notionId}:NotionIdentity)=>({domainId,courseId,sectionId,notionId});
const identityKey=(target:NotionIdentity)=>JSON.stringify([target.domainId,target.courseId,target.sectionId,target.notionId]);
const collator=new Intl.Collator('fr',{sensitivity:'base',numeric:true});

export async function inspectPrerequisiteEvidence(links:readonly NotionLink[],
  load:(id:NotionIdentity,signal:AbortSignal)=>Promise<LearningEvidence>,signal:AbortSignal){
  const scoped=[...new Map(links.filter(link=>link.relation==='prerequisite').map(link=>[identityKey(link.target),link])).values()]
    .sort((a,b)=>collator.compare(a.target.name,b.target.name)||identityKey(a.target).localeCompare(identityKey(b.target)));
  const rows:PrerequisiteEvidenceRow[]=[];
  for(const link of scoped.slice(0,prerequisiteEvidenceLimit)){
    signal.throwIfAborted();
    try{
      const data=await load(identity(link.target),signal);
      signal.throwIfAborted();
      if(data.courseId!==link.target.courseId||data.notionId!==link.target.notionId||data.recall.nature!=='self-assessed-flashcard'||
        !Number.isSafeInteger(data.recall.total)||data.recall.total<0||!Array.isArray(data.recall.recent)){
        rows.push({link,signal:'unknown'});continue;
      }
      const record=data.recall.recent[0];
      if(record&&data.recall.total>0&&Number.isFinite(Date.parse(record.occurredAt))&&
        (record.outcome==='missed'||record.outcome==='hesitated'||record.outcome==='remembered')){
        rows.push({link,signal:record.outcome,recall:record});
      }else rows.push({link,signal:data.recall.total===0&&data.recall.recent.length===0?'no-recall':'unknown'});
    }catch(error){
      signal.throwIfAborted();
      rows.push({link,signal:error instanceof DomainApiError&&unavailableTarget.has(error.code)?'unavailable-target':'unknown'});
    }
  }
  return {total:scoped.length,rows:rows.sort((a,b)=>preferredOrder[a.signal]-preferredOrder[b.signal])};
}
