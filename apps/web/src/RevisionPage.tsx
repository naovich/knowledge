import {maxOpenQuestionNotions,maxQuizNotions} from '../../../packages/revision-format-limits.mts';
import {readRevisionHistory,type RevisionSessionHistory} from './revision-api';
import {RevisionQuickPick} from './RevisionQuickPick';
import {RevisionToday,SessionEnd} from './RevisionToday';
import {useFocusMode} from './ui/AppShell';
import type {QuickSession} from './revision-quick';
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Link,useNavigate} from '@tanstack/react-router';

import {Tabs,type TabItem} from './ui/Workshop';
import {CalendarDays,History,SlidersHorizontal,Sun} from 'lucide-react';
import {
  loadRevisionHome,pauseRevision,prepareRevision,readRevisionSession,resumeRevision,startRevision,submitRevision,
  submitOrderedRevision,submitQuizRevision,submitOpenRevision,submitTrueFalseRevision,RevisionApiError,type ExerciseTurn,type RevisionCatalogCourse,type RevisionDashboard,
  type RevisionFormatPreference,type RevisionSession,type SubmissionResult,
} from './revision-api';
import {MyRevisions} from './MyRevisions';
import {RevisionQuizTurn} from './RevisionQuizTurn';
import {sourceOriginal} from './api';
import {RevisionAnswerPhoto} from './RevisionAnswerPhoto';
import {RevisionVisualFeedback} from './RevisionVisualFeedback';
import {RevisionAnswerFeedback} from './RevisionAnswerFeedback';
import {readLearningPreferences,studyLabels,type StudyPreferences} from './domains/learning-preferences-model';
import {passageLabel} from './ui/wording';
import './revision.css';

type Home=RevisionDashboard&{courses:RevisionCatalogCourse[]};
type FocusTarget='landing'|'prompt'|'answer'|'recap';
type RevisionDraft={selected:ReadonlySet<string>;formatPreference:RevisionFormatPreference;survival?:boolean};
type PausedAnswer={exerciseId:string;text:string;choice:boolean|null};
const maxPausedAnswers=10;
type QuizPickSelection={sourceId:string;blockId:string};
type CompletedOpenQuestion={
  courseId:string;notionId:string;name:string;
  source?:NonNullable<SubmissionResult['openQuestionFeedback']>['sourceReference'];
};
const dateFormat=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const message=(error:unknown)=>error instanceof Error?error.message:'La révision n’a pas pu continuer. Réessaie.';
const validCourse=(id:string|undefined,courses:RevisionCatalogCourse[])=>courses.some(course=>course.id===id)?id!:'';

function PracticalCaseHints({hint}:{hint:string}){
  const steps=hint.split(/\r?\n/u).map(step=>step.trim()).filter(Boolean);
  const [visibleCount,setVisibleCount]=useState(1);
  if(!steps.length)return null;
  return <details className="notion-preview">
    <summary>Voir un indice</summary>
    {steps.length===1?<p>{steps[0]}</p>:<>
      <ol aria-label="Indices révélés" aria-live="polite">
        {steps.slice(0,visibleCount).map((step,index)=><li key={index}>{step}</li>)}
      </ol>
      <button type="button" className="secondary" aria-disabled={visibleCount>=steps.length}
        onClick={()=>setVisibleCount(count=>Math.min(count+1,steps.length))}>
        {visibleCount<steps.length?'Indice suivant':'Tous les indices sont affichés'}
      </button>
    </>}
  </details>;
}

/** E14-US06: same rule as the server: a missed card, or a wrong order, choice or true/false answer. */
function survivalPassed(attempt:RevisionSession['attempts'][number]){
  if(!('kind' in attempt))return 'selfAssessment' in attempt&&attempt.selfAssessment==='remembered';
  return (attempt.kind==='ordered_steps'||attempt.kind==='quiz_single_choice'||attempt.kind==='true_false')&&'correct' in attempt&&attempt.correct;
}
function survivalFailed(attempt:RevisionSession['attempts'][number]){
  if(!('kind' in attempt))return 'selfAssessment' in attempt&&attempt.selfAssessment==='missed';
  return (attempt.kind==='ordered_steps'||attempt.kind==='quiz_single_choice'||attempt.kind==='true_false')&&'correct' in attempt&&!attempt.correct;
}

export type RevisionTab='aujourdhui'|'planning'|'sur-mesure'|'historique';
export const revisionTabs:readonly RevisionTab[]=['aujourdhui','planning','sur-mesure','historique'];
const revisionTabItems:readonly TabItem<RevisionTab>[]=[{id:'aujourdhui',label:'Aujourd’hui',icon:Sun},{id:'planning',label:'Planning',icon:CalendarDays},
  {id:'sur-mesure',label:'Sur mesure',icon:SlidersHorizontal},{id:'historique',label:'Historique',icon:History}];

