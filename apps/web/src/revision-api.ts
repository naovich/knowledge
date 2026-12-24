import type {VisualCorrectionResult} from '../../../packages/revision-photo/visual-feedback-types.mts';

export type VisualFeedback=VisualCorrectionResult;
export type RevisionFormatPreference='adaptive'|'flashcard'|'ordered_steps'|'quiz_single_choice'|'open_question'|'practical_case'|'true_false';
export type RevisionQuizPick={sourceId:string;blockId:string;sourceName:string};
export type RevisionCatalogNotion={id:string;name:string;sectionId:string;sectionName:string;formats:Array<'flashcard'|'ordered_steps'|'quiz_single_choice'|'open_question'|'practical_case'|'true_false'>;quizPicks?:RevisionQuizPick[];openQuestionPicks?:RevisionQuizPick[];adaptiveSourcedFormat?:'true_false'|'quiz_single_choice'|'open_question'};
export type RevisionCatalogCourse={id:string;name:string;domainId:string;domainName:string;notions:RevisionCatalogNotion[];quizGeneration?:'model';openQuestionGeneration?:'model';trueFalseGeneration?:'model';flashcardGeneration?:'model';adaptiveGeneration?:'model'};
export type RevisionAttempt=
  |{id:string;exerciseId:string;selfAssessment:'remembered'|'hesitated'|'missed';submittedAt:string}
  |{id:string;exerciseId:string;kind:'ordered_steps';orderedStepIds:string[];correct:boolean;submittedAt:string}
  |{id:string;exerciseId:string;kind:'quiz_single_choice';selectedChoiceId:string;correct:boolean;submittedAt:string}
  |{id:string;exerciseId:string;kind:'true_false';answer:{choice:boolean;justification:string};correct:boolean;submittedAt:string}
  |{id:string;exerciseId:string;kind:'open_question'|'practical_case';responseText:string;submittedAt:string};
export type RevisionStatus='preparation'|'active'|'paused'|'completed';
export type RevisionSession={
  id:string;
  course:{id:string;name:string};
  notions:Array<{id:string;name:string}>;
  status:RevisionStatus;
  exerciseCount:number;
  nextExerciseIndex:number;
  attempts:RevisionAttempt[];
  revision:number;
  createdAt:string;
  updatedAt:string;
  completedAt?:string;
  formatPreference?:RevisionFormatPreference;
  /** E14-US06: survival mode, the session ends at the first error. */
  survival?:true;
};
export type FlashcardExercise={id:string;notionId:string;kind:'flashcard';prompt:string;answer:string;generation?:'model';savedAnswer?:string};
export type OrderedStepsExercise={id:string;notionId:string;kind:'ordered_steps';prompt:string;steps:Array<{id:string;text:string}>};
export type QuizSingleChoiceExercise={id:string;notionId:string;kind:'quiz_single_choice';prompt:string;choices:Array<{id:string;text:string}>;generation?:'model'};
export type OpenQuestionExercise={id:string;notionId:string;kind:'open_question';prompt:string;reviewReason:string;generation?:'model';answerStyle?:'short'};
export type TrueFalseExercise={id:string;notionId:string;kind:'true_false';prompt:string;passage:{sourceId:string;blockId:string};generation?:'model'};
export type PracticalCaseExercise={id:string;notionId:string;kind:'practical_case';prompt:string;context:string;instruction:string;criteria:string[];hint?:string};
export type RevisionExercise=PracticalCaseExercise|FlashcardExercise|OrderedStepsExercise|QuizSingleChoiceExercise|OpenQuestionExercise|TrueFalseExercise;
export type ExerciseTurn={session:RevisionSession;exercise:RevisionExercise};
export type RevisionQuizFeedback={
  correct:boolean;
  selectedChoiceId:string|null;
  correctChoiceId:string;
  choiceFeedback:Array<{choiceId:string;text:string;status:'correct_choice'|'distractor';explanation:string}>;
  improvementHint:string;
  references:Array<{sourceId:string;blockIds:string[]}>;
};
export type TrueFalseFeedback={expected:boolean;correct:boolean;explanation:string;primaryQuote:string;reference:{sourceId:string;blockId:string};improvementHint:string;justificationAssessed:false;establishesMastery:false};
export type RevisionSourceReference={domainId:string;courseId:string;sourceId:string;blockId:string;preparedVersion:string};
export type SubmissionResult={session:RevisionSession;attempt:RevisionAttempt;nextExercise?:RevisionExercise;feedback?:{correct:boolean;correctSteps:string[]};quizFeedback?:RevisionQuizFeedback;trueFalseFeedback?:TrueFalseFeedback;openQuestionFeedback?:{support:string;nextAction:string;mode:'mock'|'authored';sourceReference?:RevisionSourceReference};replayed:boolean};
export type RevisionDashboard={openSessions:RevisionSession[];completedSessions:RevisionSession[]};

