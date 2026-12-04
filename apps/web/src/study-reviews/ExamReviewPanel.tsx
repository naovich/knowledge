import {useEffect,useId,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {listCourses,targetLevels,type Course,type TargetLevel} from '../domains/course-model';
import {listDomains,type Domain} from '../domains/domain-model';
import {buildExamReviewPlan} from './exam-review-model';
import {formatDay,readPlans,type ReviewPlan} from './model';
import './exam-review.css';

type Load<T>={kind:'loading'|'failure'}|{kind:'ready';value:T};
type Query={domainId:string;courseId:string;examDate:string;expectedLevel:TargetLevel};
function choices<T extends Domain|Course>(items:T[]){
  const counts=new Map<string,number>(),name=(item:T)=>item.name.trim().normalize('NFC').toLocaleLowerCase('fr');
  for(const item of items)counts.set(name(item),(counts.get(name(item))??0)+1);
  return items.map(item=><option key={item.id} value={item.id}>
    {item.name}{(counts.get(name(item))??0)>1?' · '+item.id.slice(0,8):''}
  </option>);
}

export function ExamReviewPanel({plans,today,renderPlan,onRefreshPlans}:{
  plans:ReviewPlan[];today:string;renderPlan:(plan:ReviewPlan)=>ReactNode;onRefreshPlans:(plans:ReviewPlan[])=>void;
}){
  const prefix=useId();
  const [domains,setDomains]=useState<Load<Domain[]>>({kind:'loading'});
  const [courses,setCourses]=useState<Load<Course[]>>({kind:'loading'});
  const [domainReload,setDomainReload]=useState(0),[courseReload,setCourseReload]=useState(0);
  const [domainId,setDomain]=useState(''),[courseId,setCourse]=useState(''),[examDate,setExamDate]=useState(''),[level,setLevel]=useState<TargetLevel|''>('');
  const [applied,setApplied]=useState<{query:Query;course:Course}|null>(null);
  const [reading,setReading]=useState(false),[error,setError]=useState('');
  const request=useRef<AbortController|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    setDomains({kind:'loading'});
    void listDomains(controller.signal).then(result=>{
      if(!controller.signal.aborted)setDomains({kind:'ready',value:result});
    }).catch(()=>{if(!controller.signal.aborted)setDomains({kind:'failure'});});
    return ()=>controller.abort();
  },[domainReload]);
  useEffect(()=>{
    if(!domainId)return;
    const controller=new AbortController();
    setCourses({kind:'loading'});
    void listCourses(domainId,controller.signal).then(result=>{
      if(!controller.signal.aborted)setCourses({kind:'ready',value:result});
    }).catch(()=>{if(!controller.signal.aborted)setCourses({kind:'failure'});});
    return ()=>controller.abort();
  },[domainId,courseReload]);
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
  const currentCourse=courses.kind==='ready'?courses.value.find(course=>course.id===courseId&&course.domainId===domainId):undefined;
  const result=applied?buildExamReviewPlan(applied.query,applied.course,plans):null;
  function clear(){setApplied(null);setError('');}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!currentCourse||!level||examDate<today||request.current)return;
    const controller=new AbortController();
    request.current=controller;setReading(true);clear();
    const query={domainId,courseId,examDate,expectedLevel:level};
    try{
      const [latest,{plans:freshPlans}]=await Promise.all([
        listCourses(domainId,controller.signal),
        readPlans(controller.signal),
      ]);
      if(controller.signal.aborted)return;
      if(!Array.isArray(freshPlans))throw new Error('Planning invalide');
      const verified=latest.find(course=>course.id===courseId&&course.domainId===domainId);
      setCourses({kind:'ready',value:latest});
      if(!verified){setCourse('');setError('Ce cours n’est plus disponible dans ce domaine. Choisis un autre cours.');return;}
      onRefreshPlans(freshPlans);
      setApplied({query,course:verified});
    }catch{
      if(!controller.signal.aborted){
        setError('Impossible de vérifier le cours et de recharger les révisions. Réessaie.');
        controller.abort();
      }
    }finally{
      if(request.current===controller){request.current=null;setReading(false);}
    }
  }
  return <section className="exam-review" aria-labelledby={prefix+'heading'}>
    <h2 id={prefix+'heading'}>Réviser avant un examen</h2>
    <p>Consulte les révisions déjà planifiées pour ce cours et prévues au plus tard à la date de l’examen. Le niveau sert à vérifier le périmètre, pas à mesurer ta maîtrise. Cette vue n’ajoute ni de séance ni de nouvelle échéance.</p>
    {domains.kind==='loading'&&<p role="status">Chargement des domaines…</p>}
    {domains.kind==='failure'&&<div role="alert" className="notice notice-error">
      <p>Impossible de charger les domaines.</p><button className="secondary" type="button" onClick={()=>setDomainReload(n=>n+1)}>Recharger les domaines</button></div>}
    {domains.kind==='ready'&&(!domains.value.length?<p>Aucun domaine n’est disponible. Crée un cours dans la bibliothèque pour utiliser cette vue.</p>:
      <form className="revision-card" aria-label="Paramètres de l’examen" onSubmit={submit}>
        <label htmlFor={prefix+'domain'}>Domaine de l’examen</label>
        <select id={prefix+'domain'} value={domainId} required disabled={reading} onChange={event=>{
          setDomain(event.currentTarget.value);setCourse('');setCourses({kind:'loading'});clear();
        }}>
          <option value="">Choisir un domaine</option>{choices(domains.value)}
        </select>
        {domainId&&courses.kind==='loading'&&<p role="status">Chargement des cours…</p>}
        {domainId&&courses.kind==='failure'&&<div role="alert"><p>Impossible de charger les cours de ce domaine.</p>
          <button className="secondary" type="button" onClick={()=>setCourseReload(n=>n+1)}>Recharger les cours</button></div>}
        {domainId&&courses.kind==='ready'&&!courses.value.length&&<p>Aucun cours dans ce domaine.</p>}
        <label htmlFor={prefix+'course'}>Cours de l’examen</label>
        <select id={prefix+'course'} value={courseId} required disabled={reading||courses.kind!=='ready'||!courses.value.length}
          onChange={event=>{setCourse(event.currentTarget.value);clear();}}>
          <option value="">Choisir un cours</option>{courses.kind==='ready'&&choices(courses.value)}
        </select>
        {currentCourse&&<p className="assist-note">Niveau actuel du cours : {targetLevels[currentCourse.level]}.</p>}
        <label htmlFor={prefix+'level'}>Niveau attendu</label>
        <select id={prefix+'level'} value={level} required disabled={reading} onChange={event=>{setLevel(event.currentTarget.value as TargetLevel|'');clear();}}>
          <option value="">Choisir un niveau</option>{Object.entries(targetLevels).map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
        <label htmlFor={prefix+'date'}>Date de l’examen</label>
        <input id={prefix+'date'} type="date" min={today} value={examDate} required disabled={reading}
          onChange={event=>{setExamDate(event.currentTarget.value);clear();}}/>
        {examDate&&examDate<today&&<p className="notice">Choisis une date d’examen à partir d’aujourd’hui.</p>}
        <button className="primary" type="submit" disabled={!currentCourse||!level||!examDate||examDate<today||reading}>
          {reading?'Vérification du cours et des révisions…':'Afficher les révisions avant l’examen'}
        </button>
      </form>)}
    {error&&<p role="alert">{error}</p>}
    {result?.status==='level_mismatch'&&<p role="alert">Le niveau attendu ne correspond pas au niveau actuel du cours ({targetLevels[result.actualLevel]}). Choisis ce niveau ou un autre cours.</p>}
    {result?.status==='invalid_date'&&<p role="alert">La date de l’examen est invalide.</p>}
    {result?.status==='invalid_scope'&&<p role="alert">Le cours ne correspond plus au domaine choisi.</p>}
    {result?.status==='ready'&&<section aria-label="Résultat avant l’examen" className="exam-review">
      {applied&&<p><strong>{applied.course.name}</strong> · jusqu’au <time dateTime={applied.query.examDate}>{formatDay(applied.query.examDate)}</time> inclus.</p>}
      <p className="assist-note">Échéances les plus anciennes d’abord. À date égale : échéance déclarée, objectif personnel, puis entretien.</p>
      {result.plans.length?<ul className="revision-plans" aria-label="Révisions avant l’examen">{result.plans.map(renderPlan)}</ul>:
        <p>Aucune révision disponible pour ce cours avant cette date. Consulte le planning général pour vérifier les échéances suivantes.</p>}
    </section>}
  </section>;
}
