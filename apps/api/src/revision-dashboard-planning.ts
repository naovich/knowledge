import type { IncomingMessage, ServerResponse } from 'node:http';

import type { CourseStructureStore } from './course-structure.ts';
import type { CourseStore } from './courses.ts';
import type { DomainStore } from './domains.ts';
import { ApiError } from './model.ts';
import type { NotionStore } from './notions.ts';
import {
  generateRevisionPlanning,
  type RevisionPlanningNotion,
  type RevisionSuggestion,
} from './revision-planning.ts';
import type { RevisionSessionStore } from './revision-sessions.ts';
import {nextCivilDay,planVersion,revisionPlanId,revisionPlanVersion,validCivilDate,type RevisionPostponements} from './revision-postponements.ts';

type PlanningStores = {
  domains: DomainStore;
  courses: CourseStore;
  structure: CourseStructureStore;
  notions: NotionStore;
};

export type RevisionPlanningCourse = {
  id: string;
  name: string;
  domainName: string;
  dueSuggestions: RevisionSuggestion[];
  upcomingSuggestions: RevisionSuggestion[];
};

export type RevisionAttentionRow={
  domainId:string;courseId:string;sectionId:string;notionId:string;
  title:string;context:[string,string,string,string,string];
  due:boolean;dueOn:string;reason:string;priority:'high'|'normal';
  recall:'missed'|'hesitated'|null;recalledOn:string|null;
};
type AttentionScope={domainId?:string;courseId?:string;notionId?:string};
const maxAttentionRows=60;

export type RevisionDashboardPlanning = {
  referenceDate: string;
  generatedAt: string;
  timeZone: string;
  courses: RevisionPlanningCourse[];
  coverage: {
    includedNotionCount: number;
    excludedWithoutValidCreatedAt: number;
    linkedValidatedAttemptCount: number;
    policy: string;
    notCovered: string[];
  };
};

const validTimeZone = (value: string) => {
  if (!value || value.length > 100 || !value.isWellFormed()) return false;
  try { new Intl.DateTimeFormat('fr-FR', { timeZone: value }).format(); return true; }
  catch { return false; }
};

function civilDate(instant: string | Date, timeZone: string) {
  const date = typeof instant === 'string' ? new Date(instant) : instant;
  if (!Number.isFinite(date.getTime())) return undefined;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value;
  const year = part('year'), month = part('month'), day = part('day');
  return year && month && day ? `${year}-${month}-${day}` : undefined;
}