export class RevisionApiError extends Error{
  constructor(public readonly status:number,public readonly code:string,message:string){super(message);this.name='RevisionApiError';}
}

async function request<T>(path:string,signal:AbortSignal|undefined,method='GET',body?:unknown):Promise<T>{
  let response:Response;
  try{
    response=await fetch(path,{method,signal,credentials:'same-origin',headers:{Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)})});
  }catch(error){
    if(signal?.aborted)throw error;
    throw new RevisionApiError(503,'NETWORK_ERROR','Impossible de joindre le stockage local. Réessaie.');
  }
  const payload:unknown=await response.json().catch(()=>null);
  if(!response.ok){
    const error=payload&&typeof payload==='object'&&!Array.isArray(payload)?(payload as {error?:{code?:unknown;message?:unknown}}).error:undefined;
    throw new RevisionApiError(response.status,typeof error?.code==='string'?error.code:'REQUEST_FAILED',
      typeof error?.message==='string'?error.message:'La révision n’a pas pu être enregistrée. Réessaie.');
  }
  return payload as T;
}

const sessionPath=(id:string)=>'/api/revision/sessions/'+encodeURIComponent(id);
export type AnswerFeedback={verdict:'complete'|'partial'|'incorrect'|'uncertain';correctPoints:string[];errors:string[];missing:string[];nextStep:string};
export function readAnswerFeedbackEnabled(signal:AbortSignal){
  return request<{enabled:boolean}>('/api/revision/answer-feedback',signal).then(response=>response.enabled===true);
}
export function requestAnswerFeedback(sessionId:string,attemptId:string,signal:AbortSignal){
  return request<{mode:'model';feedback:AnswerFeedback;counted?:boolean}>(sessionPath(sessionId)+'/attempts/'+encodeURIComponent(attemptId)+'/answer-feedback',signal,'POST',{});
}
export function readVisualFeedbackEnabled(signal:AbortSignal){
  return request<{enabled:boolean}>('/api/revision/visual-feedback',signal).then(response=>response.enabled===true);
}
export function requestVisualFeedback(sessionId:string,attemptId:string,signal:AbortSignal){
  return request<{mode:'simulated';feedback:VisualFeedback}>(
    sessionPath(sessionId)+'/attempts/'+encodeURIComponent(attemptId)+'/visual-feedback',signal,'POST',{confirmedTranscription:true});
}

export async function loadRevisionHome(signal:AbortSignal){
  const [materials,dashboard]=await Promise.all([
    request<{courses:RevisionCatalogCourse[]}>('/api/revision/materials',signal),
    request<RevisionDashboard>('/api/revision/dashboard',signal),
  ]);
  return {courses:materials.courses,...dashboard};
}
export function prepareRevision(sessionId:string,courseId:string,notionIds:string[],formatPreference:RevisionFormatPreference,signal?:AbortSignal,quizPick?:{sourceId:string;blockId:string},openQuestionPick?:{sourceId:string;blockId:string},openQuestionStyle?:'short',survival?:true){
  return request<{session:RevisionSession}>('/api/revision/sessions',signal,'POST',{sessionId,courseId,notionIds,formatPreference,...(quizPick?{quizPick}:{}),...(openQuestionPick?{openQuestionPick}:{}),...(openQuestionStyle?{openQuestionStyle}:{}),...(survival?{survival}:{})}).then(result=>result.session);
}
export function readRevisionSession(sessionId:string,signal?:AbortSignal){
  return request<{session:RevisionSession}>(sessionPath(sessionId),signal).then(result=>result.session);
}
export function startRevision(session:RevisionSession,signal?:AbortSignal){
  return request<ExerciseTurn>(sessionPath(session.id)+'/start',signal,'POST',{expectedRevision:session.revision});
}
export function resumeRevision(session:RevisionSession,signal?:AbortSignal){
  return request<ExerciseTurn>(sessionPath(session.id)+'/resume',signal,'POST',{expectedRevision:session.revision});
}
export function pauseRevision(session:RevisionSession,signal?:AbortSignal){
  return request<{session:RevisionSession}>(sessionPath(session.id)+'/pause',signal,'POST',{expectedRevision:session.revision}).then(result=>result.session);
}
export function submitRevision(session:RevisionSession,exerciseId:string,submissionId:string,selfAssessment:'remembered'|'hesitated'|'missed',signal?:AbortSignal){
  return request<SubmissionResult>(sessionPath(session.id)+'/attempts',signal,'POST',{
    submissionId,exerciseId,selfAssessment,expectedRevision:session.revision,
  });
}
export function submitOrderedRevision(session:RevisionSession,exerciseId:string,submissionId:string,orderedStepIds:string[],signal?:AbortSignal){
  return request<SubmissionResult>(sessionPath(session.id)+'/attempts',signal,'POST',{
    submissionId,exerciseId,orderedStepIds,expectedRevision:session.revision,
  });
}
export function submitQuizRevision(session:RevisionSession,exerciseId:string,submissionId:string,selectedChoiceId:string,signal?:AbortSignal){
  return request<SubmissionResult>(sessionPath(session.id)+'/attempts',signal,'POST',{
    submissionId,exerciseId,selectedChoiceId,expectedRevision:session.revision,
  });
}

