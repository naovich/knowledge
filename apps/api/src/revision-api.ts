import {maxAdaptiveSourcedFormats,maxOpenQuestionNotions} from '../../../packages/revision-format-limits.mts';
import {makeRevisionPostponements,revisionPlanId} from './revision-postponements.ts';
import { randomInt, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { CourseStructureStore, StructureNode } from './course-structure.ts';
import type { CourseStore } from './courses.ts';
import type { DomainStore } from './domains.ts';
import { ApiError } from './model.ts';
import { readPracticalCaseMaterial } from './revision-practical-case.ts';
import { resolveRevisionQuizMaterial, trueFalseContext } from './revision-quiz-material.ts';
import { type makeLoopbackTrueFalseTransport } from './s3-revision-true-false-transport.ts';
import { type makeLoopbackS3FlashcardTransport } from './s3-revision-flashcard-transport.ts';
import { flashcardLimits } from '../../s3/src/revision-flashcards.ts';
import { prepareRevisionQuiz } from './revision-quiz-generation.ts';
import { type S3RevisionQuizTransport } from './s3-revision-quiz-transport.ts';
import { isS3OpenQuestionRequest, type S3OpenQuestionTransport } from './s3-revision-open-question-transport.ts';
import { type SourceStore } from './storage.ts';

import type { Notion, NotionBlock, NotionStore } from './notions.ts';
import { makeRevisionDashboardPlanningHandler, makeRevisionDashboardPlanningService } from './revision-dashboard-planning.ts';
import {
  makeRevisionSessionStore,
  isOrderedStepText,
  orderedStepsLimits,
  type RevisionMaterial,
  type RevisionMaterialBoundary,
  type RevisionFormatPreference,
  type RevisionQuizPick,
  type RevisionSessionStore,
} from './revision-sessions.ts';

export type RevisionCatalogNotion = {
  id: string;
  name: string;
  sectionId: string;
  sectionName: string;
  formats: Array<'flashcard' | 'ordered_steps' | 'quiz_single_choice' | 'open_question' | 'practical_case' | 'true_false'>;
  adaptiveSourcedFormat?: 'true_false' | 'quiz_single_choice' | 'open_question';
  quizPicks?: Array<{sourceId:string;blockId:string;sourceName:string}>;
  openQuestionPicks?: Array<{sourceId:string;blockId:string;sourceName:string}>;
};

export type RevisionCatalogCourse = {
  id: string;
  name: string;
  domainId: string;
  domainName: string;
  notions: RevisionCatalogNotion[];
  /** Present when QCM are written by the real model (not the simulated pilot). */
  quizGeneration?: 'model';
  openQuestionGeneration?: 'model';
  trueFalseGeneration?: 'model';
  flashcardGeneration?: 'model';
};

type MaterialStores = {
  domains: DomainStore;
  courses: CourseStore;
  structure: CourseStructureStore;
  notions: NotionStore;
  trueFalse?: {sources:SourceStore; transport:ReturnType<typeof makeLoopbackTrueFalseTransport>; generation?:'model'};
  quiz?: { sources: SourceStore; transport: S3RevisionQuizTransport; generation?: 'model' };
  /** Present only when an explicit local S3 port is configured; there is no provider fallback. */
  /** modelTransport: real model questions, used only when the learner picks the open question format explicitly. */
  openQuestion?: { sources: SourceStore; transport: S3OpenQuestionTransport; modelTransport?: S3OpenQuestionTransport };
  /** Real flashcards written by the model through S3, used only when the learner picks « Flashcards uniquement ». */
  flashcard?: { transport: ReturnType<typeof makeLoopbackS3FlashcardTransport> };
};

export const openQuestionReviewReason = 'Rappel actif choisi explicitement pour cette notion enregistrée.';

/**
 * The private support of an open question: the trusted saved card text, only when it comes from
 * the notion's own definition or explanation (never an example, caution or free block).
 */
export function openQuestionSupport(notion: Notion) {
  const card = revisionCard(notion);
  const notionName = (notion.title || notion.name).trim();
  if (!card || !(notion.definition.trim() || notion.explanation.trim())) return null;
  const request = { notionId: notion.id, notionName, support: card.answer };
  return isS3OpenQuestionRequest(request) ? request : null;
}

function availableQuizPicks(notion:Notion,section: StructureNode) {
  if(notion.planOrigin?.kind==='s3-model-plan')return notion.planOrigin.refs
    .filter(ref=>/^b[0-9]{4,30}$/u.test(ref.blockId))
    .map(({sourceId,blockId})=>({sourceId,blockId,sourceName:'Passage cité dans la notion'}));
  const origin=section.origin;
  if (origin?.kind!=='s3-learning-plan'||origin.provenanceKind!=='source') return [];
  return origin.refs.map(({sourceId,blockId,sourceName})=>({sourceId,blockId,sourceName}));
}

function trueFalsePicks(notion:Notion,section:StructureNode,parent:StructureNode|undefined){
  if(notion.planOrigin?.kind==='s3-model-plan')return availableQuizPicks(notion,section).slice(0,8)
    .map(({sourceId,blockId})=>({sourceId,blockId}));
  const unique=new Map(trueFalseContext(section,parent).map(ref=>[ref.sourceId+':'+ref.blockId,ref]));
  return [...unique.values()].slice(0,8).map(({sourceId,blockId})=>({sourceId,blockId}));
}
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const maxBodyBytes = 64 * 1024;
const missingMaterial = () => new ApiError(
  404,
  'REVISION_MATERIAL_NOT_FOUND',
  'Ce cours ou cette notion ne fournit plus de carte de révision utilisable.',
);

function firstBlockText(blocks: readonly NotionBlock[]) {
  for (const block of blocks) {
    if (block.kind === 'list') {
      const value = block.items.filter(item => item.trim()).join('\n').trim();
      if (value) return value;
    } else {
      const value = block.text.trim();
      if (value) return value;
    }
  }
  return '';
}

/** Cut a string to at most `max` UTF-16 code units without splitting a surrogate pair. */
function clip(text:string,max:number){
  const cut=text.slice(0,max);
  return /[\uD800-\uDBFF]$/u.test(cut)?cut.slice(0,-1):cut;
}

/** Use only text already saved on the notion card; never synthesize a question or answer. */
export function revisionCard(notion: Notion) {
  const prompt = notion.title.trim() || notion.name.trim();
  const answer = [notion.definition, notion.explanation, notion.example, notion.caution]
    .map(value => value.trim()).find(Boolean) || firstBlockText(notion.blocks);
  return prompt && prompt.length <= 4000 && answer && answer.length <= 50000 ? { prompt, answer } : null;
}

/** Accept only a dedicated list whose every item has an explicit, consecutive numeric marker. */
export function numberedSteps(notion: Notion) {
  const candidates = notion.blocks.flatMap(block => {
    if (block.kind !== 'list' || block.items.length < orderedStepsLimits.minimum ||
      block.items.length > orderedStepsLimits.maximum) return [];
    const parsed = block.items.map(item => /^\s*(\d{1,2})[.)]\s+([\s\S]*\S)\s*$/u.exec(item));
    if (parsed.some(match => !match) || parsed.some((match, index) => Number(match![1]) !== index + 1) ||
      parsed.some(match => !isOrderedStepText(match![2]))) return [];
    return [parsed.map(match => match![2]!)];
  });
  return candidates.length === 1 ? candidates[0]! : null;
}

