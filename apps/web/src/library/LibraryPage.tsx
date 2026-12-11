import {Link} from '@tanstack/react-router';
import {FileText,LibraryBig,PencilRuler,Search,X} from 'lucide-react';
import {useEffect,useId,useMemo,useState} from 'react';
import {listTags,tagDescription,type Tag} from '../domains/tag-model';
import {SkyArt} from '../ui/Sky';
import {EmptyState,ErrorState,LoadingState} from '../ui/States';
import {chapterState,coursesOf,loadProgressMap,plural,useLoad,type CourseSummary} from '../ui/data';
import '../pages/pages.css';
import './library.css';
import {coursesWithTag,matchesSearch,type TagContents} from './library-model';
import {DocumentsTab} from './DocumentsTab';

export type LibraryTab='cours'|'documents';
export const readLibrarySearch=(raw:Record<string,unknown>):{tab?:'documents'}=>raw.tab==='documents'?{tab:'documents'}:{};

/** E16-US06: courses as cards, grouped by domain, with their progress; search and tag filter on top. */
export function LibraryPage({tab='cours'}:{tab?:LibraryTab}={}){
  const id=useId();
  const [map,reload]=useLoad(loadProgressMap);
  const [tags,setTags]=useState<Tag[]>([]);
  const [query,setQuery]=useState(''),[tagId,setTagId]=useState('');
  const [tagged,setTagged]=useState<{tagId:string;ids:Set<string>;complete:boolean}|null>(null),[tagError,setTagError]=useState('');
  useEffect(()=>{const abort=new AbortController();listTags(abort.signal).then(setTags,()=>{/* the filter stays hidden */});return ()=>abort.abort();},[]);
  const courses=useMemo(()=>map.state==='ready'?coursesOf(map.value):[],[map]);
  useEffect(()=>{
    if(!tagId){setTagged(null);setTagError('');return;}
    const abort=new AbortController();setTagError('');
    fetch('/api/tags/'+encodeURIComponent(tagId)+'/contents',{signal:abort.signal}).then(async response=>{
      const data=response.ok?await response.json().catch(()=>null) as TagContents|null:null;
      if(!data||data.tag?.id!==tagId||!Array.isArray(data.items))throw Error('unavailable');
      if(!abort.signal.aborted)setTagged({tagId,ids:coursesWithTag(data,courses),complete:data.complete!==false});
    }).catch(()=>{if(!abort.signal.aborted)setTagError('Le filtre par tag est indisponible pour le moment. Réessaie ou retire le filtre.');});
    return ()=>abort.abort();
  },[tagId,courses]);
  const names={domains:Object.fromEntries(map.state==='ready'?map.value.domains.map(domain=>[domain.domainId,domain.name]):[]),courses:Object.fromEntries(courses.map(course=>[course.courseId,course.name]))};
  const head=<div className="row between wrap">
    <h1>Bibliothèque</h1>
    <Link to="/domains" search={{domainId:undefined,courseId:undefined}} className="secondary"><PencilRuler aria-hidden="true"/>Modifier la bibliothèque</Link>
  </div>;
  const tabs=<>{head}
    <nav className="library-tabs" aria-label="Contenu de la bibliothèque">
      <Link to="/bibliotheque" search={{tab:undefined}} activeOptions={{explicitUndefined:true}} className={tab==='cours'?'is-selected':undefined}><LibraryBig aria-hidden="true"/>Cours</Link>
      <Link to="/bibliotheque" search={{tab:'documents'}} activeOptions={{explicitUndefined:true}} className={tab==='documents'?'is-selected':undefined}><FileText aria-hidden="true"/>Documents</Link>
    </nav></>;
  if(tab==='documents')return <div className="page library">{tabs}<DocumentsTab courses={courses}/></div>;
  if(map.state==='loading')return <div className="page library">{tabs}<LoadingState>Chargement de tes cours…</LoadingState></div>;
  if(map.state==='error')return <div className="page library">{tabs}<ErrorState retry={reload}>{map.message}</ErrorState></div>;
  if(!courses.length)return <div className="page library">{tabs}
    <EmptyState illustration="telescope" title="Aucun cours pour l’instant"
      action={<Link to="/creer" className="primary big">Créer mon premier cours</Link>}>
      Dépose un document ou choisis un sujet pour créer ton premier ciel.
    </EmptyState></div>;
  const tagReady=!tagId||tagged?.tagId===tagId;
  const visible=courses.filter(course=>matchesSearch(course,query)&&(!tagId||(tagReady&&!!tagged?.ids.has(course.courseId))));
  const domains=[...new Map(visible.map(course=>[course.domainId,course.domainName])).entries()];
  const filtering=Boolean(query.trim()||tagId);
  return <div className="page library">
    {tabs}
    <div className="library-filters" role="search" aria-label="Rechercher dans la bibliothèque">
      <label className="library-search" htmlFor={id+'q'}><Search aria-hidden="true"/><span className="sr-only">Rechercher un cours, un chapitre ou une notion</span>
        <input id={id+'q'} type="search" placeholder="Rechercher un cours, un chapitre ou une notion" value={query} onChange={event=>setQuery(event.currentTarget.value)}/></label>
      {tags.length>0&&<label className="library-tag" htmlFor={id+'tag'}><span className="sr-only">Filtrer par tag</span>
        <select id={id+'tag'} value={tagId} onChange={event=>setTagId(event.currentTarget.value)}>
          <option value="">Tous les tags</option>
          {tags.map(tag=><option key={tag.id} value={tag.id}>{tagDescription(tag,names)}</option>)}
        </select></label>}
      {filtering&&<button type="button" className="ghost" onClick={()=>{setQuery('');setTagId('');}}><X aria-hidden="true"/>Effacer</button>}
    </div>
    {tagError&&<p className="state state-error" role="alert">{tagError}</p>}
    {tagReady&&tagged&&!tagged.complete&&<p className="muted">Ce tag est posé sur beaucoup d’éléments : seuls les premiers sont pris en compte, certains cours peuvent manquer.</p>}
    {query.trim()&&map.value.truncated&&<p className="muted">Bibliothèque volumineuse : la recherche ne couvre pas toutes les notions, mais tous les cours et chapitres.</p>}
    {!tagError&&!tagReady?<LoadingState>Application du filtre…</LoadingState>:<>
    <p className="sr-only" role="status">{plural(visible.length,'cours','cours')} affiché{visible.length>1?'s':''}</p>
    {!tagError&&!visible.length&&<EmptyState illustration="moon" title="Aucun cours ne correspond">Essaie un autre mot ou retire le filtre.</EmptyState>}
    {domains.map(([domainId,domainName])=><section key={domainId} className="library-domain" aria-labelledby={id+domainId}>
      <h2 id={id+domainId}>{domainName}</h2>
      <ul className="library-grid" aria-label={'Cours de '+domainName}>
        {visible.filter(course=>course.domainId===domainId).map(course=><li key={course.courseId}><CourseCard course={course}/></li>)}
      </ul>
    </section>)}
    </>}
  </div>;
}

