import {useEffect,useId,useState,type ReactNode} from 'react';
import {Link} from '@tanstack/react-router';
import {listCourses} from './course-model';
import {type Domain} from './domain-model';
import {listNotions} from './notion-model';
import {listStructure,orderedChildren,type StructureNode} from './structure-model';
import './library-tree.css';

const kinds={module:'Module',chapter:'Chapitre',section:'Section'};

function Branch({label,link,children}:{label:string;link?:ReactNode;children:()=>ReactNode}){
  const [open,setOpen]=useState(false);
  return <li><details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{label}</summary>
    {open&&<div>{link&&<p className="library-tree-open">{link}</p>}{children()}</div>}
  </details></li>;
}

// Expanded branches own their request. Collapsing or navigating away aborts it.
function Items<T>({id,load,empty,render}:{id:string;load:(signal:AbortSignal)=>Promise<T[]>;empty:string;render:(items:T[])=>ReactNode}){
  const [state,setState]=useState<{items?:T[];error?:string}>({}),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const c=new AbortController();setState({});
    load(c.signal).then(items=>{if(!c.signal.aborted)setState({items});}).catch(error=>{
      if(!c.signal.aborted)setState({error:error instanceof Error?error.message:'Impossible de charger cette branche.'});
    });
    return ()=>c.abort();
    // id identifies the request; renders do not trigger duplicate fetches.
  },[id,attempt]);
  return state.error?<div role="alert"><p>{state.error}</p><button type="button" onClick={()=>setAttempt(n=>n+1)}>Réessayer</button></div>
    :!state.items?<p role="status">Chargement de la branche…</p>
    :!state.items.length?<p>{empty}</p>:<ul>{render(state.items)}</ul>;
}

function StructureBranch({node,domainId,courseId,nodes}:{node:StructureNode;domainId:string;courseId:string;nodes:StructureNode[]}){
  const {id,kind,name}=node;
  const children=orderedChildren(nodes,id);
  const scope={domainId,courseId,sectionId:id};
  return <Branch label={kinds[kind]+' : '+name} link={<Link to="/domains" search={{domainId,courseId,nodeId:id}}>Ouvrir {name}</Link>}>
    {()=>kind==='section'
      ?<Items id={id} load={signal=>listNotions(scope,signal)} empty="Aucune notion dans cette section." render={notions=>notions.map(n=><li key={n.id}>
        <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId" params={{...scope,notionId:n.id}}>Notion : {n.name}</Link>
      </li>)}/>
      :children.length?<ul>{children.map(child=><StructureBranch key={child.id} node={child} domainId={domainId} courseId={courseId} nodes={nodes}/>)}</ul>
      :<p>Aucun élément dans cette branche.</p>}
  </Branch>;
}
function CourseTree({domainId,courseId}:{domainId:string;courseId:string}){
  const [state,setState]=useState<{nodes?:StructureNode[];error?:string}>({}),[retry,setRetry]=useState(0);
  useEffect(()=>{
    const c=new AbortController();setState({});
    listStructure(domainId,courseId,c.signal).then(nodes=>{if(!c.signal.aborted)setState({nodes});})
      .catch(error=>{if(!c.signal.aborted)setState({error:error instanceof Error?error.message:'Impossible de charger le cours.'});});
    return ()=>c.abort();
  },[domainId,courseId,retry]);
  if(state.error)return <div role="alert"><p>{state.error}</p><button type="button" onClick={()=>setRetry(n=>n+1)}>Réessayer</button></div>;
  if(!state.nodes)return <p role="status">Chargement du plan…</p>;
  const roots=orderedChildren(state.nodes,courseId),nodes=state.nodes;
  return roots.length?<ul>{roots.map(node=><StructureBranch key={node.id} node={node} nodes={nodes} domainId={domainId} courseId={courseId}/>)}</ul>
    :<p>Aucun module dans ce cours.</p>;
}

export function LibraryTree({domains}:{domains:Domain[]}){
  const [open,setOpen]=useState(false);
  const title=useId();
  return <details className="domains-card library-tree" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Arbre de la bibliothèque</summary>
    {open&&<section aria-labelledby={title}>
      <h2 id={title}>Structure de la bibliothèque</h2>
      <p>Déplie un domaine ou un cours pour parcourir ses notions. La navigation ne dépend pas d’un score de maîtrise.</p>
      {!domains.length?<p>Aucun domaine dans la bibliothèque.</p>:<ul>
        {domains.map(domain=><Branch key={domain.id} label={'Domaine : '+domain.name}
          link={<Link to="/domains" search={{domainId:domain.id}}>Ouvrir {domain.name}</Link>}>
          {()=> <Items id={domain.id} load={signal=>listCourses(domain.id,signal)} empty="Aucun cours dans ce domaine." render={courses=>courses.map(course=>
            <Branch key={course.id} label={'Cours : '+course.name} link={<Link to="/domains" search={{domainId:domain.id,courseId:course.id}}>Ouvrir {course.name}</Link>}>
              {()=> <CourseTree domainId={domain.id} courseId={course.id}/>}
            </Branch>)}/>}
        </Branch>)}
      </ul>}
    </section>}
  </details>;
}