export function RevisionPage({initialCourseId,initialNotionId,initialTab,onTab}:{initialCourseId?:string;initialNotionId?:string;initialTab?:RevisionTab;onTab?:(tab:RevisionTab)=>void}){
  // E16-US15: one tab per need. A course in the address means « réviser ce cours »: the made-to-measure form opens.
  const pickTab=()=>initialTab??(typeof location!=='undefined'&&location.hash==='#plan-examen'?'planning':initialCourseId?'sur-mesure':'aujourdhui');
  const [view,setView]=useState<RevisionTab>(pickTab);
  // The address stays the source of truth: a menu link, « Quitter » or back/forward that changes it changes the pane too.
  useEffect(()=>{setView(pickTab());},[initialTab,initialCourseId]); // eslint-disable-line react-hooks/exhaustive-deps
  const show=(next:RevisionTab)=>{setView(next);onTab?.(next);};
  const [home,setHome]=useState<Home|null>(null),[loading,setLoading]=useState(true),[reload,setReload]=useState(0);
  const [study,setStudy]=useState<StudyPreferences|null>(null);
  const [courseId,setCourseId]=useState(''),[selected,setSelected]=useState<ReadonlySet<string>>(()=>new Set());
  const [formatPreference,setFormatPreference]=useState<RevisionFormatPreference>('adaptive');
  // E6-US03: short-answer questions, written by the model only.
  const [shortAnswers,setShortAnswers]=useState(false);
  const [survival,setSurvival]=useState(false);
  const survivalAllowed=formatPreference!=='open_question'&&formatPreference!=='practical_case';
  const [quizPick,setQuizPick]=useState<QuizPickSelection|null>(null);
  const [recap,setRecap]=useState(false),[turn,setTurn]=useState<ExerciseTurn|null>(null),[revealed,setRevealed]=useState(false);
  const [orderedStepIds,setOrderedStepIds]=useState<string[]>([]),[orderedReview,setOrderedReview]=useState<SubmissionResult|null>(null);
  const [quizReview,setQuizReview]=useState<SubmissionResult|null>(null);
  const [openReview,setOpenReview]=useState<SubmissionResult|null>(null),[openDraft,setOpenDraft]=useState('');
  const [trueFalseChoice,setTrueFalseChoice]=useState<boolean|null>(null);
  const [orderAnnouncement,setOrderAnnouncement]=useState('');
  const [completedRecall,setCompletedRecall]=useState<RevisionSession|null>(null);
  const [completedOpen,setCompletedOpen]=useState<CompletedOpenQuestion|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [ended,setEnded]=useState<RevisionSession|null>(null);
  const navigate=useNavigate();
  const quickCreation=useRef<{key:string;id:string}|null>(null);
  const creationId=useRef(''),submissionId=useRef(''),request=useRef<AbortController|null>(null);
  const pausedAnswers=useRef(new Map<string,PausedAnswer>());
  const verifiedPhoto=useRef<{sessionId:string;exerciseId:string;text:string}|null>(null);
  /** The session of which the AI just corrected an answer: its verdict sets the next dates. */
  const verdictCounted=useRef('');
  const routeKey=JSON.stringify([initialCourseId,initialNotionId]);
  const previousRoute=useRef(routeKey),prefilledRoute=useRef<string|null>(null),focusTarget=useRef<FocusTarget|null>(null),drafts=useRef(new Map<string,RevisionDraft>());
  const landingHeading=useRef<HTMLHeadingElement>(null),promptHeading=useRef<HTMLHeadingElement>(null),answerHeading=useRef<HTMLHeadingElement>(null),recapHeading=useRef<HTMLHeadingElement>(null);
  const moveFocus=useRef<{id:string;direction:-1|1}|null>(null),moveButtons=useRef(new Map<string,HTMLButtonElement>());

  function resetDraft(){if(courseId)drafts.current.delete(courseId);setSelected(new Set());setFormatPreference('adaptive');setShortAnswers(false);setSurvival(false);setQuizPick(null);setRecap(false);creationId.current='';submissionId.current='';}
  function resetForRoute(){
    pausedAnswers.current.clear();
    verifiedPhoto.current=null;
    request.current?.abort();request.current=null;drafts.current.clear();setCompletedRecall(null);setCompletedOpen(null);setEnded(null);setBusy(false);setTurn(null);setRevealed(false);setOrderedReview(null);setQuizReview(null);setOpenReview(null);setOpenDraft('');setTrueFalseChoice(null);setOrderedStepIds([]);setOrderAnnouncement('');resetDraft();setError('');setNotice('');
  }
  useEffect(()=>{
    const changed=previousRoute.current!==routeKey;
    previousRoute.current=routeKey;
    if(changed){prefilledRoute.current=null;resetForRoute();}
    const abort=new AbortController();setLoading(true);setError('');
    void loadRevisionHome(abort.signal).then(result=>{
      if(abort.signal.aborted)return;
      setHome(result);setLoading(false);
      setCourseId(current=>initialCourseId!==undefined
        ?validCourse(initialCourseId,result.courses)
        :changed?result.courses[0]?.id||'':validCourse(current,result.courses)||result.courses[0]?.id||'');
      if(initialCourseId&&initialNotionId&&prefilledRoute.current!==routeKey){
        prefilledRoute.current=routeKey;
        const matchingCourse=result.courses.find(item=>item.id===initialCourseId);
        if(matchingCourse?.notions.some(notion=>notion.id===initialNotionId))
          setSelected(new Set([initialNotionId]));
      }
    }).catch(cause=>{if(!abort.signal.aborted){setError(message(cause));setLoading(false);}});
    return()=>abort.abort();
  },[initialCourseId,initialNotionId,routeKey,reload]);
  useEffect(()=>()=>request.current?.abort(),[]);
  // E16-US08: during a session the menus step aside; only the question and its progress remain.
  const inSession=Boolean(turn);
  useFocusMode(inSession);
  useEffect(()=>{
    const abort=new AbortController();
    void readLearningPreferences(abort.signal).then(prefs=>{if(!abort.signal.aborted)setStudy(prefs.study??null);})
      .catch(()=>{if(!abort.signal.aborted)setStudy(null);});
    return ()=>abort.abort();
  },[initialCourseId,reload]);
  useLayoutEffect(()=>{
    const pendingMove=moveFocus.current;
    if(pendingMove){moveFocus.current=null;moveButtons.current.get(`${pendingMove.id}:${pendingMove.direction}`)?.focus();}
    const target=focusTarget.current;
    if(!target)return;
    const node=(target==='landing'?landingHeading:target==='prompt'?promptHeading:target==='answer'?answerHeading:recapHeading).current;
    if(node){focusTarget.current=null;node.focus();}
  });

  const course=useMemo(()=>home?.courses.find(item=>item.id===courseId),[home,courseId]);
  /** Real model QCM are labelled "QCM"; the simulated pilot keeps "QCM simulé". */
  const quizLabel=course?.quizGeneration==='model'?'QCM':'QCM simulé';
  const selectedNotions=(formatPreference==='practical_case'||formatPreference==='open_question')?[...selected].flatMap(id=>{
    const notion=course?.notions.find(item=>item.id===id);
    return notion?[notion]:[];
  }):course?.notions.filter(notion=>selected.has(notion.id))??[];
  const unavailableForOrdering=formatPreference==='ordered_steps'
    ?selectedNotions.filter(notion=>!notion.formats.includes('ordered_steps')):[];
  const hasQuizOption=Boolean(course?.notions.some(notion=>notion.formats.includes('quiz_single_choice')));
  const eligibleQuizPicks=formatPreference==='quiz_single_choice'&&selectedNotions.length===1?selectedNotions[0]!.quizPicks??[]:[];
  const chosenQuizPick=eligibleQuizPicks.find(pick=>pick.sourceId===quizPick?.sourceId&&pick.blockId===quizPick?.blockId)??null;
  const withoutQuiz=formatPreference==='quiz_single_choice'?selectedNotions.filter(notion=>!notion.formats.includes('quiz_single_choice')):[];
  const unavailableForQuiz=formatPreference==='quiz_single_choice'&&(selectedNotions.length>maxQuizNotions||withoutQuiz.length>0);
  const hasPracticalCase=Boolean(course?.notions.some(notion=>notion.formats.includes('practical_case')));
  const unavailableForCase=formatPreference==='practical_case'&&
    (!selectedNotions.length||selectedNotions.some(notion=>!notion.formats.includes('practical_case')));
  const requiresCase=formatPreference!=='practical_case'&&formatPreference!=='adaptive'&&selectedNotions.some(notion=>!notion.formats.includes('flashcard'));
  const hasOpenOption=Boolean(course?.notions.some(notion=>notion.formats.includes('open_question')));
  const eligibleOpenPicks=formatPreference==='open_question'&&selectedNotions.length===1?selectedNotions[0]!.openQuestionPicks??[]:[];
  const chosenOpenPick=eligibleOpenPicks.find(pick=>pick.sourceId===quizPick?.sourceId&&pick.blockId===quizPick?.blockId)??null;
  const openSelectionEligible=selectedNotions.length>0&&selectedNotions.length<=maxOpenQuestionNotions&&
    selectedNotions.every(notion=>notion.formats.includes('open_question'));
  const unavailableForOpen=formatPreference==='open_question'&&!openSelectionEligible;
  const hasOrderingOption=Boolean(course?.notions.some(notion=>notion.formats.includes('ordered_steps')));
  const [optionsOpen,setOptionsOpen]=useState(false);
  // An option already in use must stay visible.
  const showOptions=optionsOpen||survival||formatPreference==='ordered_steps'||formatPreference==='true_false'||formatPreference==='practical_case';
  const hasTrueFalseOption=Boolean(course?.notions.some(notion=>notion.formats.includes('true_false')));
  const hasAdaptiveSource=Boolean(course?.notions.some(notion=>notion.adaptiveSourcedFormat));
  const unavailableForTrueFalse=formatPreference==='true_false'&&
    (selectedNotions.length!==1||!selectedNotions[0]?.formats.includes('true_false'));
  const blocked=unavailableForOrdering.length>0||unavailableForQuiz||unavailableForOpen||unavailableForTrueFalse||unavailableForCase||requiresCase;
  const recommendedFormat=study?.format;
  const compatibleRecommendation=!!course&&!!recommendedFormat&&
    (recommendedFormat==='adaptive'||recommendedFormat==='flashcard'||
      (recommendedFormat==='ordered_steps'&&selectedNotions.length>0&&selectedNotions.every(notion=>notion.formats.includes('ordered_steps')))||
      (recommendedFormat==='open_question'&&openSelectionEligible)||
      (recommendedFormat==='quiz_single_choice'&&selectedNotions.length>0&&selectedNotions.every(notion=>notion.formats.includes('quiz_single_choice'))));
  const unavailable=Boolean(home&&initialCourseId&&!validCourse(initialCourseId,home.courses)&&!courseId);
  const requestedNotion=course&&course.id===initialCourseId&&initialNotionId?
    course.notions.find(item=>item.id===initialNotionId):undefined;

  function chooseCourse(id:string){
    if(courseId)drafts.current.set(courseId,{selected:new Set(selected),formatPreference,survival});
    const draft=drafts.current.get(id);
    setCourseId(id);setSelected(draft?new Set(draft.selected):new Set());setFormatPreference(draft?.formatPreference??'adaptive');setQuizPick(null);setShortAnswers(false);setSurvival(draft?.survival===true);
    setRecap(false);creationId.current='';submissionId.current='';setError('');
  }
  function usePlanningSelection(selection:{courseId:string;notionIds:string[]}){
    const target=home?.courses.find(item=>item.id===selection.courseId);
    if(!target||!selection.notionIds.length||!selection.notionIds.every(id=>target.notions.some(notion=>notion.id===id))){
      setError('Une notion sélectionnée ne permet plus de préparer une séance. Ta sélection est conservée.');
      return false;
    }
    if(courseId)drafts.current.set(courseId,{selected:new Set(selected),formatPreference,survival});
    setSurvival(false);setShortAnswers(false);
    const nextSelected=new Set(selection.notionIds);
    drafts.current.set(selection.courseId,{selected:nextSelected,formatPreference:'adaptive'});
    setCourseId(selection.courseId);setSelected(nextSelected);setFormatPreference('adaptive');setQuizPick(null);setRecap(true);
    creationId.current='';submissionId.current='';setError('');focusTarget.current='recap';show('sur-mesure');return true;
  }
  function toggle(id:string){setSelected(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;});setQuizPick(null);setRecap(false);creationId.current='';}
  function chooseFormat(value:RevisionFormatPreference){setFormatPreference(value);setQuizPick(null);setRecap(false);creationId.current='';setError('');}
  function keepSession(session:RevisionSession){
    setHome(current=>current&&{...current,openSessions:current.openSessions.map(item=>item.id===session.id?session:item)});
  }
  function refresh(){setReload(value=>value+1);}
  async function run(operation:(signal:AbortSignal)=>Promise<void>){
    if(request.current)return;
    const abort=new AbortController();request.current=abort;setBusy(true);setError('');setNotice('');
    try{await operation(abort.signal);}catch(cause){if(!abort.signal.aborted)setError(message(cause));}
    finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setBusy(false);}}
  }
  function showTurn(next:ExerciseTurn){
    const paused=pausedAnswers.current.get(next.session.id);
    pausedAnswers.current.delete(next.session.id);
    const draft=paused?.exerciseId===next.exercise.id?paused:null;
    verifiedPhoto.current=null;
    setCompletedRecall(null);setCompletedOpen(null);setEnded(null);
    focusTarget.current=next.exercise.kind==='quiz_single_choice'?null:'prompt';setTurn(next);setRevealed(false);setOrderedReview(null);setQuizReview(null);setOpenReview(null);setOpenDraft(draft?.text??'');setTrueFalseChoice(draft?.choice??null);
    setOrderAnnouncement('');
    setOrderedStepIds(next.exercise.kind==='ordered_steps'?next.exercise.steps.map(step=>step.id):[]);
    submissionId.current=crypto.randomUUID();
  }
  function leaveTurn(nextNotice:string){
    verifiedPhoto.current=null;
    focusTarget.current='landing';setTurn(null);setRevealed(false);setOrderedReview(null);setQuizReview(null);setOpenReview(null);setOpenDraft('');setTrueFalseChoice(null);setOrderedStepIds([]);setOrderAnnouncement('');resetDraft();setError('');setNotice(nextNotice);refresh();
  }
  function completeSession(session:RevisionSession,messageText='Session terminée. Elle apparaît maintenant dans l’historique.'){
    if(session.survival){
      // E14-US06: a survival run reports its streak of successes, ended by the first error or by the last exercise.
      const ended=session.attempts.length<session.exerciseCount||session.attempts.length>0&&survivalFailed(session.attempts.at(-1)!);
      // Only graded successes count: a written answer or a hesitation neither ends the run nor adds to it.
      const streak=session.attempts.filter(survivalPassed).length;
      messageText=ended?'Survie terminée : '+streak+' réussite'+(streak>1?'s':'')+' d’affilée avant la première erreur. La séance figure dans l’historique.'
        :'Survie réussie : aucune erreur sur les '+streak+' exercices. La séance figure dans l’historique.';
    }
    // Self-assessed cards and answers checked by the real AI set the next dates.
    const graded=home?.courses.find(item=>item.id===session.course.id);
    const recalled=session.attempts.some(attempt=>'selfAssessment' in attempt||
      attempt.kind==='quiz_single_choice'&&graded?.quizGeneration==='model'||attempt.kind==='true_false'&&graded?.trueFalseGeneration==='model')||verdictCounted.current===session.id;
    setCompletedRecall(recalled?session:null);
    setEnded(session);
    // The next review dates of the notions just recalled are in the planning; otherwise the session joins the history.
    show(recalled?'planning':'historique');
    leaveTurn(messageText);
  }
  async function recoverAfterFailure(sessionId:string,cause:unknown,signal:AbortSignal){
    try{
      const latest=await readRevisionSession(sessionId,signal);
      const status=latest.status==='completed'?'terminée':latest.status==='paused'?'en pause':'ouverte';
      leaveTurn(`La réponse du serveur n’a pas été reçue. L’état le plus récent a été relu : session ${status}. Choisis explicitement une action pour continuer.`);
    }catch(recovery){
      if(recovery instanceof RevisionApiError&&recovery.status===404){
        leaveTurn('Cette session n’existe plus. Le tableau de bord a été rechargé.');
      }else if(!signal.aborted)setError(`${message(cause)} Impossible de relire l’état actuel. Réessaie la lecture ou retourne au tableau de bord.`);
    }
  }
  async function openSession(session:RevisionSession,signal:AbortSignal){
    try{showTurn(session.status==='preparation'?await startRevision(session,signal):await resumeRevision(session,signal));}
    catch(cause){await recoverAfterFailure(session.id,cause,signal);}
  }
  function continueSession(session:RevisionSession){void run(signal=>openSession(session,signal));}
  /** E16-US08: today's due notions, adaptive format, no choice to make. */
  function startQuick(quick:QuickSession){
    setEnded(null);
    void run(async signal=>{
      // Same id on a retry after a lost answer, so the server does not create a second session.
      const key=JSON.stringify([quick.courseId,quick.notionIds]);
      if(quickCreation.current?.key!==key)quickCreation.current={key,id:crypto.randomUUID()};
      const session=await prepareRevision(quickCreation.current.id,quick.courseId,quick.notionIds,'adaptive',signal);
      quickCreation.current=null;
      if(session.status==='completed'){setNotice('Cette séance est déjà terminée et figure dans l’historique.');refresh();return;}
      await openSession(session,signal);
    });
  }
  function begin(){
    if(!course||!selectedNotions.length||blocked)return;
    if(!creationId.current)creationId.current=crypto.randomUUID();
    void run(async signal=>{
      const session=await prepareRevision(
        creationId.current,course.id,selectedNotions.map(notion=>notion.id),formatPreference,signal,
        formatPreference==='quiz_single_choice'&&chosenQuizPick?{sourceId:chosenQuizPick.sourceId,blockId:chosenQuizPick.blockId}:undefined,
        chosenOpenPick?{sourceId:chosenOpenPick.sourceId,blockId:chosenOpenPick.blockId}:undefined,
        formatPreference==='open_question'&&shortAnswers&&course.openQuestionGeneration==='model'?'short':undefined,
        survival&&survivalAllowed?true:undefined,
      );
      if(session.status==='completed'){resetDraft();setNotice('Cette session est déjà terminée et figure dans l’historique.');refresh();return;}
      await openSession(session,signal);
    });
  }
  function assess(value:'remembered'|'hesitated'|'missed'){
    if(!turn||turn.exercise.kind!=='flashcard'||!revealed)return;
    if(!submissionId.current)submissionId.current=crypto.randomUUID();
    void run(async signal=>{
      try{
        const result=await submitRevision(turn.session,turn.exercise.id,submissionId.current,value,signal);
        if(result.session.status==='completed')completeSession(result.session);
        else if(result.nextExercise)showTurn({session:result.session,exercise:result.nextExercise});
      }catch(cause){await recoverAfterFailure(turn.session.id,cause,signal);}
    });
  }
  function moveStep(index:number,direction:-1|1){
    setOrderedStepIds(current=>{
      const target=index+direction;if(target<0||target>=current.length)return current;
      const id=current[index]!;
      const text=turn?.exercise.kind==='ordered_steps'?turn.exercise.steps.find(step=>step.id===id)?.text:'';
      const next=[...current];[next[index],next[target]]=[next[target]!,next[index]!];
      const nextDirection: -1|1=target===0?1:target===next.length-1?-1:direction;
      moveFocus.current={id,direction:nextDirection};
      setOrderAnnouncement(`${text||'Étape'} déplacée en position ${target+1} sur ${next.length}.`);
      return next;
    });
  }
  function submitOrder(){
    if(!turn||turn.exercise.kind!=='ordered_steps'||orderedReview)return;
    if(!submissionId.current)submissionId.current=crypto.randomUUID();
    void run(async signal=>{
      try{setOrderedReview(await submitOrderedRevision(turn.session,turn.exercise.id,submissionId.current,orderedStepIds,signal));focusTarget.current='answer';}
      catch(cause){await recoverAfterFailure(turn.session.id,cause,signal);}
    });
  }
  function continueAfterOrder(){
    if(!orderedReview)return;
    if(orderedReview.session.status==='completed')completeSession(orderedReview.session);
    else if(orderedReview.nextExercise)showTurn({session:orderedReview.session,exercise:orderedReview.nextExercise});
  }
  function submitQuiz(selectedChoiceId:string){
    if(!turn||turn.exercise.kind!=='quiz_single_choice'||quizReview)return;
    if(!submissionId.current)submissionId.current=crypto.randomUUID();
    void run(async signal=>{
      try{
        const result=await submitQuizRevision(turn.session,turn.exercise.id,submissionId.current,selectedChoiceId,signal);
        if(result.quizFeedback)setQuizReview(result);
        else if(result.session.status==='completed')completeSession(result.session);
        else if(result.nextExercise)showTurn({session:result.session,exercise:result.nextExercise});
      }catch(cause){await recoverAfterFailure(turn.session.id,cause,signal);}
    });
  }
  function continueAfterQuiz(){
    if(!quizReview)return;
    if(quizReview.session.status==='completed')completeSession(quizReview.session);
    else if(quizReview.nextExercise)showTurn({session:quizReview.session,exercise:quizReview.nextExercise});
  }
  function submitOpen(){
    if(!turn||(turn.exercise.kind!=='open_question'&&turn.exercise.kind!=='practical_case')||openReview||!openDraft.trim())return;
    if(!submissionId.current)submissionId.current=crypto.randomUUID();
    void run(async signal=>{
      try{
        const result=await submitOpenRevision(turn.session,turn.exercise.id,submissionId.current,openDraft,signal);
        if(!result.openQuestionFeedback)throw new Error('Retour de référence indisponible.');
        setOpenReview(result);focusTarget.current='answer';
      }catch(cause){await recoverAfterFailure(turn.session.id,cause,signal);}
    });
  }
  function submitTrueFalse(){
    if(!turn||turn.exercise.kind!=='true_false'||openReview||trueFalseChoice===null||!openDraft.trim())return;
    if(!submissionId.current)submissionId.current=crypto.randomUUID();
    void run(async signal=>{
      try{
        const result=await submitTrueFalseRevision(turn.session,turn.exercise.id,submissionId.current,trueFalseChoice,openDraft,signal);
        if(!result.trueFalseFeedback)throw new Error('Retour vrai/faux indisponible.');
        setOpenReview(result);focusTarget.current='answer';
      }catch(cause){await recoverAfterFailure(turn.session.id,cause,signal);}
    });
  }
  function finishOpen(){
    if(!openReview)return;
    if(openReview.session.status==='completed'){
      if(turn?.exercise.kind==='open_question'){
        const {session,openQuestionFeedback}=openReview;
        const notion=session.notions.find(item=>item.id===turn.exercise.notionId);
        if(notion){
          const source=openQuestionFeedback?.sourceReference;
          setCompletedOpen({courseId:session.course.id,notionId:notion.id,name:notion.name,
            ...(source?.courseId===session.course.id?{source}:{})});
        }
      }
      completeSession(openReview.session,'Session terminée. La réponse est enregistrée.');
    }else if(openReview.nextExercise)showTurn({session:openReview.session,exercise:openReview.nextExercise});
  }
  function pause(){
    const session=orderedReview?.session??quizReview?.session??openReview?.session??turn?.session;if(!session||session.status!=='active')return;
    const draft=turn&&!openReview&&
      (turn.exercise.kind==='open_question'||turn.exercise.kind==='practical_case'||turn.exercise.kind==='true_false')&&
      (openDraft||trueFalseChoice!==null)
      ?{exerciseId:turn.exercise.id,text:openDraft,choice:trueFalseChoice}:null;
    void run(async signal=>{
      try{
        const paused=await pauseRevision(session,signal);
        if(signal.aborted)return;
        // The list still holds the revision read before the pause: resuming from it right away would be refused.
        keepSession(paused);
        if(draft){
          if(pausedAnswers.current.size>=maxPausedAnswers){
            const oldest=pausedAnswers.current.keys().next().value;
            if(oldest!==undefined)pausedAnswers.current.delete(oldest);
          }
          pausedAnswers.current.set(session.id,draft);
        }
        leaveTurn(draft
          ?'Session mise en pause. Reprends-la depuis cette page pour retrouver ton brouillon.'
          :'Session mise en pause. Tu peux la reprendre depuis les sessions ouvertes.');
      }catch(cause){await recoverAfterFailure(session.id,cause,signal);}
    });
  }
  function retryCurrentState(){if(turn)void run(signal=>recoverAfterFailure(turn.session.id,new Error('Lecture demandée.'),signal));}
  function returnToDashboard(){leaveTurn('Aucune nouvelle action n’a été envoyée. Relis la session ouverte avant de continuer.');}
  /** E16-US08: the menus are hidden during a session; quitting leaves it open in « Sessions ouvertes ». */
  function quitSession(){
    request.current?.abort();request.current=null;setBusy(false);
    leaveTurn('Séance quittée. Elle reste dans les sessions ouvertes pour la reprendre plus tard.');
    // Like the menu used to: back to the revision home, without the course or notion of the link that opened it.
    if(initialCourseId!==undefined||initialNotionId!==undefined)void navigate({to:'/revision',search:{courseId:undefined}});
  }
  function reveal(){focusTarget.current='answer';setRevealed(true);}

  const currentCourse=turn?home?.courses.find(item=>item.id===turn.session.course.id):undefined;
  const currentNotion=turn?currentCourse?.notions.find(item=>item.id===turn.exercise.notionId):undefined;
  const openSource=openReview?.openQuestionFeedback?.sourceReference;
  const currentNotionUrl=currentCourse&&currentNotion?
    '/domains/'+encodeURIComponent(currentCourse.domainId)+'/courses/'+encodeURIComponent(currentCourse.id)+'/sections/'+
    encodeURIComponent(currentNotion.sectionId)+'/notions/'+encodeURIComponent(currentNotion.id):null;
  const liveSession=orderedReview?.session??quizReview?.session??openReview?.session??turn?.session;
  const total=liveSession?.exerciseCount??0,done=liveSession?Math.min(liveSession.attempts.length,total):0;
  if(turn)return <section className="revision-page revision-live" aria-busy={busy}>
    <div className="session-progress" role="progressbar" aria-label="Progression de la séance" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}
      aria-valuetext={done+' sur '+total+' exercices faits'}><i style={{width:(total?done/total*100:0)+'%'}}/></div>
    <div className="revision-header"><div><p className="eyebrow"><span aria-hidden="true"/>Révision en cours</p><h1>{turn.session.course.name}</h1></div>
      <div className="row wrap">
        {(orderedReview?.session.status??quizReview?.session.status??openReview?.session.status??turn.session.status)==='active'&&<button type="button" className="secondary" disabled={busy} onClick={pause}>Mettre en pause</button>}
        <button type="button" className="ghost" onClick={quitSession}>Quitter la séance</button>
      </div></div>
    {error&&<div className="notice notice-error" role="alert"><p>{error}</p><div className="revision-actions">
      <button type="button" className="secondary" disabled={busy} onClick={retryCurrentState}>Relire l’état de la session</button>
      <button type="button" className="secondary" disabled={busy} onClick={returnToDashboard}>Retour au tableau de bord</button>
    </div></div>}
    {turn.exercise.kind==='flashcard'?<article className="panel flashcard" aria-labelledby="flashcard-prompt">
      <p className="revision-progress">Flashcard {turn.session.nextExerciseIndex+1} sur {turn.session.exerciseCount}</p>
      <p className="revision-mode">Format : rappel · Réponse : rappel mental puis auto-évaluation</p>
      <h2 id="flashcard-prompt" ref={promptHeading} tabIndex={-1}>{turn.exercise.prompt}</h2>
      {!revealed?<button type="button" className="primary" disabled={busy} onClick={reveal}>Retourner la carte</button>:<>
        {turn.exercise.generation==='model'?<div className="flashcard-answer"><h3 ref={answerHeading} tabIndex={-1}>Verso — réponse attendue</h3><p>{turn.exercise.answer}</p>
          {turn.exercise.savedAnswer&&<details><summary>Contenu enregistré de la notion</summary><p>{turn.exercise.savedAnswer}</p></details>}</div>
        :<div className="flashcard-answer"><h3 ref={answerHeading} tabIndex={-1}>Verso — contenu enregistré</h3><p>{turn.exercise.answer}</p></div>}
        {currentNotionUrl&&<a href={currentNotionUrl} target="_blank" rel="noopener noreferrer">Ouvrir la notion</a>}
        <div className="revision-actions" aria-label="Auto-évaluation">
          <button type="button" className="secondary" disabled={busy} onClick={()=>assess('missed')}>À revoir</button>
          <button type="button" className="secondary" disabled={busy} onClick={()=>assess('hesitated')}>Avec hésitation</button>
          <button type="button" className="primary" disabled={busy} onClick={()=>assess('remembered')}>Je m’en souvenais</button>
        </div>
      </>}
    </article>:turn.exercise.kind==='ordered_steps'?<article className="panel ordered-exercise" aria-labelledby="ordered-prompt">
      <p className="revision-progress">Mise en ordre {turn.session.nextExerciseIndex+1} sur {turn.session.exerciseCount}</p>
      <p className="revision-mode">Format : étapes ordonnées · Réponse : réorganisation à l’écran</p>
      <p className="visually-hidden" role="status" aria-live="polite">{orderAnnouncement}</p>
      <h2 id="ordered-prompt" ref={promptHeading} tabIndex={-1}>Remets dans l’ordre les étapes de « {turn.exercise.prompt} »</h2>
      {!orderedReview?<>
        <ol className="ordered-list">{orderedStepIds.map((id,index)=>{const step=turn.exercise.kind==='ordered_steps'?turn.exercise.steps.find(item=>item.id===id):undefined;return <li key={id}>
          <span>{step?.text}</span><span className="ordered-controls">
            <button ref={node=>{const key=`${id}:-1`;if(node)moveButtons.current.set(key,node);else moveButtons.current.delete(key);}} type="button" className="secondary" disabled={busy||index===0} aria-label={`Monter « ${step?.text} », position ${index+1}`} onClick={()=>moveStep(index,-1)}>↑</button>
            <button ref={node=>{const key=`${id}:1`;if(node)moveButtons.current.set(key,node);else moveButtons.current.delete(key);}} type="button" className="secondary" disabled={busy||index===orderedStepIds.length-1} aria-label={`Descendre « ${step?.text} », position ${index+1}`} onClick={()=>moveStep(index,1)}>↓</button>
          </span></li>;})}</ol>
        <button type="button" className="primary" disabled={busy} onClick={submitOrder}>Valider l’ordre</button>
      </>:<div className="ordered-feedback">
        <h3 ref={answerHeading} tabIndex={-1}>{orderedReview.feedback?.correct?'Ordre correct':'Ordre à revoir'}</h3>
        {!orderedReview.feedback?.correct&&<><p>Ordre enregistré dans la notion :</p><ol>{orderedReview.feedback?.correctSteps.map((step,index)=><li key={index}>{step}</li>)}</ol></>}
        <button type="button" className="primary" disabled={busy} onClick={continueAfterOrder}>{orderedReview.session.status==='completed'?'Voir le bilan':'Continuer'}</button>
      </div>}
    </article>:turn.exercise.kind==='true_false'?<article className="panel" aria-labelledby="true-false-prompt">
      <p className="revision-progress">{turn.exercise.generation==='model'?'Vrai/faux · Juger une affirmation':'Vrai/faux simulé · Vérifier une citation'}</p>
      <p>Notion : {turn.session.notions.find(notion=>notion.id===turn.exercise.notionId)?.name} · {passageLabel(turn.exercise.passage.blockId)}</p>
      <h2 id="true-false-prompt" ref={promptHeading} tabIndex={-1}>{turn.exercise.prompt}</h2>
      {!openReview?.trueFalseFeedback?<form className="revision-open-response" onSubmit={event=>{event.preventDefault();submitTrueFalse();}}>
        <fieldset><legend>Ta réponse</legend>
          <label><input type="radio" name="true-false-choice" checked={trueFalseChoice===true} disabled={busy} onChange={()=>setTrueFalseChoice(true)}/> Vrai</label>
          <label><input type="radio" name="true-false-choice" checked={trueFalseChoice===false} disabled={busy} onChange={()=>setTrueFalseChoice(false)}/> Faux</label>
        </fieldset>
        <label htmlFor="true-false-justification">Pourquoi ?</label>
        <textarea id="true-false-justification" value={openDraft} maxLength={3000} rows={4} disabled={busy}
          onChange={event=>setOpenDraft(event.currentTarget.value)}/>
        <p>En pause, le brouillon reste disponible jusqu’à ce que tu quittes ou recharges cette page.</p>
        <button type="submit" className="primary" disabled={busy||trueFalseChoice===null||!openDraft.trim()}>Valider le vrai/faux</button>
      </form>:<div className="flashcard-answer">
        <h3 ref={answerHeading} tabIndex={-1}>{openReview.trueFalseFeedback.correct?'Choix correct':'Choix à revoir'}</h3>
        <p>Réponse attendue : {openReview.trueFalseFeedback.expected?'vrai':'faux'}.</p>
        <p>{openReview.trueFalseFeedback.explanation}</p>
        <blockquote>{openReview.trueFalseFeedback.primaryQuote}</blockquote>
        <p><a href={sourceOriginal(openReview.trueFalseFeedback.reference.sourceId)} target="_blank" rel="noopener noreferrer">Ouvrir la source originale</a> · {passageLabel(openReview.trueFalseFeedback.reference.blockId)}</p>
        <p>{openReview.trueFalseFeedback.improvementHint}</p>
        <p>Ta justification est enregistrée, mais pas évaluée.</p>
        <button type="button" className="primary" disabled={busy} onClick={finishOpen}>{openReview.session.status==='completed'?'Voir le bilan':'Continuer'}</button>
      </div>}
    </article>:(turn.exercise.kind==='open_question'||turn.exercise.kind==='practical_case')?<article className="panel" aria-labelledby="open-question-prompt">
      <p className="revision-progress">{turn.exercise.kind==='practical_case'?`Cas pratique ${turn.session.nextExerciseIndex+1} sur ${turn.session.exerciseCount}`:turn.exercise.generation==='model'?`${turn.exercise.answerStyle==='short'?'Réponse courte':'Question ouverte'} ${turn.session.nextExerciseIndex+1} sur ${turn.session.exerciseCount}`:'Question ouverte · aperçu local'}</p>
      <h2 id="open-question-prompt" ref={promptHeading} tabIndex={-1}>{turn.exercise.prompt}</h2>
      {turn.exercise.kind==='practical_case'?<>
        <p>{turn.exercise.context}</p><p><strong>Critères</strong></p><ul>{turn.exercise.criteria.map(criterion=><li key={criterion}>{criterion}</li>)}</ul>
        {!openReview&&turn.exercise.hint&&<PracticalCaseHints key={turn.exercise.id} hint={turn.exercise.hint}/>}
      </>:<p>{turn.exercise.reviewReason}</p>}
      {!openReview?<form className="revision-open-response" onSubmit={event=>{event.preventDefault();submitOpen();}}>
        <label htmlFor="open-question-answer">{turn.exercise.kind==='open_question'&&turn.exercise.answerStyle==='short'?'Ta réponse courte (un mot, une phrase ou une courte liste)':'Ta réponse'}</label>
        {turn.exercise.kind==='open_question'&&turn.exercise.answerStyle==='short'
          ?<input id="open-question-answer" type="text" value={openDraft} maxLength={300} disabled={busy} autoComplete="off"
            onChange={event=>{verifiedPhoto.current=null;setOpenDraft(event.currentTarget.value);}}/>
          :<textarea id="open-question-answer" value={openDraft} maxLength={3000} rows={6} disabled={busy}
            onChange={event=>{verifiedPhoto.current=null;setOpenDraft(event.currentTarget.value);}}/>}
        <button type="submit" className="primary" disabled={busy||!openDraft.trim()}>Enregistrer ma réponse</button>
      </form>:<div className="flashcard-answer">
        <h3 ref={answerHeading} tabIndex={-1}>{turn.exercise.kind==='practical_case'?'Corrigé de référence':'Contenu de référence'}</h3>
        {openSource?<blockquote>{openReview.openQuestionFeedback?.support}</blockquote>:<p>{openReview.openQuestionFeedback?.support}</p>}
        {openSource&&<Link to="/sources/$sourceId" params={{sourceId:openSource.sourceId}}
          search={{domainId:openSource.domainId,courseId:openSource.courseId,block:openSource.blockId,version:openSource.preparedVersion}}>
          Ouvrir le passage source
        </Link>}
        <p>{openReview.openQuestionFeedback?.nextAction}</p>
        {'kind' in openReview.attempt&&(openReview.attempt.kind==='open_question'||openReview.attempt.kind==='practical_case')&&
          <RevisionAnswerFeedback key={openReview.session.id+':'+openReview.attempt.id} onCounted={()=>{verdictCounted.current=openReview.session.id;}} sessionId={openReview.session.id} attemptId={openReview.attempt.id}/>}
        {turn.exercise.kind==='practical_case'&&'kind' in openReview.attempt&&openReview.attempt.kind==='practical_case'&&
          verifiedPhoto.current?.sessionId===openReview.session.id&&verifiedPhoto.current.exerciseId===openReview.attempt.exerciseId&&
          verifiedPhoto.current.text===openReview.attempt.responseText&&
          <RevisionVisualFeedback key={openReview.session.id+':'+openReview.attempt.id} sessionId={openReview.session.id}
            attemptId={openReview.attempt.id} criteria={turn.exercise.criteria}/>}
        {currentNotionUrl&&<a href={currentNotionUrl} target="_blank" rel="noopener noreferrer">Ouvrir la notion</a>}
        <button type="button" className="primary" disabled={busy} onClick={finishOpen}>{openReview.session.status==='completed'?'Voir le bilan':'Continuer'}</button>
      </div>}
      {!openReview&&!(turn.exercise.kind==='open_question'&&turn.exercise.answerStyle==='short')&&<RevisionAnswerPhoto key={turn.session.id+':'+turn.exercise.id+':'+turn.session.revision}
        disabled={busy} scope={{sessionId:turn.session.id,exerciseId:turn.exercise.id,revision:turn.session.revision}}
        answer={openDraft} onUseVerifiedText={text=>{
          verifiedPhoto.current={sessionId:turn.session.id,exerciseId:turn.exercise.id,text};
          setOpenDraft(text);document.getElementById('open-question-answer')?.focus();
        }}/>}
    </article>:<>
      <p className="revision-progress">{turn.exercise.generation==='model'?'QCM':'QCM simulé'} {turn.session.nextExerciseIndex+1} sur {turn.session.exerciseCount}</p>
      <RevisionQuizTurn
        key={turn.exercise.id}
        prompt={{id:turn.exercise.id,notionId:turn.exercise.notionId,stem:turn.exercise.prompt,choices:turn.exercise.choices.map(choice=>({choiceId:choice.id,text:choice.text}))}}
        feedback={quizReview?.quizFeedback}
        busy={busy}
        onSubmit={submitQuiz}
        onContinue={continueAfterQuiz}
      />
    </>}
  </section>;

  return <section className="revision-page" aria-busy={loading||busy}>
    <header className="revision-header"><div><p className="eyebrow"><span aria-hidden="true"/>Mémoire durable</p><h1 ref={landingHeading} tabIndex={-1}>Révision</h1><p>Lance la révision du jour en un clic, ou compose une séance sur mesure.</p></div></header>
    {notice&&<p className="notice" role="status">{notice}</p>}
    {ended&&<SessionEnd key={ended.id} session={ended} onClose={()=>setEnded(null)}
      onReview={selection=>{if(usePlanningSelection(selection))setEnded(null);}}/>}
    {completedOpen&&<section className="panel" aria-labelledby="apres-question-ouverte">
      <h2 id="apres-question-ouverte">Après la question ouverte</h2>
      <p>« {completedOpen.name} » : ta réponse est dans l’historique. Sans correction par l’IA, elle ne fixe pas de prochaine date.</p>
      {completedOpen.source&&<p><Link to="/sources/$sourceId" params={{sourceId:completedOpen.source.sourceId}}
        search={{domainId:completedOpen.source.domainId,courseId:completedOpen.source.courseId,
          block:completedOpen.source.blockId,version:completedOpen.source.preparedVersion}}>Relire le passage source de cette question</Link></p>}
      <button type="button" className="secondary" disabled={busy||loading||!home?.courses.some(item=>
        item.id===completedOpen.courseId&&item.notions.some(notion=>notion.id===completedOpen.notionId))}
        onClick={()=>{
          if(usePlanningSelection({courseId:completedOpen.courseId,notionIds:[completedOpen.notionId]}))
            setCompletedOpen(null);
        }}>Préparer un nouveau rappel de cette notion</button>
    </section>}
    {unavailable&&<p className="notice notice-error" role="alert">Le cours demandé n’est pas disponible pour la révision. Il ne contient peut-être plus de notion utilisable. Choisis un autre cours ci-dessous.</p>}
    {error&&<p className="notice notice-error" role="alert">{error} <button type="button" className="secondary" onClick={refresh}>Recharger</button></p>}
    {loading&&<p className="notice" role="status"><span className="spinner" aria-hidden="true"/>Chargement des révisions…</p>}
    {/* E16-US15: a session left open is the first thing to resume, whatever the tab. */}
    {home&&home.openSessions.length>0&&<SessionList title="Sessions ouvertes" empty="Aucune session ouverte." sessions={home.openSessions} onContinue={continueSession} busy={busy} className="revision-open"/>}
    <Tabs label="Révision" items={revisionTabItems} value={view} onChange={show}>
      <div hidden={view!=='aujourdhui'} className="revision-pane">
        {home&&<RevisionToday courses={home.courses} refreshToken={reload} busy={busy} onStart={startQuick}/>}
      </div>
      <div hidden={view!=='planning'} className="revision-pane">
        <MyRevisions refreshToken={reload} onUseSelection={usePlanningSelection} completedRecall={completedRecall}/>
      </div>
      <div hidden={view!=='sur-mesure'} className="revision-pane">
        {home&&<section className="panel revision-form" aria-labelledby="nouvelle-revision">
          <div><h2 id="nouvelle-revision">Séance sur mesure</h2><p className="revision-muted">Choisis une durée, ou coche toi-même les notions.</p></div>
          {!loading&&initialCourseId&&initialNotionId&&courseId===initialCourseId&&
            (requestedNotion?<p>Depuis la fiche « {requestedNotion.name} ». Vérifie la sélection et choisis le format avant de démarrer.</p>:
              <p role="status">Cette notion n’est pas disponible pour la révision de ce cours. Tu peux choisir une autre notion.</p>)}
          {home.courses.length===0?<p className="revision-muted">Aucune carte utilisable. Complète d’abord le contenu d’une notion dans un cours.</p>:<>
            <label htmlFor="revision-course"><strong>Cours</strong></label>
            <select id="revision-course" value={courseId} disabled={busy} onChange={event=>chooseCourse(event.currentTarget.value)}>
              {unavailable&&<option value="">Choisir un cours disponible</option>}
              {home.courses.map(item=><option key={item.id} value={item.id}>{item.name} — {item.domainName}</option>)}
            </select>
            {course&&<RevisionQuickPick course={course} selected={selected} disabled={busy} onPick={ids=>{setSelected(new Set(ids));setQuizPick(null);setRecap(false);creationId.current='';}}/>}
            {course&&<fieldset className="revision-notions"><legend>Notions disponibles</legend>{course.notions.map(notion=><label key={notion.id}>
              <input type="checkbox" checked={selected.has(notion.id)} disabled={busy} onChange={()=>toggle(notion.id)}/>
              <span><strong>{notion.name}</strong><br/><small>{notion.sectionName}{notion.formats.includes('ordered_steps')?' · mise en ordre disponible':''}{course.quizGeneration!=='model'&&(notion.quizPicks?.length??0)>0?` · ${quizLabel} disponible`:''}</small></span>
            </label>)}</fieldset>}
            <fieldset className="revision-formats"><legend>Comment</legend>
              <label><input type="radio" name="revision-format" value="adaptive" checked={formatPreference==='adaptive'} disabled={busy} onChange={()=>chooseFormat('adaptive')}/><span><strong>Adaptatif</strong><br/><small>{course?.adaptiveGeneration==='model'?'Des questions variées, écrites par l’IA à partir de tes notions : QCM, cartes et questions ouvertes.':<>Mise en ordre pour les procédures numérotées, flashcards pour le rappel{hasPracticalCase?', et cas pratiques rédigés quand ils sont disponibles':''}{hasAdaptiveSource?', et jusqu’à deux questions simulées de formats différents':''}.</>}</small></span></label>
              <label><input type="radio" name="revision-format" value="flashcard" checked={formatPreference==='flashcard'} disabled={busy} onChange={()=>chooseFormat('flashcard')}/><span><strong>Flashcards uniquement</strong><br/><small>Te souvenir, retourner la carte, puis dire si tu savais.</small></span></label>
              {hasQuizOption&&<label><input type="radio" name="revision-format" value="quiz_single_choice" checked={formatPreference==='quiz_single_choice'} disabled={busy} onChange={()=>chooseFormat('quiz_single_choice')}/><span><strong>{quizLabel}</strong><br/><small>Une question à choix par notion, jusqu’à {maxQuizNotions} notions.</small></span></label>}
              {hasOpenOption&&<label><input type="radio" name="revision-format" value="open_question" checked={formatPreference==='open_question'} disabled={busy} onChange={()=>chooseFormat('open_question')}/><span><strong>{course?.openQuestionGeneration==='model'?'Question ouverte':'Question ouverte (aperçu local)'}</strong><br/><small>Une réponse écrite par notion, jusqu’à {maxOpenQuestionNotions} notions.</small></span></label>}
              {hasOpenOption&&formatPreference==='open_question'&&course?.openQuestionGeneration==='model'&&<label>
                <input type="checkbox" checked={shortAnswers} disabled={busy} onChange={event=>{setShortAnswers(event.currentTarget.checked);setRecap(false);creationId.current='';setError('');}}/>
                <span>Réponses courtes : un mot, une phrase ou une courte liste, ciblés sur un point précis de la notion</span></label>}
            </fieldset>
            {(course?.adaptiveGeneration==='model'&&formatPreference==='adaptive'||formatPreference==='flashcard'&&course?.flashcardGeneration==='model'||
              formatPreference==='quiz_single_choice'&&course?.quizGeneration==='model'||formatPreference==='open_question'&&course?.openQuestionGeneration==='model'||
              formatPreference==='true_false'&&course?.trueFalseGeneration==='model')&&
              <p className="revision-muted">Le contenu des notions choisies est envoyé à l’IA pour écrire les questions.</p>}
            <details className="revision-options" open={showOptions} onToggle={event=>setOptionsOpen(event.currentTarget.open)}><summary>Autres formats et options</summary>
              <fieldset className="revision-formats"><legend>Autres formats</legend>
              {hasOrderingOption&&<label><input type="radio" name="revision-format" value="ordered_steps" checked={formatPreference==='ordered_steps'} disabled={busy} onChange={()=>chooseFormat('ordered_steps')}/><span><strong>Mise en ordre uniquement</strong><br/><small>Disponible uniquement pour des étapes numérotées de 1 à n dans la notion.</small></span></label>}
              {hasTrueFalseOption&&<label><input type="radio" name="revision-format" value="true_false" checked={formatPreference==='true_false'} disabled={busy} onChange={()=>chooseFormat('true_false')}/><span><strong>{course?.trueFalseGeneration==='model'?'Vrai/faux':'Vrai/faux simulé'}</strong><br/><small>Juger une affirmation sur une seule notion et justifier ton choix.</small></span></label>}
              {hasPracticalCase&&<label><input type="radio" name="revision-format" value="practical_case" checked={formatPreference==='practical_case'} disabled={busy} onChange={()=>chooseFormat('practical_case')}/><span><strong>Cas pratique</strong><br/><small>Répondre aux cas dans l’ordre de sélection, puis comparer ta démarche au corrigé.</small></span></label>}
              {!hasOrderingOption&&!hasTrueFalseOption&&!hasPracticalCase&&<p className="revision-muted">Aucun autre format pour les notions de ce cours.</p>}
              </fieldset>
              {survivalAllowed&&<label>
                <input type="checkbox" checked={survival} disabled={busy} onChange={event=>{setSurvival(event.currentTarget.checked);setRecap(false);creationId.current='';setError('');}}/>
                <span>Mode survie : la séance s’arrête à la première erreur (carte « À revoir », mauvais ordre, mauvais choix). Les réponses rédigées ne l’arrêtent pas.</span></label>}
            {formatPreference==='quiz_single_choice'&&selectedNotions.length===1&&eligibleQuizPicks.length>1&&<fieldset className="revision-formats"><legend>Passage à utiliser pour le {quizLabel}</legend>
              <label><input type="radio" name="revision-quiz-pick" checked={!quizPick} disabled={busy} onChange={()=>{setQuizPick(null);setRecap(false);creationId.current='';setError('');}}/>
                <span><strong>Choix automatique</strong></span></label>
              {eligibleQuizPicks.map(pick=><label key={`${pick.sourceId}:${pick.blockId}`}>
                <input type="radio" name="revision-quiz-pick" value={`${pick.sourceId}:${pick.blockId}`} checked={chosenQuizPick?.sourceId===pick.sourceId&&chosenQuizPick?.blockId===pick.blockId} disabled={busy} onChange={()=>{setQuizPick({sourceId:pick.sourceId,blockId:pick.blockId});setRecap(false);creationId.current='';setError('');}}/>
                <span><strong>{pick.sourceName}</strong><br/><small>{passageLabel(pick.blockId)}</small></span>
              </label>)}
            </fieldset>}
            {eligibleOpenPicks.length>1&&<fieldset className="revision-formats"><legend>Passage à utiliser pour la question ouverte</legend>
              <label><input type="radio" name="revision-open-pick" checked={!quizPick} disabled={busy} onChange={()=>{setQuizPick(null);setRecap(false);creationId.current='';setError('');}}/>
                <span><strong>Choix automatique</strong></span></label>
              {eligibleOpenPicks.map(pick=><label key={pick.sourceId+':'+pick.blockId}>
                <input type="radio" name="revision-open-pick" value={pick.sourceId+':'+pick.blockId}
                  checked={chosenOpenPick?.sourceId===pick.sourceId&&chosenOpenPick?.blockId===pick.blockId} disabled={busy}
                  onChange={()=>{setQuizPick({sourceId:pick.sourceId,blockId:pick.blockId});setRecap(false);creationId.current='';setError('');}}/>
                <span><strong>{pick.sourceName}</strong><br/><small>{passageLabel(pick.blockId)}</small></span>
              </label>)}
            </fieldset>}
            {study&&<aside aria-label="Repères de séance" className="notice">
              {study.pace&&<p>Durée indicative préférée : {studyLabels.pace[study.pace]}.</p>}
              {study.language&&<p>Langue préférée : {studyLabels.language[study.language]}. Les exercices gardent la langue de leur contenu.</p>}
              {study.detail&&<p>Détail souhaité : {studyLabels.detail[study.detail]}.</p>}
              {study.feedback&&<p>Retour souhaité : {studyLabels.feedback[study.feedback]}. Les corrections disponibles restent propres à chaque format.</p>}
              {recommendedFormat&&<p>Format préféré : {studyLabels.format[recommendedFormat]}.</p>}
              {recommendedFormat&&compatibleRecommendation&&recommendedFormat!==formatPreference&&
                <button type="button" className="secondary" disabled={busy} onClick={()=>chooseFormat(recommendedFormat)}>
                  Utiliser le format préféré pour cette séance
                </button>}
              {recommendedFormat&&!compatibleRecommendation&&<p>Ce format n’est pas disponible pour les notions actuellement sélectionnées.</p>}
            </aside>}
            </details>
            {unavailableForTrueFalse&&selectedNotions.length>0&&<p className="notice notice-error" role="status">Choisis une seule notion rattachée à au moins deux passages pour le vrai/faux.</p>}
            {unavailableForCase&&selectedNotions.length>0&&<p className="notice notice-error" role="status">Chaque notion sélectionnée doit avoir un cas pratique. Retire les autres notions ou choisis Adaptatif.</p>}
            {requiresCase&&<p className="notice notice-error" role="status">Une notion sélectionnée ne propose qu’un cas pratique. Choisis Cas pratique ou Adaptatif, ou modifie la sélection.</p>}
            {unavailableForOpen&&selectedNotions.length>0&&<p className="notice notice-error" role="status">Choisis jusqu’à {maxOpenQuestionNotions} notions éligibles aux questions ouvertes.</p>}
            <p className="notice notice-error" role="status" aria-live="polite">{unavailableForOrdering.length>0?`Mise en ordre indisponible pour : ${unavailableForOrdering.map(notion=>notion.name).join(', ')}. Ta sélection est conservée : choisis Adaptatif, Flashcards uniquement, ou retire ces notions.`:unavailableForQuiz&&selectedNotions.length>0?(withoutQuiz.length?`${quizLabel} indisponible pour : ${withoutQuiz.map(notion=>notion.name).join(', ')}. Retire ces notions ou choisis un autre format.`:`Choisis ${maxQuizNotions} notions au plus pour le ${quizLabel}.`):''}</p>
            {!recap?<button type="button" className="primary" disabled={!selected.size||busy||blocked} onClick={()=>setRecap(true)}>Voir le récapitulatif</button>:<div className="revision-recap">
              <h3 ref={recapHeading} tabIndex={-1}>Récapitulatif</h3><p>{course?.name} · {selectedNotions.length} exercice{selectedNotions.length>1?'s':''} · {formatLabel(formatPreference,quizLabel,course?.trueFalseGeneration==='model'?'Vrai/faux':'Vrai/faux simulé')}{formatPreference==='open_question'&&shortAnswers&&course?.openQuestionGeneration==='model'?' · réponses courtes':''}{survival&&survivalAllowed?' · mode survie':''}</p>
              {formatPreference==='quiz_single_choice'&&chosenQuizPick&&<p>{quizLabel} · source : {chosenQuizPick.sourceName} ({passageLabel(chosenQuizPick.blockId,undefined,false)})</p>}
              {chosenOpenPick&&<p>Passage choisi : {chosenOpenPick.sourceName} · {passageLabel(chosenOpenPick.blockId)}</p>}
              {formatPreference==='open_question'?<ol aria-label="Ordre des questions ouvertes">{selectedNotions.map(notion=><li key={notion.id}>{notion.name}</li>)}</ol>:
                <ul>{selectedNotions.map(notion=><li key={notion.id}>{notion.name}</li>)}</ul>}
              <div className="revision-actions"><button type="button" className="primary" disabled={busy||blocked} onClick={begin}>{busy?'Démarrage…':'Démarrer'}</button>
                <button type="button" className="secondary" disabled={busy} onClick={()=>setRecap(false)}>Modifier</button></div>
            </div>}
          </>}
        </section>}
      </div>
      <div hidden={view!=='historique'} className="revision-pane">
        {home&&<SessionList title="Terminées récemment" empty="Aucune session terminée." sessions={home.completedSessions.slice(0,8)} busy={busy}/>}
      </div>
    </Tabs>
  </section>;
}