export function submitOpenRevision(session:RevisionSession,exerciseId:string,submissionId:string,responseText:string,signal?:AbortSignal){
  return request<SubmissionResult>(sessionPath(session.id)+'/attempts',signal,'POST',{
    submissionId,exerciseId,responseText,expectedRevision:session.revision,
  });
}
export function submitTrueFalseRevision(session:RevisionSession,exerciseId:string,submissionId:string,choice:boolean,justification:string,signal?:AbortSignal){
  return request<SubmissionResult>(sessionPath(session.id)+'/attempts',signal,'POST',{
    submissionId,exerciseId,trueFalseAnswer:{choice,justification},expectedRevision:session.revision,
  });
}
export type RevisionHistoryEntry={attemptId:string;notionId:string;notionName:string;format:'flashcard'|'ordered_steps'|'quiz_single_choice'|'open_question'|'practical_case'|'true_false';
  submittedAt:string;outcome:'remembered'|'hesitated'|'missed'|'correct'|'incorrect'|'submitted';sourceReference?:RevisionSourceReference;generation?:'model';
  aiVerdict?:'complete'|'partial'|'incorrect'};
export type RevisionSessionHistory={sessionId:string;status:RevisionStatus;entries:RevisionHistoryEntry[]};
export function readRevisionHistory(sessionId:string,signal:AbortSignal){
  return request<RevisionSessionHistory>(sessionPath(sessionId)+'/history',signal);
}

export type VisualTranscription={mode:'native_ocr_draft';text:string;requiresConfirmation:true;limited:boolean};
export async function readVisualTranscriptionEnabled(signal:AbortSignal){
  return (await request<{enabled:boolean}>('/api/revision/visual-transcription',signal))?.enabled===true;
}
export async function readPhotoDraft(scope:{sessionId:string;exerciseId:string;revision:number},photo:Blob,signal:AbortSignal):Promise<VisualTranscription>{
  const response=await fetch(sessionPath(scope.sessionId)+'/visual-transcription',{
    method:'POST',signal,credentials:'same-origin',headers:{
      Accept:'application/json','Content-Type':photo.type,'X-Knowledge-Exercise-Id':scope.exerciseId,
      'X-Knowledge-Session-Revision':String(scope.revision),'X-Knowledge-Photo-Authorization':'local-s1',
    },body:photo,
  });
  const result=await response.json().catch(()=>null);
  if(!response.ok){
    if(response.status===409||response.status===404)throw Error('La question a changé. Aucun texte n’a été ajouté.');
    if(response.status===422)throw Error('Aucun texte exploitable n’a été reconnu. Tu peux recopier ta réponse.');
    throw Error('La reconnaissance locale n’est pas disponible. Tu peux recopier ta réponse.');
  }
  if(result?.mode!=='native_ocr_draft'||result.requiresConfirmation!==true||typeof result.limited!=='boolean'||
    typeof result.text!=='string'||!result.text.trim()||result.text.length>3000)throw Error('Le brouillon reçu est illisible.');
  return result as VisualTranscription;
}