function shuffledDifferently<T>(source: readonly T[]) {
  const shuffled = [...source];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const target = randomInt(index + 1);
    [shuffled[index], shuffled[target]] = [shuffled[target]!, shuffled[index]!];
  }
  if (shuffled.every((value, index) => value === source[index]))
    [shuffled[0], shuffled[1]] = [shuffled[1]!, shuffled[0]!];
  return shuffled;
}

async function locateCourse(stores: MaterialStores, courseId: string) {
  for (const domain of await stores.domains.list()) {
    const course = (await stores.courses.list(domain.id)).find(candidate => candidate.id === courseId);
    if (course) return { domain, course };
  }
  throw missingMaterial();
}

async function usableNotions(stores: MaterialStores, domainId: string, courseId: string, nodes?: StructureNode[]) {
  const structure=nodes??await stores.structure.list(domainId,courseId);
  const sections=structure.filter(node=>node.kind==='section');
  const byId=new Map(structure.map(node=>[node.id,node]));
  const rows: Array<{
    notion: Notion;
    section: StructureNode;
    parent: StructureNode | undefined;
    card: { prompt: string; answer: string } | null;
    orderedSteps: string[] | null;
  }> = [];
  for (const section of sections) {
    for (const notion of await stores.notions.list(domainId, courseId, section.id)) {
      const card = revisionCard(notion);
      if (card||notion.practicalCase) rows.push({ notion, section, parent:byId.get(section.parentId), card, orderedSteps: numberedSteps(notion) });
    }
  }
  return rows;
}

