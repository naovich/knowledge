import {useEffect,useId,useRef,useState,type CSSProperties} from 'react';
import {domainRequest} from './domain-model';
import {themeOf,themes,type GamificationTheme} from './gamification-theme';
import {onPreferencesSaved,readLearningPreferences} from './learning-preferences-model';

type BossQuestion={notionName:string;prompt:string;choices:string[]};
type Boss={bossId:string;chapter:string;passRatio:number;questions:BossQuestion[]};
type Correction={notionName:string;chosen:number|null;answerIndex:number;correct:boolean;explanation:string};
type BossResult={score:number;total:number;passed:boolean;corrections:Correction[];toReview:Array<{notionId:string;name:string}>;reward?:{xp:number;rule:string};rewardNotSaved?:true};

/**
 * Chapter boss (E6-US10): on request, S3's model writes a demanding multiple-choice test over the chapter's notions.
 * The right answers stay on the server, which grades the answers once: 80 % beats the boss. Nothing is saved.
 */
export function ChapterBoss({domainId,courseId,chapter}:{domainId:string;courseId:string;chapter:{id:string;name:string}}){
  return <BossPanel name={chapter.name} path={'/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+
    '/chapters/'+encodeURIComponent(chapter.id)+'/boss'}/>;
}

/**
 * Questions on a book chapter (E11-US05): the same graded test, written from the chapter's own text instead of the
 * library notions. It earns no reward and is never saved; the passages to reread replace the notions to review.
 */
export function BookPartQuestions({sourceId,part}:{sourceId:string;part:{id:string;title:string}}){
  return <BossPanel book name={part.title} path={'/api/sources/'+encodeURIComponent(sourceId)+'/book-parts/'+encodeURIComponent(part.id)+'/questions'}/>;
}

