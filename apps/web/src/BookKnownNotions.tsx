import {Link} from '@tanstack/react-router';
import {useEffect,useId,useRef,useState} from 'react';
import {domainRequest} from './domains/domain-model';
import {partConceptsEvent} from './semantic/SemanticPanels';

type Category='mastered'|'fragile'|'learning'|'not-started'|'absent';
type Match={domainId:string;courseId:string;sectionId:string;notionId:string;title:string;state:string;score:number|null;courseName:string};
type Known={status:'concepts_required';canGenerate:boolean;reason?:string}|{status:'ready';notions:Array<{title:string;description?:string;category:Category;matches:Match[];matchCount:number}>;
  rules:Record<string,string>};
const missing:Record<string,string>={
  disabled:'L’analyse des notions n’est pas activée : les notions du chapitre ne peuvent pas être détectées.',
  part_empty:'Ce chapitre ne contient pas de texte à analyser.',
  too_large:'Ce chapitre est trop long pour être analysé en une fois.',
  not_prepared:'Le livre n’est pas encore préparé.',
};

// E11-US13 first (what to work on), then E11-US12 (what is already known).
const groups:Array<{category:Category;title:string;one:string;many:string;rule:string}>=[
  {category:'absent',title:'Inconnues',one:'inconnue',many:'inconnues',rule:'absent'},
  {category:'fragile',title:'Fragiles',one:'fragile',many:'fragiles',rule:'fragile'},
  {category:'not-started',title:'Jamais travaillées',one:'jamais travaillée',many:'jamais travaillées',rule:'notStarted'},
  {category:'learning',title:'En cours d’apprentissage',one:'en cours d’apprentissage',many:'en cours d’apprentissage',rule:'learning'},
  {category:'mastered',title:'Déjà maîtrisées',one:'déjà maîtrisée',many:'déjà maîtrisées',rule:'mastered'},
];

/**
 * E11-US12 and E11-US13: the chapter's detected notions sorted by what the learner already knows, from the mastery
 * recorded in Knowledge. Nothing is sent to a model and nothing is stored.
 */
export function BookKnownNotions({sourceId,part}:{sourceId:string;part:{id:string;title:string}}){
  const heading=useId(),request=useRef<AbortController|null>(null);
  const [known,setKnown]=useState<Known|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>()=>request.current?.abort(),[]);
  // A new detection of this chapter's notions makes the comparison outdated.
  useEffect(()=>{
    const drop=(event:Event)=>{
      const detail=(event as CustomEvent<{sourceId:string;partId:string}>).detail;
      if(detail?.sourceId===sourceId&&detail.partId===part.id){request.current?.abort();setKnown(null);}
    };
    window.addEventListener(partConceptsEvent,drop);
    return ()=>window.removeEventListener(partConceptsEvent,drop);
  },[sourceId,part.id]);
  async function compare(){
    request.current?.abort();
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');
    try{
      const value=await domainRequest<Known>('/api/sources/'+encodeURIComponent(sourceId)+'/book-parts/'+encodeURIComponent(part.id)+'/known-notions',c.signal);
      if(!c.signal.aborted)setKnown(value);
    }catch(cause){if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'La comparaison n’est pas disponible.');}
    finally{if(request.current===c){request.current=null;setBusy(false);}}
  }
  return <section className="panel book-known" aria-labelledby={heading} aria-busy={busy}>
    <h3 id={heading}>Ce que je sais déjà de « {part.title} »</h3>
    <p className="assist-note">Compare les notions détectées dans ce chapitre avec ta bibliothèque et ta maîtrise enregistrée. Rien n’est envoyé à l’IA.</p>
    <button type="button" className="secondary" disabled={busy} onClick={()=>void compare()}>{busy?'Comparaison…':known?'Comparer de nouveau':'Comparer avec ce que je sais'}</button>
    {error&&<p role="alert">{error}</p>}
    {known?.status==='concepts_required'&&<p role="status">{known.canGenerate||!known.reason?'Détecte d’abord les notions du chapitre, juste au-dessus.':missing[known.reason]??'Les notions du chapitre ne peuvent pas être détectées.'}</p>}
    {known?.status==='ready'&&<div>
      {!known.notions.length?<p role="status">Aucune notion détectée dans ce chapitre.</p>:<>
        <p role="status">{known.notions.length} notion{known.notions.length>1?'s':''} comparée{known.notions.length>1?'s':''} : {
          groups.map(group=>[group,known.notions.filter(notion=>notion.category===group.category).length] as const).filter(([,count])=>count)
            .map(([group,count])=>count+' '+(count>1?group.many:group.one)).join(', ')}.</p>
        <p className="assist-note">{known.rules.match}</p>
        {groups.map(group=>{
          const rows=known.notions.filter(notion=>notion.category===group.category);
          return rows.length?<div key={group.category} className={'book-known-group book-known-'+group.category}>
            <h4>{group.title} ({rows.length})</h4>
            <p className="assist-note">{known.rules[group.rule]}</p>
            <ul>{rows.map((notion,index)=><li key={index}>
              <strong>{notion.title}</strong>{notion.description?' : '+notion.description:''}
              {notion.matchCount>notion.matches.length&&<span>{' · '+notion.matchCount+' notions de ta bibliothèque portent cet intitulé, les 5 premières sont listées.'}</span>}
              {notion.matches.length>0&&<ul>{notion.matches.map(match=><li key={match.notionId}>
                <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
                  params={{domainId:match.domainId,courseId:match.courseId,sectionId:match.sectionId,notionId:match.notionId}} search={{from:undefined}}>{match.title}</Link>
                {' · '+match.courseName}{match.score!==null?' · '+match.score+' %':''}
              </li>)}</ul>}
            </li>)}</ul>
          </div>:null;
        })}
      </>}
    </div>}
  </section>;
}