type UsableNotion=Awaited<ReturnType<typeof usableNotions>>[number];

function authoredCase(row:UsableNotion){
  const material=readPracticalCaseMaterial(row.notion.practicalCase);
  return material?{id:randomUUID(),notionId:row.notion.id,kind:'practical_case' as const,prompt:material.instruction,material}:null;
}


/** The mock needs a second passage as its distractor; a model statement can come from a single passage. */
const trueFalseMinimumPicks=(stores:MaterialStores)=>stores.trueFalse?.generation==='model'?1:2;

function adaptiveSourcedFormat(stores:MaterialStores,row:UsableNotion){
  // Keep the combined adaptive pilot behind the same explicit flag as the
  // true/false pilot. Do not select among several sources for a QCM.
  if(!stores.trueFalse||row.orderedSteps)return null;
  // A real model statement also sends the passages to the provider: only on an explicit vrai/faux choice.
  if(stores.trueFalse.generation!=='model'&&trueFalsePicks(row.notion,row.section,row.parent).length>=2)return 'true_false' as const;
  // A real model QCM sends the passage to the provider: only when the learner picks the QCM format explicitly.
  if(stores.quiz&&stores.quiz.generation!=='model'&&availableQuizPicks(row.notion,row.section).length===1)return 'quiz_single_choice' as const;
  if(stores.openQuestion&&openQuestionSupport(row.notion)&&
    (row.notion.planOrigin?.kind!=='s3-model-plan'||row.notion.planOrigin.refs.length===1))return 'open_question' as const;
  return null;
}