export function makeRevisionDashboardPlanningService(
  stores: PlanningStores,
  sessions: Pick<RevisionSessionStore, 'listPlanningEvidence'>,
  clock: () => Date = () => new Date(),
  postponements?: RevisionPostponements,
) {
  async function build(timeZone:string,focus?:AttentionScope,includeAttention=false){

    if (!validTimeZone(timeZone))
      throw new ApiError(400, 'INVALID_TIME_ZONE', 'Le fuseau horaire du navigateur n’est pas reconnu.');
    const now = clock();
    const today = civilDate(now, timeZone)!;
    const evidence = await sessions.listPlanningEvidence();
    const courses: RevisionPlanningCourse[] = [];
    const attentionRows:RevisionAttentionRow[]=[];
    let scopedAction: {baseline:string;nextDueOn:string;version:string}|undefined;
    let includedNotionCount = 0;
    let excludedWithoutValidCreatedAt = 0;
    let linkedValidatedAttemptCount = 0;

    for (const domain of await stores.domains.list()) {
      if(focus?.domainId&&domain.id!==focus.domainId)continue;
      for (const course of await stores.courses.list(domain.id)) {
        if(focus?.courseId&&course.id!==focus.courseId)continue;
        const notions: RevisionPlanningNotion[] = [];
        const latestEvidence=new Map<string,string>();
        const nodes=await stores.structure.list(domain.id,course.id);
        const contextByNotion=new Map<string,Pick<RevisionAttentionRow,'sectionId'|'context'>>();
        const nodeById=includeAttention?new Map(nodes.map(node=>[node.id,node])):null;
        for (const section of nodes.filter(node => node.kind === 'section')) {
          for (const notion of await stores.notions.list(domain.id, course.id, section.id)) {
            if(focus?.notionId&&notion.id!==focus.notionId)continue;
            const introducedOn = civilDate(notion.createdAt, timeZone);
            if (!introducedOn || introducedOn > today) { excludedWithoutValidCreatedAt++; continue; }
            const activities = evidence
              .filter(item => item.notionId === notion.id) // follows a notion moved from another course (E1-US07)
              .sort((left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt))
              .flatMap(item => {
                const occurredOn = civilDate(item.occurredAt, timeZone);
                if(!occurredOn||occurredOn<introducedOn||occurredOn>today)return [];
                latestEvidence.set(notion.id,item.occurredAt+'|'+item.outcome);
                return [{ kind: 'validated-attempt' as const, occurredOn, outcome: item.outcome }];
              });
            linkedValidatedAttemptCount += activities.length;
            notions.push({ id: notion.id, title: notion.title.trim() || notion.name, introducedOn, activities });
            if(nodeById){
              const chapter=nodeById.get(section.parentId);
              const module=chapter?.kind==='chapter'?nodeById.get(chapter.parentId):undefined;
              if(chapter&&module?.kind==='module'&&module.parentId===course.id)
                contextByNotion.set(notion.id,{sectionId:section.id,context:[domain.name,course.name,module.name,chapter.name,section.name]});
            }
          }
        }
        if (!notions.length) continue;
        includedNotionCount += notions.length;
        const plan = generateRevisionPlanning({ notions }, { today, now: now.toISOString() });
        const suggest=[...plan.dueSuggestions,...plan.upcomingSuggestions];
        const rows:RevisionSuggestion[]=[];
        for(const suggestion of suggest){
          if(!postponements){rows.push(suggestion);continue;}
          const notionId=suggestion.notion.id;
          const baseline=planVersion(course.id,notionId,latestEvidence.get(notionId)??'');
          const saved=await postponements.read(course.id,notionId);
          const active=saved?.baseline===baseline&&saved.dueOn>suggestion.dueOn?saved:null;
          const dueOn=active?.dueOn??suggestion.dueOn;
          const nextDueOn=nextCivilDay(dueOn>today?dueOn:today);
          const version=planVersion(baseline,active?.revision??'',today,timeZone,dueOn);
          const action=nextDueOn?{nextDueOn,version}:undefined;
          if(focus?.notionId&&action)scopedAction={baseline,...action};
          const timing=dueOn<=today?'due':'upcoming';
          const priority=timing==='due'||suggestion.result?.outcome==='missed'||suggestion.result?.outcome==='hesitated'?'high':'normal';
          rows.push({...suggestion,dueOn,timing,priority,...(action?{postponement:action}:{}),...(active?{
            reason:{kind:'manual-postponement',label:'Report confirmé par toi. Date initiale : '+suggestion.dueOn+'.'},
          }:{})});
        }
        if(postponements)rows.sort((a,b)=>a.dueOn.localeCompare(b.dueOn));
        if(includeAttention)for(const row of rows){
          const context=contextByNotion.get(row.notion.id);
          const outcome=row.result?.outcome;
          const recall=outcome==='hesitated'||outcome==='missed'?outcome:null;
          if(!context||(row.timing!=='due'&&!recall))continue;
          attentionRows.push({domainId:domain.id,courseId:course.id,notionId:row.notion.id,...context,title:row.notion.title,
            due:row.timing==='due',dueOn:row.dueOn,reason:row.reason.label,priority:row.priority,
            recall,recalledOn:recall?row.result?.occurredOn??null:null});
        }
        courses.push({
          id: course.id, name: course.name, domainName: domain.name,
          dueSuggestions: rows.filter(row=>row.timing==='due'),
          upcomingSuggestions: rows.filter(row=>row.timing==='upcoming'),
        });
      }
    }
    courses.sort((left, right) => left.name.localeCompare(right.name, 'fr'));
    const dashboard:RevisionDashboardPlanning={
      referenceDate: today,
      generatedAt: now.toISOString(),
      timeZone,
      courses,
      coverage: {
        includedNotionCount,
        excludedWithoutValidCreatedAt,
        linkedValidatedAttemptCount,
        policy: 'Dates civiles du fuseau utilisateur ; première révision à la création, puis espacement après une flashcard autoévaluée reliée sans ambiguïté. Répéter une notion le même jour ne rend pas l’intervalle plus long.',
        notCovered: [
          'Aucun score ni niveau de maîtrise n’est calculé.',
          'Ouvrir le planning, sélectionner des notions ou afficher le récapitulatif ne crée pas de session et ne démarre aucune question.',
          'Les activités sans résultat explicite et les tentatives non reliées sans ambiguïté sont ignorées.',
        ],
      },
    };
    return {dashboard,scopedAction,attentionRows};
  }
  async function planning(timeZone:string){return (await build(timeZone)).dashboard;}
  return Object.assign(planning,{async attention(timeZone:string,scope:AttentionScope){
    const {dashboard,attentionRows}=await build(timeZone,scope,true);
    const order=(a:RevisionAttentionRow,b:RevisionAttentionRow)=>a.dueOn.localeCompare(b.dueOn)||
      Number(b.priority==='high')-Number(a.priority==='high')||a.context.join(' / ').localeCompare(b.context.join(' / '),'fr')||
      a.title.localeCompare(b.title,'fr')||a.notionId.localeCompare(b.notionId);
    const due=attentionRows.filter(row=>row.due).sort(order);
    const recalls=attentionRows.filter(row=>row.recall).sort((a,b)=>(b.recalledOn??'').localeCompare(a.recalledOn??'')||order(a,b));
    return {referenceDate:dashboard.referenceDate,due:due.slice(0,maxAttentionRows),recalls:recalls.slice(0,maxAttentionRows),
      totals:{due:due.length,recalls:recalls.length}};
  },async postpone(input:unknown){
    if(!postponements||!input||typeof input!=='object'||Array.isArray(input))
      throw new ApiError(400,'INVALID_POSTPONEMENT','Confirme le report d’une notion et sa date proposée.');
    const {courseId,notionId,timeZone,version,nextDueOn}=input as Record<string,unknown>;
    if(Object.keys(input).length!==5||typeof courseId!=='string'||!revisionPlanId.test(courseId)||
      typeof notionId!=='string'||!revisionPlanId.test(notionId)||typeof timeZone!=='string'||!validTimeZone(timeZone)||
      typeof version!=='string'||!revisionPlanVersion.test(version)||!validCivilDate(nextDueOn))
      throw new ApiError(400,'INVALID_POSTPONEMENT','Confirme le report d’une notion et sa date proposée.');
    const saved=await postponements.update(courseId,notionId,async()=>{
      const {scopedAction}=await build(timeZone,{courseId,notionId});
      if(!scopedAction)throw new ApiError(404,'POSTPONEMENT_NOT_FOUND','Cette notion n’est plus disponible dans le planning de ce cours.');
      if(scopedAction.version!==version||scopedAction.nextDueOn!==nextDueOn)
        throw new ApiError(409,'POSTPONEMENT_CHANGED','Le planning a changé. Vérifie la nouvelle date avant de confirmer.');
      return {baseline:scopedAction.baseline,dueOn:nextDueOn};
    });
    return {courseId,notionId,dueOn:saved.dueOn};
  }});
}

export function makeRevisionDashboardPlanningHandler(
  planning: (timeZone:string)=>Promise<RevisionDashboardPlanning>,
) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    let url: URL;
    try { url = new URL(req.url ?? '', 'http://knowledge.local'); }
    catch { return false; }
    if (req.method !== 'GET' || url.pathname !== '/api/revision/planning') return false;
    if ([...url.searchParams.keys()].some(key => key !== 'timeZone'))
      throw new ApiError(400, 'INVALID_PLANNING_QUERY', 'Seul le fuseau horaire peut être précisé.');
    const timeZone = url.searchParams.get('timeZone');
    if (!timeZone) throw new ApiError(400, 'TIME_ZONE_REQUIRED', 'Le fuseau horaire du navigateur est nécessaire.');
    const body = Buffer.from(JSON.stringify(await planning(timeZone)));
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': body.length,
      'cache-control': 'no-store',
    });
    res.end(body);
    return true;
  };
}
