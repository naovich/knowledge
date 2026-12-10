import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {Link} from '@tanstack/react-router';
import {listCourses} from './course-model';
import {useDeletions} from './DeleteElement';
import {type Domain} from './domain-model';
import {listNotions} from './notion-model';
import {listStructure,orderedChildren,type StructureNode} from './structure-model';
import './library-tree.css';

const kinds={domain:'Domaine',course:'Cours',module:'Module',chapter:'Chapitre',section:'Section'};
type Step={kind:keyof typeof kinds;id:string;name:string};
type Center=(path:Step[])=>void;
function CenterButton({path,center}:{path:Step[];center:Center}){
  const step=path.at(-1)!;
  return <button type="button" className="text-button" onClick={()=>center(path)}>Centrer sur {kinds[step.kind].toLowerCase()} : {step.name}</button>;
}

function Branch({label,link,children}:{label:string;link?:ReactNode;children:()=>ReactNode}){
  const [open,setOpen]=useState(false);
  return <li><details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{label}</summary>
    {open&&<div>{link&&<p className="library-tree-open">{link}</p>}{children()}</div>}
  </details></li>;
}

// Expanded branches own their request. Collapsing or navigating away aborts it.
function Items<T>({id,load,empty,render}:{id:string;load:(signal:AbortSignal)=>Promise<T[]>;empty:string;render:(items:T[])=>ReactNode}){
  const [state,setState]=useState<{items?:T[];error?:string}>({}),[attempt,setAttempt]=useState(0),deletions=useDeletions();
  useEffect(()=>{
    const c=new AbortController();setState({});
    load(c.signal).then(items=>{if(!c.signal.aborted)setState({items});}).catch(error=>{
      if(!c.signal.aborted)setState({error:error instanceof Error?error.message:'Impossible de charger cette branche.'});
    });
    return ()=>c.abort();
    // id identifies the request; renders do not trigger duplicate fetches.
  },[id,attempt,deletions]);
  return state.error?<div role="alert"><p>{state.error}</p><button type="button" onClick={()=>setAttempt(n=>n+1)}>Réessayer</button></div>
    :!state.items?<p role="status">Chargement de la branche…</p>
    :!state.items.length?<p>{empty}</p>:<ul>{render(state.items)}</ul>;
}