export function makeRevisionMaterialService(stores: MaterialStores): RevisionMaterialBoundary & {
  catalog(): Promise<RevisionCatalogCourse[]>;
} {
  return {
    async catalog() {
      const result: RevisionCatalogCourse[] = [];
      const sourceNames=new Map<string,Promise<string>>();
      const sourceName=(sourceId:string)=>{
        const cached=sourceNames.get(sourceId);
        if(cached)return cached;
        const next=stores.openQuestion!.sources.metadata(sourceId).then(source=>source.title||source.filename).catch(()=> 'Document cité');
        sourceNames.set(sourceId,next);
        return next;
      };
      for (const domain of await stores.domains.list()) {
        for (const course of await stores.courses.list(domain.id)) {
          const rows = await usableNotions(stores, domain.id, course.id);
          if (!rows.length) continue;
          result.push({
            id: course.id,
            name: course.name,
            domainId: domain.id,
            domainName: domain.name,
            ...(stores.quiz?.generation==='model'?{quizGeneration:'model' as const}:{}),
            ...(stores.openQuestion?.modelTransport?{openQuestionGeneration:'model' as const}:{}),
            ...(stores.trueFalse?.generation==='model'?{trueFalseGeneration:'model' as const}:{}),
            ...(stores.flashcard?{flashcardGeneration:'model' as const}:{}),
            notions: await Promise.all(rows.map(async row => {
              const {notion,section,parent,orderedSteps}=row;
              if(!row.card)return {id:notion.id,name:notion.title||notion.name,sectionId:section.id,sectionName:section.name,formats:['practical_case']};
              const quizPicks=stores.quiz ? availableQuizPicks(notion,section) : [];
              const formats: RevisionCatalogNotion['formats']=['flashcard', ...(orderedSteps ? ['ordered_steps'] as const : [])];
              if (quizPicks.length) formats.push('quiz_single_choice');
              if (stores.trueFalse && trueFalsePicks(notion,section,parent).length>=trueFalseMinimumPicks(stores)) formats.push('true_false');
              const openEligible=!!stores.openQuestion&&!!openQuestionSupport(notion);
              const refs=notion.planOrigin?.kind==='s3-model-plan'?notion.planOrigin.refs:[];
              const openQuestionPicks=openEligible&&refs.length>1?await Promise.all(
                refs.filter(ref=>/^b[0-9]{4,30}$/u.test(ref.blockId)).map(async ({sourceId,blockId})=>({sourceId,blockId,sourceName:await sourceName(sourceId)})),
              ):undefined;
              if(openEligible&&(!openQuestionPicks||openQuestionPicks.length))formats.push('open_question');
              if (notion.practicalCase) formats.push('practical_case');
              const adaptiveFormat=adaptiveSourcedFormat(stores,row);
              return { id:notion.id, name:notion.title||notion.name, sectionId:section.id, sectionName:section.name, formats,
                ...(quizPicks.length ? {quizPicks} : {}),...(openQuestionPicks?.length?{openQuestionPicks}:{}),...(adaptiveFormat?{adaptiveSourcedFormat:adaptiveFormat}:{}) };
            })),
          });
        }
      }
      return result;
    },

    async validateSelection(courseId, notionIds, formatPreference: RevisionFormatPreference = 'flashcard', quizPick, openQuestionPick, openQuestionStyle) {
      const { domain, course } = await locateCourse(stores, courseId);
      const rows = await usableNotions(stores, domain.id, course.id);
      const selected = notionIds.map(id => rows.find(row => row.notion.id === id));
      if (selected.some(row => !row)) throw missingMaterial();
      if(formatPreference!=='practical_case'&&formatPreference!=='adaptive'&&selected.some(row=>!row?.card))
        throw new ApiError(422,'REVISION_FORMAT_UNAVAILABLE','Cette notion ne propose pour l’instant qu’un cas pratique.');
      async function generateQuiz(row:UsableNotion,{sourceId,blockId}:{sourceId:string;blockId:string}){
        const quiz=stores.quiz;
        if(!quiz||!availableQuizPicks(row.notion,row.section).some(ref=>ref.sourceId===sourceId&&ref.blockId===blockId))
          throw new ApiError(422,'REVISION_FORMAT_UNAVAILABLE','Ce passage n’est pas attesté pour cette notion.');
        const {request,question}=await prepareRevisionQuiz(
          {domainId:domain.id,courseId,sectionId:row.section.id,notionId:row.notion.id,picks:[{sourceId,blockId}]},
          {notions:stores.notions,structure:stores.structure,sources:quiz.sources},quiz.transport,
          {explicitPermission:true,signal:AbortSignal.timeout(quiz.generation==='model'?30_000:12_000)},
        );
        return {id:randomUUID(),notionId:row.notion.id,kind:'quiz_single_choice' as const,prompt:question.stem,request,question,
          ...(quiz.generation==='model'?{generation:'model' as const}:{})};
      }
      if (formatPreference === 'quiz_single_choice') {
        const row=selected[0];
        if(!stores.quiz||!row||selected.length!==1||!quizPick)
          throw new ApiError(422,'REVISION_FORMAT_UNAVAILABLE',(stores.quiz?.generation==='model'?'Le QCM':'Le QCM simulé')+' exige un passage attesté et une notion.');
        if(!availableQuizPicks(row.notion,row.section).some(ref=>ref.sourceId===quizPick.sourceId&&ref.blockId===quizPick.blockId))
          throw new ApiError(422,'REVISION_FORMAT_UNAVAILABLE','Ce passage n’est pas attesté pour cette notion.');
        let exercise;
        try{exercise=await generateQuiz(row,quizPick);}catch{
          throw new ApiError(422,'REVISION_QUIZ_UNAVAILABLE',(stores.quiz?.generation==='model'?'Le QCM':'Le QCM simulé')+' n’a pas pu être préparé. Vérifie le passage et réessaie.');
        }
        return {course:{id:course.id,name:course.name},notions:[{id:row.notion.id,name:row.notion.title||row.notion.name}],exercises:[exercise]};
      }
      async function generateTrueFalse(row:NonNullable<typeof selected[number]>){
        const pilot=stores.trueFalse;
        const picks=trueFalsePicks(row.notion,row.section,row.parent);
        if(!pilot||picks.length<trueFalseMinimumPicks(stores))return null;
        const scope={domainId:domain.id,courseId,sectionId:row.section.id,notionId:row.notion.id,picks};
        const storesForPilot={notions:stores.notions,structure:stores.structure,sources:pilot.sources};
        const material=await resolveRevisionQuizMaterial(scope,storesForPilot,true);
        const question=await pilot.transport(material.request,{explicitPermission:true,signal:AbortSignal.timeout(pilot.generation==='model'?24_000:10_000)});
        if(!question)return null;
        const latest=await resolveRevisionQuizMaterial(scope,storesForPilot,true);
        if(latest.notionRevision!==material.notionRevision||latest.sectionRevision!==material.sectionRevision||latest.chapterRevision!==material.chapterRevision||
          JSON.stringify(latest.request)!==JSON.stringify(material.request))return null;
        return {id:randomUUID(),notionId:row.notion.id,kind:'true_false' as const,prompt:question.prompt.assertion,question,request:material.request};
      }
      if(formatPreference==='true_false'){
        const row=selected[0];
        const unavailable=()=>new ApiError(422,'REVISION_TRUE_FALSE_UNAVAILABLE',stores.trueFalse?.generation==='model'?'Le vrai/faux n’a pas pu être préparé. Il faut une seule notion avec au moins un passage attesté ; réessaie. Ta sélection est conservée.':'Le vrai/faux simulé nécessite une notion et au moins deux passages distincts attestés pour cette notion. Ta sélection est conservée.');
        if(!row||selected.length!==1)throw unavailable();
        let exercise;
        try{exercise=await generateTrueFalse(row);}catch{throw unavailable();}
        if(!exercise)throw unavailable();
        return {course:{id:course.id,name:course.name},notions:[{id:row.notion.id,name:row.notion.title||row.notion.name}],exercises:[exercise]};
      }
      async function generateOpenQuestion(row:UsableNotion,adaptive:boolean,pick?:RevisionQuizPick,deadline?:AbortSignal,recheck?:(validate:()=>Promise<boolean>)=>void,style?:'short'){
        const baseRequest=openQuestionSupport(row.notion);
        const pilot=stores.openQuestion;
        if(!baseRequest||!pilot)return null;
        const origin=row.notion.planOrigin;
        const ref=origin?.kind==='s3-model-plan'?(pick?
          origin.refs.find(item=>item.sourceId===pick.sourceId&&item.blockId===pick.blockId):
          origin.refs.length===1?origin.refs[0]:undefined):undefined;
        if(!ref&&(pick||origin?.kind==='s3-model-plan'))return null;
        const scope=ref?{domainId:domain.id,courseId:course.id,sectionId:row.section.id,
          notionId:row.notion.id,picks:[{sourceId:ref.sourceId,blockId:ref.blockId}]}:undefined;
        const readers={notions:stores.notions,structure:stores.structure,sources:pilot.sources};
        const material=scope?await resolveRevisionQuizMaterial(scope,readers):undefined;
        const citation=material?.citations[0];
        if(ref&&(!citation||citation.preparedVersion!==ref.preparedVersion||material?.notionRevision!==row.notion.revision))return null;
        const passage=material?.request.support[0]?.blocks[0];
        if(material&&!passage)return null;
        const request={...(passage?{...baseRequest,support:passage.text}:baseRequest),...(style?{style}:{})};
        if(!isS3OpenQuestionRequest(request))return null;
        const model=!adaptive&&pilot.modelTransport?pilot.modelTransport:undefined;
        if(style&&!model)return null;
        const {prompt}=await (model??pilot.transport).generate(request,deadline??AbortSignal.timeout(model?15_000:10_000));
        if(scope){
          const validate=async()=>JSON.stringify(await resolveRevisionQuizMaterial(scope,readers))===JSON.stringify(material);
          if(recheck)recheck(validate);
          else if(!await validate())return null;
        }
        return {id:randomUUID(),notionId:row.notion.id,kind:'open_question' as const,prompt,
          reviewReason:citation?'Rappel actif à partir d’un passage cité dans cette notion.':
            adaptive?'Rappel actif proposé à partir de la définition ou de l’explication de cette notion.':openQuestionReviewReason,
          support:request.support,
          ...(model?{generation:'model' as const}:{}),...(style?{answerStyle:style}:{}),
          ...(citation?{sourceReference:{...citation,domainId:domain.id,courseId:course.id},...(pick?{explicitSourcePick:true as const}:{})}:{})};
      }
      if(formatPreference==='practical_case'){
        const eligible=selected.map(row => {
          const exercise=row&&authoredCase(row);
          if(!row||!exercise)
            throw new ApiError(422,'REVISION_FORMAT_UNAVAILABLE','Chaque notion sélectionnée doit contenir un cas pratique rédigé. La sélection est conservée.');
          return {notion:{id:row.notion.id,name:row.notion.title||row.notion.name},exercise};
        });
        return {course:{id:course.id,name:course.name},notions:eligible.map(row=>row.notion),exercises:eligible.map(row=>row.exercise)};
      }
      if (formatPreference === 'open_question') {
        if(openQuestionStyle&&!stores.openQuestion?.modelTransport)
          throw new ApiError(422,'REVISION_FORMAT_UNAVAILABLE','Les réponses courtes sont écrites par l’IA, qui n’est pas activée pour les questions sur ce serveur.');
        if(!stores.openQuestion||!selected.length||selected.length>maxOpenQuestionNotions)
          throw new ApiError(422,'REVISION_FORMAT_UNAVAILABLE','Les questions ouvertes exigent S3 local et jusqu’à '+maxOpenQuestionNotions+' notions.');
        const rows=selected as UsableNotion[];
        for(const row of rows){
          if(!openQuestionSupport(row.notion))
            throw new ApiError(422,'REVISION_FORMAT_UNAVAILABLE','Chaque notion doit avoir une définition ou une explication enregistrée. Ta sélection est conservée.');
          const refs=row.notion.planOrigin?.kind==='s3-model-plan'?row.notion.planOrigin.refs:[];
          if((refs.length>1&&(rows.length>1||!openQuestionPick))||
            (openQuestionPick&&(rows.length!==1||!refs.some(ref=>ref.sourceId===openQuestionPick.sourceId&&ref.blockId===openQuestionPick.blockId))))
            throw new ApiError(422,'REVISION_OPEN_QUESTION_UNAVAILABLE','Pour une notion qui cite plusieurs passages, sélectionne-la seule et choisis le passage. Ta sélection est conservée.');
        }
        // One deadline across the whole preparation, with no partial session on a failure.
        const deadline=AbortSignal.timeout(stores.openQuestion.modelTransport?15_000:10_000);
        const checks:Array<()=>Promise<boolean>>=[];
        const exercises=await Promise.all(rows.map(row=>generateOpenQuestion(row,false,openQuestionPick,deadline,check=>checks.push(check),openQuestionStyle).catch(()=>null)));
        if(exercises.some(exercise=>exercise===null)||deadline.aborted||
          !(await Promise.all(checks.map(check=>check().catch(()=>false)))).every(Boolean))
          throw new ApiError(422,'REVISION_OPEN_QUESTION_UNAVAILABLE',
            'Une question n’a pas pu être préparée par S3. Vérifie les passages cités et réessaie. Ta sélection est conservée.');
        return {course:{id:course.id,name:course.name},
          notions:rows.map(row=>({id:row.notion.id,name:row.notion.title||row.notion.name})),
          exercises:exercises.filter(exercise=>exercise!==null)};
      }
      if (formatPreference === 'ordered_steps') {
        const unavailable = selected.filter(row => !row!.orderedSteps)
          .map(row => row!.notion.title || row!.notion.name);
        if (unavailable.length) throw new ApiError(
          422,
          'REVISION_FORMAT_UNAVAILABLE',
          `La mise en ordre n’est pas disponible pour : ${unavailable.join(', ')}. Les éléments doivent être numérotés explicitement de 1 à n. La sélection est conservée.`,
        );
      }
      // Automatic mode is still local and opt-in. Prefer procedural ordering;
      // try at most two distinct mock formats in parallel so latency is bounded independently
      // of the number of notions. A stale or unavailable source keeps its card.
      // A case-only notion has no flashcard to fall back to. When there are no such notions,
      // use one authored case for variety; a dedicated numbered procedure keeps its ordering.
      const authoredCases=new Map<string,NonNullable<ReturnType<typeof authoredCase>>>();
      if(formatPreference==='adaptive'){
        for(const row of selected)if(row&&!row.card){
          const exercise=authoredCase(row);
          if(!exercise)throw missingMaterial();
          authoredCases.set(row.notion.id,exercise);
        }
        if(!authoredCases.size)for(const row of selected){
          if(!row||row.orderedSteps)continue;
          const exercise=authoredCase(row);
          if(exercise){authoredCases.set(row.notion.id,exercise);break;}
        }
      }
      const eligible=formatPreference==='adaptive'?selected.flatMap(row=>{
        if(!row||authoredCases.has(row.notion.id))return [];
        const format=row&&adaptiveSourcedFormat(stores,row);
        return row&&format?[{row,format}]:[];
      }):[];
      // Prefer cited exercises but reserve a second slot for a different format.
      // Keep notion order in the session, regardless of which generation finishes first.
      const candidates=[...eligible.filter(item=>item.format!=='open_question'),...eligible.filter(item=>item.format==='open_question')]
        .filter((item,index,items)=>items.findIndex(other=>other.format===item.format)===index)
        .slice(0,maxAdaptiveSourcedFormats);
      const adaptiveExercises=await Promise.all(candidates.map(candidate=>(
        candidate.format==='true_false'?generateTrueFalse(candidate.row)
          :candidate.format==='quiz_single_choice'?generateQuiz(candidate.row,availableQuizPicks(candidate.row.notion,candidate.row.section)[0]!)
          :generateOpenQuestion(candidate.row,true)
      ).catch(()=>null)));
      // Explicit flashcard sessions: the model rewrites each saved card as a question and a short answer. When S3 or
      // the model fails, the session still starts with the saved cards, which stay the reference on the back.
      const modelCards=new Map<string,{question:string;answer:string}>();
      if(formatPreference==='flashcard'&&stores.flashcard){
        const transport=stores.flashcard.transport;
        const cards=selected.flatMap(row=>row?.card?[{notionId:row.notion.id,
          notionName:clip(row.card.prompt.replace(/\s+/gu,' ').trim(),250),support:clip(row.card.answer,16_000)}]:[]);
        // S3 takes at most 12 cards per request: batches run in parallel, and a failed batch keeps its saved cards.
        const batches=Array.from({length:Math.ceil(cards.length/flashcardLimits.cards)},(_,index)=>
          cards.slice(index*flashcardLimits.cards,(index+1)*flashcardLimits.cards));
        const deadline=AbortSignal.timeout(20_000);
        for(const result of await Promise.allSettled(batches.map(batch=>transport(batch,deadline))))
          if(result.status==='fulfilled')for(const card of result.value)modelCards.set(card.notionId,{question:card.question,answer:card.answer});
      }
      const material: RevisionMaterial = {
        course: { id: course.id, name: course.name },
        notions: selected.map(row => ({ id: row!.notion.id, name: row!.notion.title || row!.notion.name })),
        exercises: selected.map(row => {
          const authored=authoredCases.get(row!.notion.id);
          if(authored)return authored;
          const adaptiveExercise=adaptiveExercises.find(exercise=>exercise?.notionId===row!.notion.id);
          if(adaptiveExercise)return adaptiveExercise;
          const useOrdering = formatPreference !== 'flashcard' && row!.orderedSteps !== null;
          const modelCard=modelCards.get(row!.notion.id);
          if (!useOrdering) return {
            id: row!.notion.id,
            notionId: row!.notion.id,
            kind: 'flashcard' as const,
            prompt: modelCard?.question ?? row!.card!.prompt,
            answer: modelCard?.answer ?? row!.card!.answer,
            ...(modelCard ? { generation: 'model' as const, savedAnswer: row!.card!.answer } : {}),
          };
          const sourceSteps = row!.orderedSteps!.map(text => ({ id: randomUUID(), text }));
          return {
            id: randomUUID(),
            notionId: row!.notion.id,
            kind: 'ordered_steps' as const,
            prompt: row!.card!.prompt,
            steps: shuffledDifferently(sourceSteps),
            correctOrder: sourceSteps.map(step => step.id),
          };
        }),
      };
      return material;
    },
  };
}