function BossPanel({path,name,book=false}:{path:string;name:string;book?:boolean}){
  const id=useId(),request=useRef<AbortController|null>(null),resultHeading=useRef<HTMLHeadingElement>(null);
  const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [boss,setBoss]=useState<Boss|null>(null),[answers,setAnswers]=useState<Array<number|null>>([]),[result,setResult]=useState<BossResult|null>(null);
  useEffect(()=>{
    const c=new AbortController();
    void domainRequest<{enabled:boolean}>('/api/chapter-boss',c.signal).then(value=>{if(!c.signal.aborted)setEnabled(value.enabled===true);}).catch(()=>{});
    return ()=>{c.abort();request.current?.abort();};
  },[]);
  // E14-US08: the boss takes the name of the chosen gamification theme; unreadable preferences keep the classic one.
  const [theme,setTheme]=useState<GamificationTheme>('classic');
  useEffect(()=>{
    const c=new AbortController();
    void readLearningPreferences(c.signal).then(value=>{if(!c.signal.aborted)setTheme(themeOf(value.theme));}).catch(()=>{});
    const stop=onPreferencesSaved(value=>setTheme(themeOf(value.theme)));
    return ()=>{c.abort();stop();};
  },[]);
  const words=themes[theme];
  useEffect(()=>{if(result)resultHeading.current?.focus();},[result]);
  async function run<T>(work:(signal:AbortSignal)=>Promise<T>,done:(value:T)=>void){
    if(busy)return;
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');
    try{const value=await work(c.signal);if(!c.signal.aborted)done(value);}
    catch(cause){if(!c.signal.aborted)setError(cause instanceof Error?cause.message:book?'Les questions ne sont pas disponibles.':'Le boss n’est pas disponible.');}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  const start=()=>run(signal=>domainRequest<Boss>(path,signal,'POST',{}),value=>{setBoss(value);setAnswers(value.questions.map(()=>null));setResult(null);});
  const submit=()=>boss&&run(signal=>domainRequest<BossResult>('/api/chapter-boss/'+encodeURIComponent(boss.bossId)+'/answers',signal,'POST',{answers}),setResult);
  if(!enabled)return null;
  const blanks=answers.filter(item=>item===null).length;
  return <section className="panel chapter-boss" aria-labelledby={id} aria-busy={busy}>
    {book?<h3 id={id}>Questions sur « {name} »</h3>:<h2 id={id}>{words.boss} · chapitre « {name} »</h2>}
    {!boss&&<>
      {book?<p>Un test à choix multiples sur ce chapitre du livre : il faut 80 % de bonnes réponses pour le réussir.
        Des extraits de chaque partie du chapitre sont envoyés au modèle d’IA configuré sur ce serveur. Rien n’est enregistré et aucune récompense n’est comptée.</p>
      :<p>Un test exigeant sur les notions principales du chapitre, plus difficile que les révisions : il faut 80 % de bonnes réponses pour le vaincre.
        Le contenu enregistré des notions est envoyé au modèle d’IA configuré sur ce serveur. Rien n’est enregistré.</p>}
      <button type="button" className="primary" disabled={busy} onClick={()=>void start()}>{book?'Répondre aux questions':'Affronter le défi'}</button>
    </>}
    {busy&&!boss&&<p role="status">{book?'L’IA prépare les questions du chapitre…':'L’IA prépare le boss du chapitre…'}</p>}
    {error&&<p role="alert">{error}</p>}
    {boss&&!result&&<form onSubmit={event=>{event.preventDefault();void submit();}}>
      {boss.questions.map((question,index)=><fieldset key={index} disabled={busy}>
        <legend>Question {index+1} sur {boss.questions.length}{question.notionName?' · '+question.notionName:''}</legend>
        <p style={{whiteSpace:'pre-wrap'}}>{question.prompt}</p>
        {question.choices.map((choice,choiceIndex)=><label key={choiceIndex} className="boss-choice">
          <input type="radio" name={id+'-q'+index} checked={answers[index]===choiceIndex}
            onChange={()=>setAnswers(current=>current.map((item,at)=>at===index?choiceIndex:item))}/> {choice}
        </label>)}
      </fieldset>)}
      {blanks>0&&<p>{blanks} question{blanks>1?'s':''} sans réponse : elle{blanks>1?'s comptent':' compte'} comme fausse{blanks>1?'s':''}.</p>}
      <div className="revision-actions">
        <button type="submit" className="primary" disabled={busy}>{busy?'Correction…':'Valider mes réponses'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={()=>{setBoss(null);setAnswers([]);}}>Abandonner</button>
      </div>
    </form>}
    {boss&&result&&<div className={!book&&result.passed?'boss-result is-won':'boss-result'}>
      {!book&&result.passed&&<div className="boss-celebration" aria-hidden="true">{Array.from({length:14},(_,i)=><i key={i} style={{'--i':i} as CSSProperties}/>)}</div>}
      {book?<h4 ref={resultHeading} tabIndex={-1}>{result.passed?'Chapitre réussi':'Chapitre à retravailler'} · {result.score} sur {result.total}</h4>
      :<h3 ref={resultHeading} tabIndex={-1}>{result.passed?words.bossWon:words.bossResists} · {result.score} sur {result.total}</h3>}
      {!book&&result.rewardNotSaved&&<p role="alert">Ta victoire n’a pas pu être enregistrée : la récompense n’est pas comptée.</p>}
      {!book&&result.passed&&!result.reward&&!result.rewardNotSaved&&<p>Ce boss était déjà vaincu : la récompense de ce chapitre est déjà comptée.</p>}
      {!book&&result.passed&&result.reward&&<p className="boss-reward"><strong>Récompense :</strong> {result.reward.rule} Retrouve tes boss vaincus et tes badges dans Progrès.</p>}
      <p>{result.passed?'Tu maîtrises l’essentiel de ce chapitre.':'Il faut '+Math.ceil(result.total*boss.passRatio)+' bonnes réponses sur '+result.total+'. '+(book?'Relis les passages ci-dessous puis réessaie avec de nouvelles questions.':'Revois les notions ci-dessous puis retente un nouveau boss.')}</p>
      {result.toReview.length>0&&<><p><strong>{book?'Passages à relire':'Notions à revoir'}</strong></p><ul>{result.toReview.map(item=><li key={item.notionId}>{item.name}</li>)}</ul></>}
      <ol className="boss-corrections">{result.corrections.map((item,index)=>{
        const question=boss.questions[index]!;
        return <li key={index}>
          <p><strong>{item.correct?'Juste':item.chosen===null?'Sans réponse':'Faux'}</strong> · {question.prompt}</p>
          {!item.correct&&item.chosen!==null&&<p>Ta réponse : {question.choices[item.chosen]}</p>}
          <p>Bonne réponse : {question.choices[item.answerIndex]}</p>
          <p>{item.explanation}</p>
        </li>;
      })}</ol>
      <button type="button" className="secondary" disabled={busy} onClick={()=>{setBoss(null);setResult(null);setAnswers([]);}}>{book?'Nouvelles questions':'Affronter un nouveau défi'}</button>
    </div>}
  </section>;
}