function NotionLeaves({domainId,courseId,sectionId}:{domainId:string;courseId:string;sectionId:string}){
  const scope={domainId,courseId,sectionId};
  return <Items id={sectionId} load={signal=>listNotions(scope,signal)} empty="Aucune notion dans cette section." render={notions=>notions.map(n=><li key={n.id}>
    <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId" params={{...scope,notionId:n.id}}>Notion : {n.name}</Link>
  </li>)}/>;
}
function StructureBranch({node,domainId,courseId,nodes,path,center}:{node:StructureNode;domainId:string;courseId:string;nodes:StructureNode[];path:Step[];center:Center}){
  const {id,kind,name}=node,branch=[...path,{id,kind,name}];
  const children=orderedChildren(nodes,id);
  return <Branch label={kinds[kind]+' : '+name} link={<>
    <Link to="/domains" search={{domainId,courseId,nodeId:id}}>Ouvrir {name}</Link>{' '}
    <CenterButton path={branch} center={center}/>
  </>}>
    {()=>kind==='section'
      ?<NotionLeaves domainId={domainId} courseId={courseId} sectionId={id}/>
      :children.length?<ul>{children.map(child=><StructureBranch key={child.id} node={child} domainId={domainId} courseId={courseId} nodes={nodes} path={branch} center={center}/>)}</ul>
      :<p>Aucun élément dans cette branche.</p>}
  </Branch>;
}
function CourseTree({domainId,courseId,path,center}:{domainId:string;courseId:string;path:Step[];center:Center}){
  const [state,setState]=useState<{nodes?:StructureNode[];error?:string}>({}),[retry,setRetry]=useState(0),deletions=useDeletions();
  useEffect(()=>{
    const c=new AbortController();setState({});
    listStructure(domainId,courseId,c.signal).then(nodes=>{if(!c.signal.aborted)setState({nodes});})
      .catch(error=>{if(!c.signal.aborted)setState({error:error instanceof Error?error.message:'Impossible de charger le cours.'});});
    return ()=>c.abort();
  },[domainId,courseId,retry,deletions]);
  if(state.error)return <div role="alert"><p>{state.error}</p><button type="button" onClick={()=>setRetry(n=>n+1)}>Réessayer</button></div>;
  if(!state.nodes)return <p role="status">Chargement du plan…</p>;
  const nodes=state.nodes, root=path.at(-1)!;
  if(root.kind!=='course'&&!nodes.some(node=>node.id===root.id&&node.kind===root.kind))
    return <p role="status">Cette branche n’existe plus dans ce cours.</p>;
  if(root.kind==='section')return <NotionLeaves domainId={domainId} courseId={courseId} sectionId={root.id}/>;
  const children=orderedChildren(nodes,root.id);
  return children.length?<ul>{children.map(node=><StructureBranch key={node.id} node={node} nodes={nodes} domainId={domainId} courseId={courseId}
    path={path} center={center}/>)}</ul>:<p>{root.kind==='course'?'Aucun module dans ce cours.':'Aucun élément dans cette branche.'}</p>;
}
function DomainTree({domain,path,center}:{domain:Domain;path:Step[];center:Center}){
  return <Items id={domain.id} load={signal=>listCourses(domain.id,signal)} empty="Aucun cours dans ce domaine." render={courses=>courses.map(course=>{
    const branch:Step[]=[...path,{kind:'course',id:course.id,name:course.name}];
    return <Branch key={course.id} label={'Cours : '+course.name} link={<>
      <Link to="/domains" search={{domainId:domain.id,courseId:course.id}}>Ouvrir {course.name}</Link>{' '}
      <CenterButton path={branch} center={center}/>
    </>}>
      {()=> <CourseTree domainId={domain.id} courseId={course.id} path={branch} center={center}/>}
    </Branch>;
  })}/>;
}
export function LibraryTree({domains,courseRoot}:{domains:Domain[];courseRoot?:{domain:Domain;course:{id:string;name:string}}}){
  const [open,setOpen]=useState(!!courseRoot),[path,setPath]=useState<Step[]>(()=>courseRoot?[
    {kind:'domain',id:courseRoot.domain.id,name:courseRoot.domain.name},
    {kind:'course',id:courseRoot.course.id,name:courseRoot.course.name},
  ]:[]);
  const title=useId(),heading=useRef<HTMLHeadingElement>(null),focus=useRef(false);
  const scope=path.at(-1),selectedDomain=domains.find(domain=>domain.id===path[0]?.id),selectedCourse=path[1];
  function center(value:Step[]){if(courseRoot&&value.length<2)return;focus.current=true;setPath(value);}
  useEffect(()=>{if(focus.current){focus.current=false;heading.current?.focus();}},[path]);
  return <details className="domains-card library-tree" open={courseRoot?open:undefined} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{courseRoot?'Arbre du cours':'Arbre de la bibliothèque'}</summary>
    {open&&<section aria-labelledby={title}>
      <h2 id={title} tabIndex={-1} ref={heading}>{scope?'Arbre centré : '+scope.name:'Structure de la bibliothèque'}</h2>
      {scope?<><nav aria-label="Chemin dans la bibliothèque" className="library-tree-crumbs">
        {!courseRoot&&<button type="button" onClick={()=>center([])}>Bibliothèque</button>}
        {path.map((step,i)=>i===path.length-1?<span key={step.id} aria-current="location">{kinds[step.kind]} : {step.name}</span>:
          courseRoot&&i===0?<span key={step.id}>{kinds[step.kind]} : {step.name}</span>:
          <button type="button" key={step.id} onClick={()=>center(path.slice(0,i+1))}>{kinds[step.kind]} : {step.name}</button>)}
      </nav>
      {(!courseRoot||path.length>2)&&<button type="button" className="secondary" onClick={()=>center(path.slice(0,-1))}>Revenir au niveau parent</button>}
      {!selectedDomain?<p role="status">Ce domaine n’existe plus.</p>:
        scope.kind==='domain'?<DomainTree key={scope.id} domain={selectedDomain} path={path} center={center}/>:
        selectedCourse?<CourseTree key={scope.id} domainId={selectedDomain.id} courseId={selectedCourse.id} path={path} center={center}/>:null}
      </>:<>
      <p>Déplie un domaine ou un cours pour parcourir ses notions. La navigation ne dépend pas d’un score de maîtrise.</p>
      {!domains.length?<p>Aucun domaine dans la bibliothèque.</p>:<ul>
        {domains.map(domain=>{
          const branch:Step[]=[{kind:'domain',id:domain.id,name:domain.name}];
          return <Branch key={domain.id} label={'Domaine : '+domain.name}
            link={<><Link to="/domains" search={{domainId:domain.id}}>Ouvrir {domain.name}</Link>{' '}<CenterButton path={branch} center={center}/></>}>
            {()=> <DomainTree domain={domain} path={branch} center={center}/>}
          </Branch>;
        })}
      </ul>}
      </>}
    </section>}
  </details>;
}