async function json(req: IncomingMessage): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie la commande de révision au format JSON.');
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > maxBodyBytes))
    throw new ApiError(413, 'REVISION_BODY_TOO_LARGE', 'La commande de révision dépasse la taille maximale.');
  const body = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const clean = () => {
      req.off('data', add); req.off('end', finish); req.off('error', abort); req.off('aborted', abort);
    };
    const add = (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        req.pause(); clean();
        reject(new ApiError(413, 'REVISION_BODY_TOO_LARGE', 'La commande de révision dépasse la taille maximale.'));
      } else chunks.push(chunk);
    };
    const finish = () => { clean(); resolve(Buffer.concat(chunks, size)); };
    const abort = () => { clean(); reject(new ApiError(400, 'INVALID_REVISION_COMMAND', 'La commande de révision a été interrompue.')); };
    req.on('data', add); req.on('end', finish); req.on('error', abort); req.on('aborted', abort);
  });
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown; }
  catch { throw new ApiError(400, 'INVALID_REVISION_COMMAND', 'La commande de révision n’est pas un JSON valide.'); }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function expectedRevision(input: unknown) {
  if (!record(input) || Object.keys(input).some(key => key !== 'expectedRevision') ||
    !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1)
    throw new ApiError(400, 'INVALID_REVISION_SESSION', 'Une révision connue de la session est nécessaire.');
  return Number(input.expectedRevision);
}