function CourseCard({course}:{course:CourseSummary}){
  const {mastered,notions}=course.summary;
  const percent=notions?Math.round(mastered/notions*100):0;
  const done=course.chapters.filter(chapter=>chapterState(chapter)==='done').length;
  const state=notions&&mastered>=notions?'Terminé':course.chapters.some(chapter=>chapterState(chapter)!=='todo')?'En cours':'À commencer';
  return <Link className="course-card card" to="/domains/$domainId/courses/$courseId" params={{domainId:course.domainId,courseId:course.courseId}} search={{}}>
    <span className="sky course-card-sky"><SkyArt seed={course.courseId} stars={Math.max(notions,3)} lit={mastered} width={480} height={200} compact/></span>
    <span className="course-card-body">
      <span className="pill">{state}</span>
      <strong className="course-card-title">{course.name}</strong>
      <span className="muted">{plural(course.chapters.length,'chapitre')}{course.chapters.length?' · '+done+' acquis':''}</span>
      <span className="bar" role="img" aria-label={percent+' % des notions acquises'}><i style={{width:percent+'%'}}/></span>
      <span className="muted">{notions?plural(mastered,'notion acquise','notions acquises')+' sur '+notions:'Aucune notion pour l’instant'}</span>
    </span>
  </Link>;
}