const verdictLabels={complete:'Réponse complète selon l’IA',partial:'Réponse partielle selon l’IA',incorrect:'Réponse à revoir selon l’IA'} as const;
const attemptLabels={remembered:'Retenue',hesitated:'Avec hésitation',missed:'À revoir',correct:'Ordre correct',incorrect:'Ordre à revoir',submitted:'Réponse enregistrée'} as const;

function AnswerHistory({session}:{session:RevisionSession}){
  const [open,setOpen]=useState(false),[reload,setReload]=useState(0);
  const [history,setHistory]=useState<RevisionSessionHistory|null>(null),[error,setError]=useState('');
  useEffect(()=>{
    if(!open)return;
    const abort=new AbortController();
    setHistory(null);setError('');
    void readRevisionHistory(session.id,abort.signal).then(result=>{
      if(!abort.signal.aborted)setHistory(result);
    }).catch(()=>{if(!abort.signal.aborted)setError('Impossible de charger les réponses enregistrées.');});
    return ()=>abort.abort();
  },[open,reload,session.id,session.revision]);
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Voir les réponses enregistrées</summary>
    {open&&error&&<p role="alert">{error} <button type="button" className="secondary" onClick={()=>setReload(value=>value+1)}>Réessayer</button></p>}
    {open&&!error&&!history&&<p role="status">Chargement des réponses…</p>}
    {open&&history&&(history.entries.length?<ul>
      {history.entries.map(entry=>{
        const source=entry.format==='open_question'&&entry.sourceReference?.courseId===session.course.id?entry.sourceReference:undefined;
        return <li key={entry.attemptId}><strong>{entry.notionName}</strong> · {entry.format==='flashcard'?'Flashcard':entry.format==='ordered_steps'?'Mise en ordre':entry.format==='open_question'?'Question ouverte':entry.format==='practical_case'?'Cas pratique':entry.format==='true_false'?(entry.generation==='model'?'Vrai/faux':'Vrai/faux simulé'):(entry.generation==='model'?'QCM':'QCM simulé')} · {(entry.format==='quiz_single_choice'||entry.format==='true_false')?(entry.outcome==='correct'?'Réponse correcte':'Réponse à revoir'):entry.aiVerdict?verdictLabels[entry.aiVerdict]:attemptLabels[entry.outcome]} · <time dateTime={entry.submittedAt}>{dateFormat.format(new Date(entry.submittedAt))}</time>{source&&<> · <Link to="/sources/$sourceId" params={{sourceId:source.sourceId}}
          search={{domainId:source.domainId,courseId:source.courseId,block:source.blockId,version:source.preparedVersion}}>
          Relire le passage cité dans cet exercice
        </Link></>}</li>;})}
    </ul>:<p>Aucune réponse enregistrée pour cette session.</p>)}
    {open&&history&&<p>{history.status==='completed'?'Pour revoir des notions, prépare une nouvelle session.':'Tu peux reprendre cette session sans refaire les réponses déjà enregistrées.'}</p>}
  </details>;
}