function reply(res: ServerResponse, status: number, body: unknown) {
  const buffer = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': buffer.length,
    'cache-control': 'no-store',
  });
  res.end(buffer);
}

export async function makeRevisionApi(
  dataDir: string,
  stores: MaterialStores,
) {
  const material = makeRevisionMaterialService(stores);
  const sessions = await makeRevisionSessionStore(dataDir, material);
  const postponements=await makeRevisionPostponements(dataDir);
  const planning = makeRevisionDashboardPlanningService(stores, sessions, undefined, postponements);
  const readPlanning=makeRevisionDashboardPlanningHandler(planning);
  const handlePlanning=async(req:IncomingMessage,res:ServerResponse)=>{
    if(req.method==='GET'){
      let url:URL;
      try{url=new URL(req.url??'','http://knowledge.local');}catch{return false;}
      if(url.pathname==='/api/revision/attention'){
        const allowed=['timeZone','domainId','courseId'];
        const keys=[...url.searchParams.keys()];
        const timeZone=url.searchParams.get('timeZone');
        const domainId=url.searchParams.get('domainId')??undefined;
        const courseId=url.searchParams.get('courseId')??undefined;
        if(!timeZone||keys.some(key=>!allowed.includes(key))||new Set(keys).size!==keys.length||
          (domainId!==undefined&&!revisionPlanId.test(domainId))||(courseId!==undefined&&(!domainId||!revisionPlanId.test(courseId))))
          throw new ApiError(400,'INVALID_ATTENTION_SCOPE','Le fuseau et le périmètre de la bibliothèque ne sont pas valides.');
        reply(res,200,await planning.attention(timeZone,{domainId,courseId}));
        return true;
      }
    }
    if(req.method!=='POST'||req.url!=='/api/revision/postponements')return readPlanning(req,res);
    reply(res,200,{postponement:await planning.postpone(await json(req))});
    return true;
  };
  return { material, sessions, planning, handle: makeRevisionRequestHandler(material, sessions, handlePlanning) };
}

export function makeRevisionRequestHandler(
  material: Pick<ReturnType<typeof makeRevisionMaterialService>, 'catalog'>,
  sessions: RevisionSessionStore,
  planningHandler?: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>,
) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    if (planningHandler && await planningHandler(req, res)) return true;
    let target: string;
    try { target = new URL(req.url ?? '', 'http://knowledge.local').pathname; }
    catch { return false; }
    if (req.method === 'GET' && target === '/api/revision/materials') {
      reply(res, 200, { courses: await material.catalog() });
      return true;
    }
    if (req.method === 'GET' && target === '/api/revision/dashboard') {
      const [openSessions, completedSessions] = await Promise.all([sessions.listOpen(), sessions.listCompleted()]);
      reply(res, 200, { openSessions, completedSessions });
      return true;
    }
    if (req.method === 'POST' && target === '/api/revision/sessions') {
      reply(res, 201, { session: await sessions.prepare(await json(req)) });
      return true;
    }
    const match = /^\/api\/revision\/sessions\/([a-f0-9-]+)(?:\/(start|resume|pause|attempts|history))?$/.exec(target);
    if (!match || !uuidPattern.test(match[1]!)) return false;
    const [, sessionId, action] = match;
    if (!action && req.method === 'GET') {
      reply(res, 200, { session: await sessions.get(sessionId!) });
      return true;
    }
    if (action === 'history') {
      if (req.method !== 'GET') return false;
      reply(res, 200, await sessions.history(sessionId!));
      return true;
    }
    if (req.method !== 'POST') return false;
    const input = await json(req);
    if (action === 'start') reply(res, 200, await sessions.start(sessionId!, expectedRevision(input)));
    else if (action === 'resume') reply(res, 200, await sessions.resume(sessionId!, expectedRevision(input)));
    else if (action === 'pause') reply(res, 200, { session: await sessions.pause(sessionId!, expectedRevision(input)) });
    else if (action === 'attempts') reply(res, 200, await sessions.submit(sessionId!, input));
    else return false;
    return true;
  };
}