function SessionList({title,empty,sessions,onContinue,busy,className=''}:{title:string;empty:string;sessions:RevisionSession[];onContinue?:(session:RevisionSession)=>void;busy:boolean;className?:string}){
  return <section className={'panel revision-stack '+className}><h2>{title}</h2>{sessions.length===0?<p className="revision-muted">{empty}</p>:<ul className="revision-list">
    {sessions.map(session=>{const action=session.status==='preparation'?'Démarrer':'Reprendre';const created=dateFormat.format(new Date(session.createdAt));return <li className="revision-session" key={session.id}><h3>{session.course.name}</h3>
      <p>{session.notions.map(notion=>notion.name).join(' · ')}</p>
      <p>{formatLabel(session.formatPreference??'flashcard','QCM','Vrai/faux')}{session.survival?' · mode survie':''} · {session.status==='completed'?'Terminée '+dateFormat.format(new Date(session.completedAt!)):`${session.nextExerciseIndex} sur ${session.exerciseCount} exercice(s) enregistré(s)`}</p>
      {session.status==='completed'&&<details><summary>Voir le bilan</summary>
        <p>Exercices enregistrés : {session.attempts.length}{session.survival&&session.attempts.length<session.exerciseCount?' (arrêtée à la première erreur, mode survie)':''}</p>
        {session.attempts.some(attempt=>!('kind' in attempt))&&<><p>Flashcards retenues : {session.attempts.filter(attempt=>!('kind' in attempt)&&attempt.selfAssessment==='remembered').length}</p>
          <p>Flashcards avec hésitation : {session.attempts.filter(attempt=>!('kind' in attempt)&&attempt.selfAssessment==='hesitated').length}</p>
          <p>Flashcards à revoir : {session.attempts.filter(attempt=>!('kind' in attempt)&&attempt.selfAssessment==='missed').length}</p></>}
        {session.attempts.some(attempt=>'kind' in attempt&&attempt.kind==='ordered_steps')&&<><p>Mises en ordre correctes : {session.attempts.filter(attempt=>'kind' in attempt&&attempt.kind==='ordered_steps'&&attempt.correct).length}</p>
          <p>Mises en ordre à revoir : {session.attempts.filter(attempt=>'kind' in attempt&&attempt.kind==='ordered_steps'&&!attempt.correct).length}</p></>}
        {session.attempts.some(attempt=>'kind' in attempt&&attempt.kind==='quiz_single_choice')&&<><p>QCM corrects : {session.attempts.filter(attempt=>'kind' in attempt&&attempt.kind==='quiz_single_choice'&&attempt.correct).length}</p>
          <p>QCM à revoir : {session.attempts.filter(attempt=>'kind' in attempt&&attempt.kind==='quiz_single_choice'&&!attempt.correct).length}</p></>}
      </details>}
      {session.attempts.length>0&&<AnswerHistory session={session}/>}
      {onContinue&&<button type="button" className="secondary" aria-label={`${action} la session « ${session.course.name} », créée ${created}, référence ${session.id.slice(0,8)}`} disabled={busy} onClick={()=>onContinue(session)}>{action}</button>}
    </li>;})}
  </ul>}</section>;
}

function formatLabel(value:RevisionFormatPreference,quizLabel='QCM simulé',trueFalseLabel='Vrai/faux simulé'){
  return value==='adaptive'?'Adaptatif':value==='flashcard'?'Flashcards uniquement':value==='ordered_steps'?'Mise en ordre uniquement':value==='open_question'?'Question ouverte':value==='practical_case'?'Cas pratique':value==='true_false'?trueFalseLabel:quizLabel;
}
